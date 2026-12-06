// Test cluster for S01-C1: a Testcontainers PostgreSQL 16 with the §6.2.1 bootstrap applied by the
// container superuser (standing in for the infrastructure bootstrap), and throwaway LOGIN passwords set
// for the five roles. Nothing here is a real secret: the container is created per run and removed on stop.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

import { startPostgres } from './postgres.js';

import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';

export const EMS_ROLES = [
  'migrator',
  'app_rw',
  'platform_ro',
  'analytics_ro',
  'control_rw',
] as const;
export type EmsRole = (typeof EMS_ROLES)[number];

const BOOTSTRAP = fileURLToPath(new URL('../../bootstrap/0000_cluster_roles.sql', import.meta.url));

export interface TestCluster {
  readonly container: StartedPostgreSqlContainer;
  /** Connection string for an EMS role. */
  url(role: EmsRole): string;
  /** Connection string for the container superuser (bootstrap only). */
  readonly adminUrl: string;
  stop(): Promise<void>;
}

export async function startCluster(): Promise<TestCluster> {
  const container = await startPostgres();
  const host = container.getHost();
  const port = container.getPort();
  const db = container.getDatabase();
  const passwords = Object.fromEntries(EMS_ROLES.map((r) => [r, randomBytes(18).toString('hex')]));
  const admin = new pg.Client({
    host,
    port,
    database: db,
    user: container.getUsername(),
    password: container.getPassword(),
  });
  await admin.connect();
  try {
    await admin.query(readFileSync(BOOTSTRAP, 'utf8'));
    for (const role of EMS_ROLES)
      await admin.query(`ALTER ROLE ${role} PASSWORD '${passwords[role] ?? ''}'`);
  } finally {
    await admin.end();
  }
  const build = (user: string, password: string) =>
    `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${db}`;
  return {
    container,
    url: (role) => build(role, passwords[role] ?? ''),
    adminUrl: build(container.getUsername(), container.getPassword()),
    stop: async () => {
      await container.stop();
    },
  };
}

/** Opens a client, runs `fn`, always closes. */
export async function withClient<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}
