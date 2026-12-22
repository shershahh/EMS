// Integration stack for S01-C3 (TEST-068 + ADR-003 acceptance on the production TenantTx):
//   test → pg.Pool → Prisma 7 adapter-pg (Mode A: no statementNameGenerator) → PgBouncer 1.26.1 running
//   the FROZEN infra/pgbouncer/pgbouncer.ini (only its deployment-owned lines filled in) → PostgreSQL 16
//   with the real §6.2.1 role bootstrap and migrations 0001+ applied as `migrator` over a direct
//   connection (ADR-003 item 1). Throwaway passwords per run; containers removed on stop.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { PrismaPg } from '@prisma/adapter-pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import {
  GenericContainer,
  Network,
  Wait,
  type StartedNetwork,
  type StartedTestContainer,
} from 'testcontainers';

import { PrismaClient } from '../generated/prisma/client.js';

// Same server image as @ems/db integration tests; PgBouncer image pinned by digest as in the
// ADR-003 spike evidence (Docs/quality/ADR-003_SPIKE_EVIDENCE.md §1).
export const POSTGRES_IMAGE = 'postgres:16.16-alpine';
export const PGBOUNCER_IMAGE =
  'edoburu/pgbouncer:v1.26.1-p0@sha256:488422e38cff912895d0d65d8963fcd306e6ac589a724398b6eb8e294e94d624';
export const FROZEN_PGBOUNCER_INI = fileURLToPath(
  new URL('../../../../../infra/pgbouncer/pgbouncer.ini', import.meta.url),
);
const PG_ALIAS = 'pg';
const STARTUP_TIMEOUT_MS = 120_000;
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;

// Test-only RLS table, created as `migrator` with the R0 §6.2.1 template (ENABLE + FORCE RLS,
// policy `tenant_isolation`, tenant-leading PK), DML granted to app_rw only.
const PROBE_DDL = `
CREATE TABLE app.kernel_probe (
  tenant_id uuid NOT NULL,
  id        uuid NOT NULL,
  payload   text NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
ALTER TABLE app.kernel_probe ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.kernel_probe FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.kernel_probe
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.kernel_probe TO app_rw;
`;

/**
 * The frozen PgBouncer config with only its deployment-owned settings filled in (the file's own
 * header: database host/port, listen address, auth_file contents). Frozen lines are not touched.
 */
export function bouncerIniFromFrozen(dbName: string): string {
  const frozen = readFileSync(FROZEN_PGBOUNCER_INI, 'utf8').replace(/\r\n/g, '\n');
  if (!/^max_prepared_statements = 0$/m.test(frozen) || !/^pool_mode = transaction$/m.test(frozen))
    throw new Error('frozen pgbouncer.ini is not Mode A');
  return frozen
    .replace('[databases]\n', `[databases]\nems = host=${PG_ALIAS} port=5432 dbname=${dbName}\n`)
    .replace('[pgbouncer]\n', '[pgbouncer]\nlisten_addr = 0.0.0.0\nadmin_users = app_rw\n');
}

export interface Stack {
  readonly network: StartedNetwork;
  readonly postgres: StartedPostgreSqlContainer;
  readonly bouncer: StartedTestContainer;
  /** Direct (non-pooled) connection string for a role. */
  directUrl(role: (typeof ROLES)[number]): string;
  /** app_rw through PgBouncer (Mode A). */
  readonly bouncerUrl: string;
  /** PgBouncer admin console. */
  readonly bouncerAdminUrl: string;
  stop(): Promise<void>;
}

