// Integration test (needs Docker): the production TenantTx composition (Prisma 7 + adapter-pg, ADR-003
// Mode A) sets the transaction-local tenant, enforces RLS as app_rw, and leaks nothing between transactions.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { tenantContext, uuidv7 } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createPrismaTenantTx, type PrismaTenantTxHandle } from '../public/index.js';

const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const ctx = (tenantId: string) =>
  tenantContext({
    tenantId,
    actor: { type: 'SYSTEM', id: 'tenancy-int' },
    source: 'SCHEDULER',
    correlationId: uuidv7(),
    requestId: uuidv7(),
  });

describe('createPrismaTenantTx (production Mode A composition)', () => {
  let postgres: StartedPostgreSqlContainer;
  let handle: PrismaTenantTxHandle;
  const A = uuidv7();
  const B = uuidv7();

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer('postgres:16.16-alpine')
      .withStartupTimeout(120_000)
      .start();
    const pw = Object.fromEntries(ROLES.map((r) => [r, randomBytes(18).toString('hex')]));
    const su = new pg.Client({ connectionString: postgres.getConnectionUri() });
    await su.connect();
    try {
      await su.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
      for (const r of ROLES) await su.query(`ALTER ROLE ${r} PASSWORD '${pw[r]}'`);
    } finally {
      await su.end();
    }
    const url = (r: string) =>
      `postgresql://${r}:${pw[r]}@${postgres.getHost()}:${postgres.getPort()}/${postgres.getDatabase()}`;
    await migrateUp(url('migrator'));
    handle = createPrismaTenantTx({ connectionString: url('app_rw'), poolMax: 4 });
  }, 180_000);
  afterAll(async () => {
    await handle?.close();
    await postgres?.stop();
  });

  it('sets app.current_tenant for the transaction only', async () => {
    const inside = await handle.tenantTx(
      ctx(A),
      (tx) => tx.$queryRaw<{ t: string }[]>`SELECT app.current_tenant()::text AS t`,
    );
    expect(inside[0]?.t).toBe(A);
    const other = await handle.tenantTx(
      ctx(B),
      (tx) => tx.$queryRaw<{ t: string }[]>`SELECT app.current_tenant()::text AS t`,
    );
    expect(other[0]?.t).toBe(B);
  });

  it('RLS applies as app_rw: a tenant sees only its own rows and cannot insert for another', async () => {
    const id = uuidv7();
    await handle.tenantTx(
      ctx(A),
      (tx) =>
        tx.$executeRaw`INSERT INTO app.outbox_events (id, tenant_id, aggregate_type, aggregate_id, seq, event_type, event_version, payload, correlation_id)
        VALUES (${id}::uuid, ${A}::uuid, 'x', ${uuidv7()}::uuid, 1, 'config.entitlements.changed', 1, '{}'::jsonb, 'c')`,
    );
    const seenByB = await handle.tenantTx(
      ctx(B),
      (tx) => tx.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM app.outbox_events`,
    );
    expect(Number(seenByB[0]?.n)).toBe(0);
    await expect(
      handle.tenantTx(
        ctx(B),
        (tx) =>
          tx.$executeRaw`INSERT INTO app.outbox_events (id, tenant_id, aggregate_type, aggregate_id, seq, event_type, event_version, payload, correlation_id)
          VALUES (${uuidv7()}::uuid, ${A}::uuid, 'x', ${uuidv7()}::uuid, 1, 'config.entitlements.changed', 1, '{}'::jsonb, 'c')`,
      ),
    ).rejects.toThrow();
  });

  it('a failed transaction rolls back and leaves no tenant context for the next one', async () => {
    await expect(
      handle.tenantTx(ctx(A), async (tx) => {
        await tx.$executeRaw`SELECT 1`;
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    const rows = await handle.tenantTx(
      ctx(B),
      (tx) => tx.$queryRaw<{ t: string }[]>`SELECT app.current_tenant()::text AS t`,
    );
    expect(rows[0]?.t).toBe(B);
  });
});
