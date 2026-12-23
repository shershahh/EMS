// Integration test (needs Docker): LLD-R0-TEST-068 and the LLD-R0-ADR-003 acceptance scenarios, run on
// the PRODUCTION TenantTx (@ems/kernel) through PgBouncer with the frozen Mode A config.
//   TEST-068 (R0 LLD §15.1): "TenantTx aborts at 5 s; I/O guard throws SYSTEM_IO_IN_TRANSACTION".
//   ADR-003 item 4 acceptance: TEST-068, interactive transactions under concurrency,
//   `set_config(…, true)` isolation across pooled transactions, error-free prepared statement reuse under
//   1 000 concurrent TenantTx. The S00-C9 spike proved these on a spike-local transaction shape; this
//   suite re-proves them on the code that ships, in the mode that was selected.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ProblemError } from '../../problem/index.js';
import { tenantContext, type TenantContext } from '../../tenant-context/index.js';
import { uuidv7 } from '../../uuidv7/index.js';
import { assertNoOpenTenantTx } from '../io-guard.js';
import { createTenantTx, type TenantTx } from '../tenant-tx.js';
import {
  modeAPrisma,
  startStack,
  warmPool,
  type PrismaHandle,
  type Stack,
} from './support/stack.js';

type Tx = Parameters<Parameters<PrismaHandle['prisma']['$transaction']>[0]>[0];

const ctxFor = (tenantId: string): TenantContext =>
  tenantContext({
    tenantId,
    actor: { type: 'SYSTEM', id: 'kernel-int' },
    source: 'SCHEDULER',
    correlationId: uuidv7(),
    requestId: uuidv7(),
  });