export async function startStack(): Promise<Stack> {
  const network = await new Network().start();
  const postgres = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withNetwork(network)
    .withNetworkAliases(PG_ALIAS)
    .withCommand(['postgres', '-c', 'max_connections=200'])
    .withStartupTimeout(STARTUP_TIMEOUT_MS)
    .start();
  const passwords = Object.fromEntries(ROLES.map((r) => [r, randomBytes(18).toString('hex')]));
  const admin = new pg.Client({ connectionString: postgres.getConnectionUri() });
  await admin.connect();
  try {
    await admin.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
    for (const role of ROLES) await admin.query(`ALTER ROLE ${role} PASSWORD '${passwords[role]}'`);
  } finally {
    await admin.end();
  }
  const host = postgres.getHost();
  const port = postgres.getPort();
  const db = postgres.getDatabase();
  const directUrl = (role: (typeof ROLES)[number]) =>
    `postgresql://${role}:${passwords[role]}@${host}:${port}/${db}`;

  await migrateUp(directUrl('migrator'));
  const m = new pg.Client({ connectionString: directUrl('migrator') });
  await m.connect();
  try {
    await m.query(PROBE_DDL);
  } finally {
    await m.end();
  }

  // Plain-text password in the auth file: PgBouncer needs it to complete SCRAM to the server.
  const bouncer = await new GenericContainer(PGBOUNCER_IMAGE)
    .withNetwork(network)
    .withEntrypoint(['/usr/bin/pgbouncer', '/etc/pgbouncer/pgbouncer.ini'])
    .withCopyContentToContainer([
      { content: bouncerIniFromFrozen(db), target: '/etc/pgbouncer/pgbouncer.ini' },
      { content: `"app_rw" "${passwords['app_rw']}"\n`, target: '/etc/pgbouncer/userlist.txt' },
    ])
    .withExposedPorts(6432)
    .withWaitStrategy(Wait.forLogMessage(/process up/))
    .withStartupTimeout(STARTUP_TIMEOUT_MS)
    .start();
  const bHost = bouncer.getHost();
  const bPort = bouncer.getMappedPort(6432);
  return {
    network,
    postgres,
    bouncer,
    directUrl,
    bouncerUrl: `postgresql://app_rw:${passwords['app_rw']}@${bHost}:${bPort}/ems`,
    bouncerAdminUrl: `postgresql://app_rw:${passwords['app_rw']}@${bHost}:${bPort}/pgbouncer`,
    async stop() {
      await bouncer.stop();
      await postgres.stop();
      await network.stop();
    },
  };
}

export interface PrismaHandle {
  readonly prisma: PrismaClient;
  readonly pool: pg.Pool;
  close(): Promise<void>;
}

/**
 * Opens `target` pooled connections in bounded batches, holds them all, then releases them to the pool's
 * idle list. Harness-only: a Docker Desktop published port refuses part of a COLD burst of ~1 000
 * simultaneous TCP connects (ECONNREFUSED; reproduced with a bare node script and no EMS code: 45 refusals
 * in the first round, 0 in the next 7). Warming makes the later burst reuse established sockets. Refused
 * connects are retried here only; test bodies and their tolerated-error sets are unchanged. Call it
 * immediately before the burst: pg.Pool closes idle clients after `idleTimeoutMillis` (default 10 s).
 */
export async function warmPool(
  pool: pg.Pool,
  target: number,
  batchSize = 50,
  pauseMs = 25,
): Promise<void> {
  const held: pg.PoolClient[] = [];
  const connectWithRetry = async (): Promise<pg.PoolClient> => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await pool.connect();
      } catch (e) {
        if (attempt >= 5) throw e;
        await new Promise((r) => setTimeout(r, 100 * attempt));
      }
    }
  };
  try {
    while (held.length < target) {
      const n = Math.min(batchSize, target - held.length);
      held.push(...(await Promise.all(Array.from({ length: n }, connectWithRetry))));
      await new Promise((r) => setTimeout(r, pauseMs));
    }
  } finally {
    for (const c of held) c.release();
  }
}

/** Prisma 7 over adapter-pg in ADR-003 Mode A (no `statementNameGenerator`), schema `app`. */
export function modeAPrisma(url: string, poolMax: number): PrismaHandle {
  const pool = new pg.Pool({
    connectionString: url,
    max: poolMax,
    connectionTimeoutMillis: 30_000,
  });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool, { schema: 'app' }) });
  return {
    prisma,
    pool,
    async close() {
      await prisma.$disconnect();
      await pool.end();
    },
  };
}
