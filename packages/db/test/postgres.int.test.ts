// Integration test (needs Docker): the S00-C5 PostgreSQL Testcontainers foundation.
// Start -> ready -> connect with the container's dynamic details -> SELECT 1 -> stop and removal.
import pg from 'pg';
import { getContainerRuntimeClient } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startPostgres } from './support/postgres.js';

import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';

describe('PostgreSQL Testcontainer', () => {
  let container: StartedPostgreSqlContainer | undefined;

  const started = (): StartedPostgreSqlContainer => {
    if (!container) throw new Error('PostgreSQL container did not start');
    return container;
  };

  beforeAll(async () => {
    container = await startPostgres();
  });

  afterAll(async () => {
    if (!container) return;
    const id = container.getId();
    await container.stop();

    // Cleanup: the container must be gone, not merely stopped.
    const runtime = await getContainerRuntimeClient();
    await expect(runtime.container.inspect(runtime.container.getById(id))).rejects.toThrow();
  });

  it('starts and exposes dynamic connection details', () => {
    const pgContainer = started();
    const url = new URL(pgContainer.getConnectionUri());

    expect(pgContainer.getHost()).not.toBe('');
    expect(pgContainer.getPort()).toBeGreaterThan(0);
    expect(url.protocol).toBe('postgres:');
    expect(Number(url.port)).toBe(pgContainer.getPort());
    expect(url.pathname).toBe(`/${pgContainer.getDatabase()}`);
  });

  it('answers SELECT 1 over the mapped port', async () => {
    const client = new pg.Client({ connectionString: started().getConnectionUri() });
    await client.connect();
    try {
      const result = await client.query<{ one: number }>('SELECT 1 AS one');
      expect(result.rows).toEqual([{ one: 1 }]);
    } finally {
      await client.end();
    }
  });

  it('runs the pinned PostgreSQL major version', async () => {
    const client = new pg.Client({ connectionString: started().getConnectionUri() });
    await client.connect();
    try {
      const result = await client.query<{ server_version_num: string }>('SHOW server_version_num');
      expect(Math.floor(Number(result.rows[0]?.server_version_num) / 10_000)).toBe(16);
    } finally {
      await client.end();
    }
  });
});