describe('LLD-R0-TEST-068 + ADR-003 acceptance: TenantTx through PgBouncer (Mode A)', () => {
  let stack: Stack | undefined;
  let handle: PrismaHandle | undefined;
  let tenantTx: TenantTx<Tx>;
  const s = (): Stack => {
    if (!stack) throw new Error('stack did not start');
    return stack;
  };
  const h = (): PrismaHandle => {
    if (!handle) throw new Error('prisma did not start');
    return handle;
  };
  const tA = uuidv7();
  const tB = uuidv7();

  beforeAll(async () => {
    stack = await startStack();
    handle = modeAPrisma(stack.bouncerUrl, 1_000);
    tenantTx = createTenantTx<Tx>({ primary: handle.prisma });
  });
  afterAll(async () => {
    await handle?.close();
    await stack?.stop();
  });

  it('runs on the frozen Mode A pooler: transaction pooling, max_prepared_statements = 0', async () => {
    const admin = new pg.Client({ connectionString: s().bouncerAdminUrl });
    await admin.connect();
    try {
      // The admin console speaks the simple protocol only.
      const rows = (await admin.query({ text: 'SHOW CONFIG', rowMode: 'array' }))
        .rows as string[][];
      const cfg = Object.fromEntries(rows.map((r) => [r[0], r[1]]));
      expect(cfg['pool_mode']).toBe('transaction');
      expect(cfg['max_prepared_statements']).toBe('0');
    } finally {
      await admin.end();
    }
  });

  it('binds the tenant: RLS shows only that tenant, writes for another tenant are rejected', async () => {
    await tenantTx(ctxFor(tA), (tx) =>
      tx.kernelProbe.create({ data: { tenantId: tA, id: uuidv7(), payload: 'a' } }),
    );
    await tenantTx(ctxFor(tB), (tx) =>
      tx.kernelProbe.create({ data: { tenantId: tB, id: uuidv7(), payload: 'b' } }),
    );
    const seenByA = await tenantTx(ctxFor(tA), (tx) => tx.kernelProbe.findMany(), {
      readOnly: true,
    });
    expect(seenByA.map((r) => r.tenantId)).toEqual([tA]);
    await expect(
      tenantTx(ctxFor(tA), (tx) =>
        tx.kernelProbe.create({ data: { tenantId: tB, id: uuidv7(), payload: 'x' } }),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('readOnly TenantTx refuses writes', async () => {
    await expect(
      tenantTx(
        ctxFor(tA),
        (tx) => tx.kernelProbe.create({ data: { tenantId: tA, id: uuidv7(), payload: 'ro' } }),
        { readOnly: true },
      ),
    ).rejects.toThrow(/read-only transaction/);
  });

  it('TEST-068: aborts at 5 s with SYSTEM_TIMEOUT, rolls back, and leaks no setting to the next borrower', async () => {
    const id = uuidv7();
    const started = performance.now();
    const err = await tenantTx(ctxFor(tA), async (tx) => {
      await tx.kernelProbe.create({ data: { tenantId: tA, id, payload: 'doomed' } });
      await tx.$queryRaw`SELECT pg_sleep(7)`;
    }).catch((e: unknown) => e);
    const elapsed = performance.now() - started;
    expect(err).toBeInstanceOf(ProblemError);
    expect(err).toMatchObject({ code: 'SYSTEM_TIMEOUT', status: 503, retryAfterSeconds: 1 });
    expect(String((err as ProblemError).cause)).toMatch(/statement timeout|57014/);
    expect(elapsed).toBeGreaterThanOrEqual(4_900);
    expect(elapsed).toBeLessThan(6_500);
    const rows = await tenantTx(ctxFor(tA), (tx) => tx.kernelProbe.findMany({ where: { id } }));
    expect(rows).toEqual([]);
    // 40 later transactions on the same 20 server connections see the role default, not 5 s.
    for (let i = 0; i < 40; i++) {
      const r = await h().prisma.$transaction(
        (tx) =>
          tx.$queryRaw<
            Array<{ st: string; t: string | null }>
          >`SELECT current_setting('statement_timeout') AS st, current_setting('app.current_tenant', true) AS t`,
      );
      expect(r[0]?.st).not.toBe('5s');
      expect(r[0]?.t ?? '').toBe('');
    }
  });

  it('TEST-068: the I/O guard throws SYSTEM_IO_IN_TRANSACTION inside a real TenantTx and rolls back', async () => {
    const id = uuidv7();
    for (const kind of ['kms', 'storage', 'http', 'redis', 'idp', 'bullmq'] as const) {
      const err = await tenantTx(ctxFor(tA), async (tx) => {
        await tx.kernelProbe.create({ data: { tenantId: tA, id: uuidv7(), payload: kind } });
        await tx.kernelProbe.findMany(); // a real DB round trip first: guard holds across awaits
        assertNoOpenTenantTx(kind);
      }).catch((e: unknown) => e);
      expect(err).toMatchObject({ code: 'SYSTEM_IO_IN_TRANSACTION', status: 500 });
    }
    const leftovers = await tenantTx(ctxFor(tA), (tx) =>
      tx.kernelProbe.findMany({
        where: { payload: { in: ['kms', 'storage', 'http', 'redis', 'idp', 'bullmq'] } },
      }),
    );
    expect(leftovers).toEqual([]);
    // after commit, outside the scope, I/O is allowed
    let afterCommitRan = false;
    await tenantTx(ctxFor(tA), async (tx) => {
      await tx.kernelProbe.create({ data: { tenantId: tA, id, payload: 'committed' } });
      tx.afterCommit(() => {
        assertNoOpenTenantTx('redis');
        afterCommitRan = true;
      });
    });
    expect(afterCommitRan).toBe(true);
  });

  it('ADR-003: tenant context does not survive the transaction across pooled server connections', async () => {
    await tenantTx(ctxFor(tA), (tx) => tx.$queryRaw`SELECT 1`);
    const leaks = await Promise.all(
      Array.from({ length: 200 }, () =>
        h().prisma.$transaction(
          async (tx) => {
            const r = await tx.$queryRaw<
              Array<{ t: string | null; n: bigint }>
            >`SELECT current_setting('app.current_tenant', true) AS t, (SELECT count(*) FROM app.kernel_probe) AS n`;
            return r[0];
          },
          // 200 concurrent starts queue behind the 20 pooled server connections; Prisma's default 2 s
          // maxWait makes the LAST starts depend on host throughput (CI P2028 "Unable to start a
          // transaction"). This test proves "no tenant context leaks across reused connections", not
          // start latency (that is the 1 000-TenantTx test below, which tolerates start refusals), so
          // the wait is widened; the 200 concurrent transactions and the leak assertion are unchanged.
          { maxWait: 30_000, timeout: 30_000 },
        ),
      ),
    );
    expect(leaks.filter((r) => (r?.t ?? '') !== '' || Number(r?.n) !== 0)).toEqual([]);
  });

  it('ADR-003: 1 000 concurrent TenantTx across 50 tenants — 0 statement errors, 0 cross-tenant reads, all commit', async () => {
    // What this proves: Mode A has no prepared-statement, protocol or tenant-binding failure under 1 000
    // concurrent interactive TenantTx on 20 pooled server connections, and every unit commits.
    // What it tolerates: a TenantTx that cannot START within the fixed 2 s maxWait is refused with the
    // §7.4 retryable 503 SYSTEM_TIMEOUT (Prisma P2028 "Unable to start a transaction") and the caller
    // retries after Retry-After, as a client would. Whether such refusals occur depends on host
    // throughput (the last of 1 000 waits for 980 others): measured locally 2026-12-06, 0–482 of 1 000
    // per burst; recorded as PERF-R0-01 for S02 pool sizing. Any other error fails the test.
    type Done = { tenantId: string; foreign: number; bound: string | undefined };
    const tenants = Array.from({ length: 50 }, () => uuidv7());
    const unit = (i: number) => {
      const tenantId = tenants[i % tenants.length]!;
      return tenantTx(ctxFor(tenantId), async (tx): Promise<Done> => {
        await tx.kernelProbe.create({ data: { tenantId, id: uuidv7(), payload: `c${i}` } });
        const mine = await tx.kernelProbe.findMany({ where: { payload: { startsWith: 'c' } } });
        const bound = await tx.$queryRaw<
          Array<{ t: string }>
        >`SELECT current_setting('app.current_tenant', true) AS t`;
        return {
          tenantId,
          foreign: mine.filter((r) => r.tenantId !== tenantId).length,
          bound: bound[0]?.t,
        };
      });
    };
    const isStartRefusal = (e: unknown) =>
      e instanceof ProblemError &&
      e.code === 'SYSTEM_TIMEOUT' &&
      /Unable to start a transaction/.test(String((e.cause as Error | undefined)?.message));

    const done: Done[] = [];
    let pending = Array.from({ length: 1_000 }, (_, i) => i);
    const refusalsPerRound: number[] = [];
    // Avoid the Docker port-proxy cold connect-burst limit (see warmPool).
    await warmPool(h().pool, 1_000);
    const started = performance.now();
    for (let round = 0; pending.length > 0 && round < 10; round++) {
      if (round > 0) await new Promise((r) => setTimeout(r, 1_000)); // Retry-After: 1
      const results = await Promise.allSettled(pending.map(unit));
      const other = results.filter((r) => r.status === 'rejected' && !isStartRefusal(r.reason));
      expect(other.map((r) => String((r as PromiseRejectedResult).reason))).toEqual([]);
      const next: number[] = [];
      results.forEach((r, k) =>
        r.status === 'fulfilled' ? done.push(r.value) : next.push(pending[k]!),
      );
      refusalsPerRound.push(next.length);
      pending = next;
    }
    process.stderr.write(
      `ADR-003 1000-burst: ${Math.round(performance.now() - started)} ms, start refusals per round ${JSON.stringify(refusalsPerRound)}
`,
    );
    expect(pending).toEqual([]);
    expect(done).toHaveLength(1_000);
    expect(done.filter((r) => r.foreign !== 0 || r.bound !== r.tenantId)).toEqual([]);
    // Persisted rows, counted per tenant through TenantTx (the table owner is bound by FORCE RLS too).
    const perTenant = await Promise.all(
      tenants.map((t) =>
        tenantTx(
          ctxFor(t),
          (tx) => tx.kernelProbe.count({ where: { payload: { startsWith: 'c' } } }),
          {
            readOnly: true,
          },
        ),
      ),
    );
    expect(perTenant.reduce((a, b) => a + b, 0)).toBe(1_000);
    expect(perTenant.every((n) => n === 20)).toBe(true);
  }, 120_000);

  it('ADR-003 Mode A: no named prepared statements exist on pooled server connections', async () => {
    const counts = await Promise.all(
      Array.from({ length: 40 }, () =>
        tenantTx(ctxFor(tA), async (tx) => {
          await tx.kernelProbe.findMany({ take: 1 });
          const r = await tx.$queryRaw<
            Array<{ n: bigint }>
          >`SELECT count(*) AS n FROM pg_prepared_statements`;
          return Number(r[0]?.n);
        }),
      ),
    );
    expect(counts.every((n) => n === 0)).toBe(true);
  });
});
