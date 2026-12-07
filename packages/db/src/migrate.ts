// Migration runner (R0 LLD §6.4 [LLD-DECISION]: plain SQL files `migrations/NNNN_<slug>.sql`, applied by a
// runner pinned in the repo, as `migrator`, over the direct (non-PgBouncer) connection; Prisma Migrate is
// not used). S01-C1.
//
// Guarantees:
//   - only `migrator` may run it (the table owner; [BP] §1.1 "CI/CD only");
//   - one runner at a time (session advisory lock);
//   - each migration in its own transaction with `lock_timeout = 3s` (§6.4 rehearsal rule);
//   - every file declares `-- ems:phase expand|contract` and `-- ems:reversible yes|no`; a reversible file
//     names its rollback file, which must exist;
//   - an applied migration is never edited: a checksum mismatch stops the run;
//   - history lives in `ems_migrations.applied`, owned by `migrator`, invisible to runtime roles.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

export const MIGRATOR_ROLE = 'migrator';
export const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url));
/** R0 LLD §6.2.1 cluster bootstrap (roles + settings), applied by infrastructure, never by the runner. */
export const CLUSTER_BOOTSTRAP_FILE = fileURLToPath(
  new URL('../bootstrap/0000_cluster_roles.sql', import.meta.url),
);
const LOCK_KEY = 'ems:migrate';
const FILE = /^(\d{4})_([a-z0-9_]+)\.sql$/;

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly file: string;
  readonly sql: string;
  readonly checksum: string;
  readonly phase: 'expand' | 'contract';
  readonly reversible: boolean;
  readonly rollbackSql?: string;
}

export class MigrationError extends Error {
  override readonly name = 'MigrationError';
}

function header(sql: string, key: string): string | undefined {
  return new RegExp(`^-- ems:${key} (\\S+)\\s*$`, 'm').exec(sql)?.[1];
}

/** Reads and validates every migration in `dir`, ordered by version. Throws on any malformed file. */
export function loadMigrations(dir: string = DEFAULT_MIGRATIONS_DIR): Migration[] {
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'));
  const migrations = files.map((file): Migration => {
    const match = FILE.exec(file);
    if (match?.[1] === undefined || match[2] === undefined)
      throw new MigrationError(`${file}: name must be NNNN_<slug>.sql`);
    const sql = readFileSync(join(dir, file), 'utf8');
    const phase = header(sql, 'phase');
    if (phase !== 'expand' && phase !== 'contract')
      throw new MigrationError(`${file}: needs "-- ems:phase expand|contract"`);
    const reversibleTag = header(sql, 'reversible');
    if (reversibleTag !== 'yes' && reversibleTag !== 'no')
      throw new MigrationError(`${file}: needs "-- ems:reversible yes|no"`);
    const reversible = reversibleTag === 'yes';
    let rollbackSql: string | undefined;
    if (reversible) {
      const rollback = header(sql, 'rollback');
      if (rollback !== file.replace(/\.sql$/, '.down.sql'))
        throw new MigrationError(
          `${file}: needs "-- ems:rollback ${file.replace(/\.sql$/, '.down.sql')}"`,
        );
      try {
        rollbackSql = readFileSync(join(dir, rollback), 'utf8');
      } catch {
        throw new MigrationError(`${file}: rollback file ${rollback} is missing`);
      }
    }
    return {
      version: Number(match[1]),
      name: match[2],
      file,
      sql,
      checksum: createHash('sha256').update(sql).digest('hex'),
      phase,
      reversible,
      ...(rollbackSql === undefined ? {} : { rollbackSql }),
    };
  });
  migrations.sort((a, b) => a.version - b.version);
  migrations.forEach((m, i) => {
    if (m.version !== i + 1)
      throw new MigrationError(
        `migration versions must be contiguous from 0001; found ${m.file} at position ${i + 1}`,
      );
  });
  return migrations;
}

export interface AppliedMigration {
  readonly version: number;
  readonly name: string;
  readonly checksum: string;
}

export interface MigrateResult {
  readonly applied: readonly number[];
  readonly current: number;
}

