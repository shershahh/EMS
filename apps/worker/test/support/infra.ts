// Shared Testcontainers helpers for the worker job integration tests: PostgreSQL 16 with the §6.2.1 roles and
// every migration applied, and redis:7.4.7 (digest-pinned like the other suites).
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';

export const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
export type Role = (typeof ROLES)[number];

export const REDIS_IMAGE =
  'redis:7.4.7-alpine@sha256:02f2cc4882f8bf87c79a220ac958f58c700bdec0dfb9b9ea61b62fb0e8f1bfcf';
export const LOCALSTACK_IMAGE =
  'localstack/localstack:4.9.2@sha256:59373b4a27dba3ec15c4db0b7455f0cb68c8a42300e2cbbe362b440f9a131697';

export interface PgInfra {
  readonly container: StartedPostgreSqlContainer;
  /** Connection URL for one of the EMS roles. */
  url(role: Role): string;
  /** Superuser pool (fixtures / catalog manipulation only). */
  readonly admin: pg.Pool;
  pool(role: Role, max?: number): pg.Pool;
  stop(): Promise<void>;
}

export async function startPg(): Promise<PgInfra> {
  const container = await new PostgreSqlContainer('postgres:16.16-alpine')
    .withStartupTimeout(120_000)
    .start();
  const passwords = Object.fromEntries(ROLES.map((r) => [r, randomBytes(18).toString('hex')]));
  const su = new pg.Client({ connectionString: container.getConnectionUri() });
  await su.connect();
  try {
    await su.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
    for (const r of ROLES) await su.query(`ALTER ROLE ${r} PASSWORD '${passwords[r] ?? ''}'`);
  } finally {
    await su.end();
  }
  const url = (role: Role) =>
    `postgres://${role}:${passwords[role] ?? ''}@${container.getHost()}:${String(container.getPort())}/${container.getDatabase()}`;
  await migrateUp(url('migrator'));
  const admin = new pg.Pool({ connectionString: container.getConnectionUri(), max: 3 });
  const pools: pg.Pool[] = [admin];
  return {
    container,
    url,
    admin,
    pool: (role, max = 4) => {
      const p = new pg.Pool({ connectionString: url(role), max });
      pools.push(p);
      return p;
    },
    stop: async () => {
      await Promise.allSettled(pools.map((p) => p.end()));
      await container.stop();
    },
  };
}

export async function startRedis(): Promise<StartedTestContainer> {
  return new GenericContainer(REDIS_IMAGE)
    .withExposedPorts(6379)
    .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
    .start();
}

export async function until<T>(fn: () => Promise<T | undefined | false>, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
}
