// TEST-ONLY ADR-003 spike harness (S00-C9). NOT the production TenantTx (S01, R0 LLD §5.4.1).
//
// Topology (R0 LLD §3 physical view, line "PgBouncer in transaction mode in front of the primary"):
//   test process --(pg Pool / Prisma 7 adapter-pg)--> PgBouncer (pool_mode=transaction) --> PostgreSQL 16
//   fixture DDL --(direct superuser connection, never pooled)--> PostgreSQL 16   (CONF-R0-14: DDL is direct)
//
// ADR-003 modes (R0 LLD §16 LLD-R0-ADR-003 item 1), as they map onto the pinned Prisma 7.10.1:
//   Mode A  PgBouncer max_prepared_statements = 0, Prisma URL carries `pgbouncer=true`,
//           adapter-pg WITHOUT `statementNameGenerator` (pg sends unnamed extended-protocol statements).
//   Mode B  PgBouncer max_prepared_statements > 0, Prisma URL without `pgbouncer=true`,
//           adapter-pg WITH `statementNameGenerator` (pg sends NAMED prepared statements that PgBouncer
//           must track and re-prepare per server connection).
// Prisma 7 has no Rust query engine (WASM query compiler + driver adapter), so `pgbouncer=true` is only
// carried in the URL for literal Mode A fidelity; the spike measures whether it has any effect.
import { randomUUID } from 'node:crypto';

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

/** Same server image as @ems/db integration tests (packages/db/test/support/postgres.ts, S00-C5). */
export const POSTGRES_IMAGE = 'postgres:16.16-alpine';
/** PgBouncer 1.26.1 (released 2026-10-14), pinned by digest so every run uses the same binary. */
export const PGBOUNCER_IMAGE =
  'edoburu/pgbouncer:v1.26.1-p0@sha256:488422e38cff912895d0d65d8963fcd306e6ac589a724398b6eb8e294e94d624';

export const APP_ROLE = 'app_rw';
export const OWNER_ROLE = 'migrator';
const PG_ALIAS = 'pg';
const PGBOUNCER_PORT = 6432;
const STARTUP_TIMEOUT_MS = 180_000;

/** Server-side pool PgBouncer keeps per (db,user). Small on purpose: 1 000 client tx share it. */
export const SERVER_POOL_SIZE = 20;
/** Client connections PgBouncer accepts; above the 1 000-concurrency scenario. */
export const MAX_CLIENT_CONN = 1_200;

export type Mode = 'A' | 'B';

export interface BouncerSettings {
  readonly maxPreparedStatements: number;
}

export const MODE_BOUNCER: Readonly<Record<Mode, BouncerSettings>> = {
  A: { maxPreparedStatements: 0 },
  B: { maxPreparedStatements: 200 },
};

// Fixture: the R0 RLS template (R0 LLD §6.2.1 LLD-R0-DB-000; same shape as the S00-C6 fixture in
// packages/db/test/support/tenant-isolation-fixture.ts), on a spike-only table.
const fixtureSql = (appPassword: string): string => `
CREATE ROLE ${OWNER_ROLE} LOGIN NOSUPERUSER NOBYPASSRLS;
CREATE ROLE ${APP_ROLE} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD ${appPassword};
CREATE SCHEMA app AUTHORIZATION ${OWNER_ROLE};
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO ${APP_ROLE};
SET ROLE ${OWNER_ROLE};
CREATE FUNCTION app.current_tenant() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.current_tenant', true), '')::uuid $$;
CREATE TABLE app.spike_probe (
  tenant_id uuid NOT NULL,
  id        uuid NOT NULL,
  payload   text NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
ALTER TABLE app.spike_probe ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.spike_probe FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.spike_probe
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.spike_probe TO ${APP_ROLE};
RESET ROLE;
`;

const bouncerIni = (s: BouncerSettings): string => `
[databases]
ems = host=${PG_ALIAS} port=5432 dbname=test

[pgbouncer]
listen_addr = 0.0.0.0
listen_port = ${PGBOUNCER_PORT}
auth_type = scram-sha-256
auth_file = /etc/pgbouncer/userlist.txt
admin_users = ${APP_ROLE}
pool_mode = transaction
default_pool_size = ${SERVER_POOL_SIZE}
max_client_conn = ${MAX_CLIENT_CONN}
max_prepared_statements = ${s.maxPreparedStatements}
server_reset_query =
ignore_startup_parameters = extra_float_digits,options
`;

export interface SpikeEnv {
  readonly network: StartedNetwork;
  readonly postgres: StartedPostgreSqlContainer;
  readonly appPassword: string;
  /** Superuser connection straight to PostgreSQL (fixture + observation only). */
  readonly admin: pg.Client;
}

export async function startPostgresWithFixture(): Promise<SpikeEnv> {
  const network = await new Network().start();
  const postgres = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withNetwork(network)
    .withNetworkAliases(PG_ALIAS)
    .withCommand(['postgres', '-c', 'max_connections=200'])
    .withStartupTimeout(STARTUP_TIMEOUT_MS)
    .start();
  const admin = new pg.Client({ connectionString: postgres.getConnectionUri() });
  await admin.connect();
  const appPassword = randomUUID();
  await admin.query(fixtureSql(admin.escapeLiteral(appPassword)));
  return { network, postgres, appPassword, admin };
}

