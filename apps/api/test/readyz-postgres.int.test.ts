// LLD-R0-API-054 against a real PostgreSQL 16 (Testcontainers, same pinned image as @ems/db):
// /readyz is 200 while the database answers and 503 once it is gone, and the database credential
// never reaches a log line or the response.
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createLogger } from '@ems/observability';

import { PostgresReadinessCheck } from '../src/health/postgres-readiness.js';
import { createHarness } from './support/harness.js';

// Same image as packages/db/test/support/postgres.ts (R0 LLD §15.1 [LLD-DECISION]).
const POSTGRES_IMAGE = 'postgres:16.16-alpine';
const PASSWORD = 'readyz-int-Pw-0001';

const harness = createHarness();
let container: StartedPostgreSqlContainer;
let db: PostgresReadinessCheck;
let app: NestFastifyApplication;

beforeAll(async () => {
  container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withPassword(PASSWORD)
    .withStartupTimeout(120_000)
    .start();
  const logger = createLogger({
    service: 'api',
    env: 'test',
    destination: { write: (line: string) => void harness.lines.push(line) },
  });
  db = new PostgresReadinessCheck(container.getConnectionUri(), 1000, logger);
  app = await harness.build([db], 1000);
});

afterAll(async () => {
  await app?.close();
  await db?.close();
  await container?.stop().catch(() => undefined);
  await harness.telemetry.shutdown();
});

describe('LLD-R0-API-054 /readyz with PostgreSQL', () => {
  it('is ready while the database answers', async () => {
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ready', checks: { db: 'up' } });
  });

  it('is not ready once the database is gone, and recovers no credential into logs', async () => {
    await container.stop();
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'not_ready', checks: { db: 'down' } });

    const output = harness.lines.join('') + res.body;
    expect(output).toContain('readiness check failed');
    expect(output).not.toContain(PASSWORD);
    expect(output).not.toContain(container.getConnectionUri());
  });

  it('keeps liveness up while the database is down', async () => {
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
  });
});