async function withMigratorSession<T>(
  connectionString: string,
  fn: (c: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString, application_name: 'ems-migrate' });
  await client.connect();
  try {
    const { rows } = await client.query<{ user: string }>('SELECT current_user AS "user"');
    if (rows[0]?.user !== MIGRATOR_ROLE)
      throw new MigrationError(
        `migrations run only as ${MIGRATOR_ROLE} (connected as ${rows[0]?.user ?? '?'})`,
      );
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [LOCK_KEY]);
    try {
      await client.query(`
        CREATE SCHEMA IF NOT EXISTS ems_migrations;
        REVOKE ALL ON SCHEMA ems_migrations FROM PUBLIC;
        CREATE TABLE IF NOT EXISTS ems_migrations.applied (
          version     integer PRIMARY KEY,
          name        text NOT NULL,
          checksum    text NOT NULL,
          applied_at  timestamptz NOT NULL DEFAULT now(),
          duration_ms integer NOT NULL
        );`);
      return await fn(client);
    } finally {
      await client.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]);
    }
  } finally {
    await client.end();
  }
}

async function appliedMigrations(client: pg.Client): Promise<AppliedMigration[]> {
  const { rows } = await client.query<AppliedMigration>(
    'SELECT version, name, checksum FROM ems_migrations.applied ORDER BY version',
  );
  return rows;
}

function verifyHistory(applied: readonly AppliedMigration[], known: readonly Migration[]): void {
  for (const a of applied) {
    const m = known.find((k) => k.version === a.version);
    if (m === undefined)
      throw new MigrationError(`applied migration ${a.version} (${a.name}) has no file`);
    if (m.checksum !== a.checksum)
      throw new MigrationError(
        `${m.file} changed after it was applied (checksum mismatch); add a new migration instead`,
      );
  }
}

async function inTransaction(client: pg.Client, work: () => Promise<void>): Promise<void> {
  await client.query('BEGIN');
  try {
    await client.query(`SET LOCAL lock_timeout = '3s'`);
    await work();
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

/** Applies every pending migration (or up to `target`). */
export async function migrateUp(
  connectionString: string,
  options: { dir?: string; target?: number } = {},
): Promise<MigrateResult> {
  const migrations = loadMigrations(options.dir);
  return withMigratorSession(connectionString, async (client) => {
    const applied = await appliedMigrations(client);
    verifyHistory(applied, migrations);
    const done = new Set(applied.map((a) => a.version));
    const target = options.target ?? migrations.length;
    const ran: number[] = [];
    for (const m of migrations) {
      if (done.has(m.version) || m.version > target) continue;
      try {
        await inTransaction(client, async () => {
          const started = performance.now();
          await client.query(m.sql);
          await client.query(
            'INSERT INTO ems_migrations.applied (version, name, checksum, duration_ms) VALUES ($1, $2, $3, $4)',
            [m.version, m.name, m.checksum, Math.round(performance.now() - started)],
          );
        });
      } catch (err) {
        throw new MigrationError(`${m.file} failed: ${(err as Error).message}`);
      }
      ran.push(m.version);
    }
    const current = Math.max(0, ...applied.map((a) => a.version), ...ran);
    return { applied: ran, current };
  });
}

/** Rolls back applied migrations, newest first, down to (and excluding) `target`. */
export async function migrateDown(
  connectionString: string,
  options: { dir?: string; target: number },
): Promise<MigrateResult> {
  const migrations = loadMigrations(options.dir);
  return withMigratorSession(connectionString, async (client) => {
    const applied = await appliedMigrations(client);
    verifyHistory(applied, migrations);
    const ran: number[] = [];
    for (const a of [...applied].reverse()) {
      if (a.version <= options.target) break;
      const m = migrations.find((k) => k.version === a.version);
      if (m?.rollbackSql === undefined)
        throw new MigrationError(`${m?.file ?? a.version} is not reversible; roll forward instead`);
      try {
        const rollbackSql = m.rollbackSql;
        await inTransaction(client, async () => {
          await client.query(rollbackSql);
          await client.query('DELETE FROM ems_migrations.applied WHERE version = $1', [m.version]);
        });
      } catch (err) {
        throw new MigrationError(`rollback of ${m.file} failed: ${(err as Error).message}`);
      }
      ran.push(m.version);
    }
    const remaining = applied.filter((a) => !ran.includes(a.version)).map((a) => a.version);
    return { applied: ran, current: Math.max(0, ...remaining) };
  });
}