export async function startBouncer(
  env: SpikeEnv,
  s: BouncerSettings,
): Promise<StartedTestContainer> {
  // Plain-text password in the auth file: PgBouncer needs it to complete SCRAM to the server.
  // Throwaway per-run value inside a throwaway container.
  const userlist = `"${APP_ROLE}" "${env.appPassword}"\n`;
  return new GenericContainer(PGBOUNCER_IMAGE)
    .withNetwork(env.network)
    .withEntrypoint(['/usr/bin/pgbouncer', '/etc/pgbouncer/pgbouncer.ini'])
    .withCopyContentToContainer([
      { content: bouncerIni(s), target: '/etc/pgbouncer/pgbouncer.ini' },
      { content: userlist, target: '/etc/pgbouncer/userlist.txt' },
    ])
    .withExposedPorts(PGBOUNCER_PORT)
    .withWaitStrategy(Wait.forLogMessage(/process up/))
    .withStartupTimeout(STARTUP_TIMEOUT_MS)
    .start();
}

export function bouncerUrl(env: SpikeEnv, bouncer: StartedTestContainer, mode: Mode): string {
  const base = `postgresql://${APP_ROLE}:${encodeURIComponent(env.appPassword)}@${bouncer.getHost()}:${bouncer.getMappedPort(PGBOUNCER_PORT)}/ems`;
  return mode === 'A' ? `${base}?pgbouncer=true` : base;
}

/** Deterministic statement names: same SQL text => same name, so pg caches it per connection. */
const statementName = (q: { sql: string }): string => {
  let h = 0;
  for (let i = 0; i < q.sql.length; i++) h = (Math.imul(31, h) + q.sql.charCodeAt(i)) | 0;
  return `s_${(h >>> 0).toString(16)}`;
};

export interface PrismaHandle {
  readonly prisma: PrismaClient;
  readonly pool: pg.Pool;
  close(): Promise<void>;
}

/**
 * Prisma 7 client over adapter-pg on an external pool pointed at PgBouncer.
 * `namedStatements` selects the client half of Mode B; Mode A leaves it off.
 */
export function prismaThroughBouncer(
  url: string,
  namedStatements: boolean,
  poolMax: number,
): PrismaHandle {
  const pool = new pg.Pool({
    connectionString: url,
    max: poolMax,
    connectionTimeoutMillis: 30_000,
  });
  const adapter = new PrismaPg(pool, {
    schema: 'app',
    ...(namedStatements ? { statementNameGenerator: statementName } : {}),
  });
  const prisma = new PrismaClient({ adapter });
  return {
    prisma,
    pool,
    async close() {
      await prisma.$disconnect();
      await pool.end();
    },
  };
}

/** R0 LLD §5.4.1 TenantTx options: `timeout` 5 000 (hard limit, ERRATA-R0-01), `maxWait` 2 000. */
export const TX_TIMEOUT_MS = 5_000;
export const TX_MAX_WAIT_MS = 2_000;

export type TxClient = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

/**
 * The transaction shape of R0 LLD §5.4.1 (LLD-R0-DOM-001), statement for statement, minus what S01 owns
 * (TenantContext, assertUuid, replica routing, readOnly, I/O guard): tenant and a 5 s server-side
 * `statement_timeout` bound transaction-locally with `$executeRaw`, then `fn`.
 */
export async function inTenantTx<T>(
  prisma: PrismaClient,
  tenantId: string,
  fn: (tx: TxClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_tenant', ${tenantId}, true)`;
      await tx.$executeRaw`SELECT set_config('statement_timeout', '5000', true)`;
      return fn(tx);
    },
    { timeout: TX_TIMEOUT_MS, maxWait: TX_MAX_WAIT_MS, isolationLevel: 'ReadCommitted' },
  );
}

/** Same, WITHOUT the server-side statement_timeout: isolates what Prisma's own `timeout` does. */
export async function inTenantTxPrismaTimeoutOnly<T>(
  prisma: PrismaClient,
  tenantId: string,
  fn: (tx: TxClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_tenant', ${tenantId}, true)`;
      return fn(tx);
    },
    { timeout: TX_TIMEOUT_MS, maxWait: TX_MAX_WAIT_MS, isolationLevel: 'ReadCommitted' },
  );
}

/** Admin console (`SHOW CONFIG`) through PgBouncer; simple-query protocol only. */
export async function bouncerConfig(
  env: SpikeEnv,
  bouncer: StartedTestContainer,
): Promise<Map<string, string>> {
  const c = new pg.Client({
    host: bouncer.getHost(),
    port: bouncer.getMappedPort(PGBOUNCER_PORT),
    user: APP_ROLE,
    password: env.appPassword,
    database: 'pgbouncer',
  });
  await c.connect();
  try {
    const cfg = await c.query<{ key: string; value: string }>('SHOW CONFIG');
    return new Map(cfg.rows.map((r) => [r.key, r.value]));
  } finally {
    await c.end();
  }
}

export async function stopAll(
  ...items: ({ stop(): Promise<unknown> } | undefined)[]
): Promise<void> {
  for (const item of items) await item?.stop();
}
