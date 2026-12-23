// Test support: PostgreSQL 16 Testcontainer with the §6.2.1 roles and ALL migrations, driven as the RUNTIME role
// app_rw inside a tenant transaction (TenantTx contract §5.4.1). The adapter maps Prisma-style tagged templates
// (`$queryRaw` / `$executeRaw`) onto parameterised pg queries and implements `afterCommit` (test seam only).
//
// DEPENDENCY NOTE (report to the main session): @ems/workflow's package.json declares none of `pg`,
// `testcontainers`, `@testcontainers/postgresql`, `@ems/db`. Until they are added as devDependencies this
// helper resolves them from the package itself first and falls back to the sibling @ems/notification package
// (same pinned versions). Once the devDependencies are installed the fallback is dead code.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

import type { WorkflowTx } from '../../public/index.js';

const own = createRequire(import.meta.url);
const sibling = createRequire(new URL('../../../notification/package.json', import.meta.url));

function resolveDep(name: string): string {
  try {
    return own.resolve(name);
  } catch {
    return sibling.resolve(name);
  }
}
async function load<T>(name: string): Promise<T> {
  return (await import(pathToFileURL(resolveDep(name)).href)) as T;
}

export interface PgClientLike {
  query(sql: string, values?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>;
  release(): void;
}
export interface PgPoolLike {
  connect(): Promise<PgClientLike>;
  query(sql: string, values?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>;
  end(): Promise<void>;
}

const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;

export interface Stack {
  appRw: PgPoolLike;
  migrator: PgPoolLike;
  /** Runs `fn` as app_rw in one transaction with the tenant context set; afterCommit hooks run post-COMMIT. */
  inTenant<T>(tenantId: string, fn: (tx: WorkflowTx) => PromiseLike<T>): Promise<T>;
  stop(): Promise<void>;
}

export function txAdapter(
  client: PgClientLike,
  hooks: Array<() => void | Promise<void>>,
): WorkflowTx {
  const toSql = (q: TemplateStringsArray): string =>
    q.reduce((acc, part, i) => (i === 0 ? part : `${acc}$${String(i)}${part}`), '');
  return {
    $queryRaw: async <T>(q: TemplateStringsArray, ...v: unknown[]) =>
      (await client.query(toSql(q), v)).rows as T,
    $executeRaw: async (q: TemplateStringsArray, ...v: unknown[]) =>
      (await client.query(toSql(q), v)).rowCount ?? 0,
    afterCommit: (h) => {
      hooks.push(h);
    },
  } as WorkflowTx;
}

export async function startStack(): Promise<Stack> {
  const { PostgreSqlContainer } = await load<{
    PostgreSqlContainer: new (image: string) => {
      start(): Promise<{
        getConnectionUri(): string;
        getHost(): string;
        getPort(): number;
        getDatabase(): string;
        stop(): Promise<unknown>;
      }>;
    };
  }>('@testcontainers/postgresql');
  const pg = await load<{
    default: {
      Pool: new (o: unknown) => PgPoolLike;
      Client: new (o: unknown) => {
        connect(): Promise<void>;
        query(s: string): Promise<unknown>;
        end(): Promise<void>;
      };
    };
  }>('pg');
  const db = await load<{
    CLUSTER_BOOTSTRAP_FILE: string;
    migrateUp(url: string, o?: { target?: number }): Promise<unknown>;
  }>('@ems/db');

  const container = await new PostgreSqlContainer('postgres:16.16-alpine').start();
  const passwords = Object.fromEntries(ROLES.map((r) => [r, randomUUID().replace(/-/g, '')]));
  const su = new pg.default.Client({ connectionString: container.getConnectionUri() });
  await su.connect();
  try {
    await su.query(readFileSync(db.CLUSTER_BOOTSTRAP_FILE, 'utf8'));
    for (const r of ROLES) await su.query(`ALTER ROLE ${r} PASSWORD '${passwords[r]!}'`);
  } finally {
    await su.end();
  }
  const url = (role: string): string =>
    `postgres://${role}:${passwords[role]!}@${container.getHost()}:${String(container.getPort())}/${container.getDatabase()}`;
  await db.migrateUp(url('migrator'));
  const appRw = new pg.default.Pool({ connectionString: url('app_rw'), max: 4 });
  const migrator = new pg.default.Pool({ connectionString: url('migrator'), max: 1 });

  async function inTenant<T>(tenantId: string, fn: (tx: WorkflowTx) => PromiseLike<T>): Promise<T> {
    const c = await appRw.connect();
    const hooks: Array<() => void | Promise<void>> = [];
    let result: T;
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_tenant', $1, true)", [tenantId]);
      result = await fn(txAdapter(c, hooks));
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
    for (const h of hooks) await h();
    return result;
  }

  return {
    appRw,
    migrator,
    inTenant,
    stop: async () => {
      await appRw.end();
      await migrator.end();
      await container.stop();
    },
  };
}

// ---- deterministic ids --------------------------------------------------------------------------------------
/** UUIDv7-shaped (passes the Uuid7 schema regex) ids, unique per (kind, n). */
export const uid = (kind: number, n: number): string =>
  `0193e0a0-0000-7000-8000-${String(kind).padStart(4, '0')}${String(n).padStart(8, '0')}`;
