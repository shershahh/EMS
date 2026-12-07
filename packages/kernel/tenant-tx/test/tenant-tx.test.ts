// S01-C3 unit: TenantTx control flow against a recording fake client (no database).
// The database-backed behaviour (5 s abort, RLS binding, PgBouncer Mode A) is TEST-068 in
// tenant-tx.int.test.ts; this file pins the §5.4.1 statement order, options, guard, retry and metrics.
import { MeterProvider, MetricReader, type ResourceMetrics } from '@opentelemetry/sdk-metrics';
import { describe, expect, it } from 'vitest';

import { ProblemError } from '../../problem/index.js';
import { tenantContext, type TenantContext } from '../../tenant-context/index.js';
import { uuidv7 } from '../../uuidv7/index.js';
import { assertNoOpenTenantTx, guardedFetch, isInTenantTx } from '../io-guard.js';
import {
  TENANT_TX_DURATION,
  TENANT_TX_MAX_WAIT_MS,
  TENANT_TX_RETRIES,
  TENANT_TX_TIMEOUT_MS,
  TENANT_TX_TOTAL,
  createTenantTx,
  sqlStateOf,
  type RawTxClient,
  type TxCapableClient,
} from '../tenant-tx.js';

class CollectingReader extends MetricReader {
  protected async onShutdown(): Promise<void> {}
  protected async onForceFlush(): Promise<void> {}
}

interface FakeTx extends RawTxClient {
  readonly log: string[];
  probe(): string;
}

/** Records statements; `failures` are thrown (in order) at the start of successive transactions. */
function fakeClient(name: string, failures: unknown[] = []) {
  const log: string[] = [];
  const options: unknown[] = [];
  let transactions = 0;
  const client: TxCapableClient<FakeTx> = {
    async $transaction(fn, opts) {
      transactions++;
      options.push(opts);
      log.push(`${name}:BEGIN`);
      const tx: FakeTx = {
        log,
        probe: () => `${name}-probe`,
        async $executeRaw(q, ...v) {
          log.push(q.join('?') + ' ' + JSON.stringify(v));
          return 1;
        },
        async $executeRawUnsafe(q) {
          log.push(q);
          return 0;
        },
      };
      try {
        const failure = failures.shift();
        if (failure !== undefined) throw failure;
        const out = await fn(tx);
        log.push(`${name}:COMMIT`);
        return out;
      } catch (e) {
        log.push(`${name}:ROLLBACK`);
        throw e;
      }
    },
  };
  return { client, log, options, count: () => transactions };
}

const ctx = (): TenantContext =>
  tenantContext({
    tenantId: uuidv7(),
    actor: { type: 'SYSTEM', id: 'test' },
    source: 'SCHEDULER',
    correlationId: 'c',
    requestId: 'r',
  });

const noSleep = async () => {};

async function sums(reader: CollectingReader, name: string) {
  const { resourceMetrics } = await reader.collect();
  const out: Array<{ attrs: Record<string, unknown>; value: unknown }> = [];
  for (const sm of (resourceMetrics as ResourceMetrics).scopeMetrics)
    for (const m of sm.metrics)
      if (m.descriptor.name === name)
        for (const p of m.dataPoints) out.push({ attrs: p.attributes, value: p.value });
  return out;
}

describe('TenantTx (unit)', () => {
  it('binds tenant and 5 s statement_timeout first, with the fixed §5.4.1 options', async () => {
    const f = fakeClient('p');
    const tenantTx = createTenantTx({ primary: f.client });
    const c = ctx();
    const out = await tenantTx(c, async (tx) => tx.probe());
    expect(out).toBe('p-probe');
    expect(f.log).toEqual([
      'p:BEGIN',
      `SELECT set_config('app.current_tenant', ?, true) ${JSON.stringify([c.tenantId])}`,
      "SELECT set_config('statement_timeout', '5000', true) []",
      'p:COMMIT',
    ]);
    expect(f.options).toEqual([{ timeout: 5000, maxWait: 2000, isolationLevel: 'ReadCommitted' }]);
    expect([TENANT_TX_TIMEOUT_MS, TENANT_TX_MAX_WAIT_MS]).toEqual([5000, 2000]);
  });

  it('has no timeout override: unknown options do not change the 5 s limit (ERRATA-R0-01)', async () => {
    const f = fakeClient('p');
    const tenantTx = createTenantTx({ primary: f.client });
    await tenantTx(ctx(), async () => 1, { timeout: 60_000, isolation: 'Serializable' } as never);
    expect(f.options).toEqual([{ timeout: 5000, maxWait: 2000, isolationLevel: 'Serializable' }]);
  });

  it('sets READ ONLY for readOnly and routes replica reads (read-only) to the replica', async () => {
    const p = fakeClient('p');
    const r = fakeClient('r');
    const tenantTx = createTenantTx({ primary: p.client, replica: r.client });
    await tenantTx(ctx(), async () => 1, { readOnly: true });
    expect(p.log).toContain('SET TRANSACTION READ ONLY');
    await tenantTx(ctx(), async (tx) => tx.probe(), { replica: true });
    expect(r.log).toContain('SET TRANSACTION READ ONLY');
    expect(r.count()).toBe(1);
    // no replica configured: primary, still read-only
    const solo = fakeClient('s');
    await createTenantTx({ primary: solo.client })(ctx(), async () => 1, { replica: true });
    expect(solo.log).toContain('SET TRANSACTION READ ONLY');
  });

  it('rejects an invalid context before acquiring a connection', async () => {
    const f = fakeClient('p');
    const tenantTx = createTenantTx({ primary: f.client });
    const bad = { ...ctx(), tenantId: "x'); DROP TABLE app.users; --" } as unknown as TenantContext;
    await expect(tenantTx(bad, async () => 1)).rejects.toThrow(/invalid tenant context/);
    expect(f.count()).toBe(0);
  });

  it('I/O guard: external I/O inside the callback throws SYSTEM_IO_IN_TRANSACTION and rolls back', async () => {
    const f = fakeClient('p');
    const tenantTx = createTenantTx({ primary: f.client });
    for (const kind of ['kms', 'storage', 'http', 'redis', 'idp', 'bullmq'] as const) {
      const err = await tenantTx(ctx(), async () => {
        await Promise.resolve(); // across an await, still inside the scope
        assertNoOpenTenantTx(kind);
      }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ProblemError);
      expect(err).toMatchObject({ code: 'SYSTEM_IO_IN_TRANSACTION', status: 500 });
    }
    expect(f.log.filter((l) => l === 'p:ROLLBACK')).toHaveLength(6);
    expect(() => assertNoOpenTenantTx('http')).not.toThrow(); // outside a TenantTx: allowed
    await expect(
      // eslint-disable-next-line no-restricted-syntax -- deliberate violation: proves the runtime guard behind the lint rule
      tenantTx(ctx(), async () => guardedFetch('http://127.0.0.1:9')),
    ).rejects.toMatchObject({ code: 'SYSTEM_IO_IN_TRANSACTION' });
  });

  it('refuses a nested TenantTx and leaves no scope behind', async () => {
    const f = fakeClient('p');
    const tenantTx = createTenantTx({ primary: f.client });
    await expect(tenantTx(ctx(), async () => tenantTx(ctx(), async () => 1))).rejects.toMatchObject(
      { code: 'SYSTEM_IO_IN_TRANSACTION' },
    );
    expect(isInTenantTx()).toBe(false);
  });

  it('runs afterCommit hooks after commit, outside the guard; not on rollback', async () => {
    const f = fakeClient('p');
    const events: string[] = [];
    const tenantTx = createTenantTx({ primary: f.client });
    await tenantTx(ctx(), async (tx) => {
      tx.afterCommit(() => {
        events.push(`hook inTx=${isInTenantTx()} committed=${f.log.includes('p:COMMIT')}`);
        assertNoOpenTenantTx('redis'); // allowed after commit
      });
      events.push('body');
    });
    expect(events).toEqual(['body', 'hook inTx=false committed=true']);

    const ran: string[] = [];
    await expect(
      tenantTx(ctx(), async (tx) => {
        tx.afterCommit(() => void ran.push('x'));
        throw new ProblemError('CONFLICT_STATE');
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT_STATE' });
    expect(ran).toEqual([]);
  });

  it('a failing afterCommit hook does not fail the committed unit', async () => {
    const f = fakeClient('p');
    const seen: unknown[] = [];
    const tenantTx = createTenantTx({ primary: f.client, onAfterCommitError: (e) => seen.push(e) });
    const out = await tenantTx(ctx(), async (tx) => {
      tx.afterCommit(() => {
        throw new Error('signal failed');
      });
      tx.afterCommit(() => void seen.push('second ran'));
      return 'ok';
    });
    expect(out).toBe('ok');
    expect(seen).toHaveLength(2);
  });

  it('retries 40P01/40001 up to 3 times (§8.1), then 503 SYSTEM_TIMEOUT', async () => {
    const deadlock = Object.assign(new Error('deadlock detected'), { code: '40P01' });
    const serial = { meta: { driverAdapterError: { cause: { originalCode: '40001' } } } };
    const ok = fakeClient('p', [deadlock, serial]);
    const delays: number[] = [];
    const tx1 = createTenantTx({ primary: ok.client, sleep: async (ms) => void delays.push(ms) });
    expect(await tx1(ctx(), async () => 'done')).toBe('done');
    expect(ok.count()).toBe(3);
    expect(delays.every((d) => d >= 50 && d <= 200)).toBe(true);

    const never = fakeClient('p', [deadlock, deadlock, deadlock, deadlock, deadlock]);
    const tx2 = createTenantTx({ primary: never.client, sleep: noSleep });
    await expect(tx2(ctx(), async () => 1)).rejects.toMatchObject({
      code: 'SYSTEM_TIMEOUT',
      status: 503,
      retryAfterSeconds: 1,
    });
    expect(never.count()).toBe(4); // 1 + 3 retries
  });

  it('maps statement timeout, lock timeout and Prisma P2028/P2024 to SYSTEM_TIMEOUT', async () => {
    for (const e of [
      Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }),
      Object.assign(new Error('lock timeout'), { code: '55P03' }),
      Object.assign(new Error('Transaction already closed'), { code: 'P2028' }),
      Object.assign(new Error('Timed out fetching a new connection'), { code: 'P2024' }),
    ]) {
      const f = fakeClient('p', [e]);
      await expect(
        createTenantTx({ primary: f.client })(ctx(), async () => 1),
      ).rejects.toMatchObject({
        code: 'SYSTEM_TIMEOUT',
      });
      expect(f.count()).toBe(1); // not retried
    }
  });

  it('rethrows other errors unchanged (callers map them to SYSTEM_INTERNAL)', async () => {
    const boom = new Error('unique violation');
    const f = fakeClient('p', [boom]);
    await expect(createTenantTx({ primary: f.client })(ctx(), async () => 1)).rejects.toBe(boom);
  });

  it('sqlStateOf reads pg, adapter and message shapes and ignores Prisma P-codes', () => {
    expect(sqlStateOf({ code: '57014' })).toBe('57014');
    expect(sqlStateOf({ code: 'P2010', meta: { code: '40001' } })).toBe('40001');
    expect(sqlStateOf({ cause: { originalCode: '55P03' } })).toBe('55P03');
    expect(sqlStateOf(new Error('ERROR: 57014 canceling statement'))).toBe('57014');
    expect(sqlStateOf({ code: 'P2028' })).toBeUndefined();
    expect(sqlStateOf(null)).toBeUndefined();
  });

  it('records duration and outcome metrics without tenant labels', async () => {
    const reader = new CollectingReader();
    const meter = new MeterProvider({ readers: [reader] }).getMeter('test');
    const timeout = Object.assign(new Error('x'), { code: '57014' });
    const deadlock = Object.assign(new Error('x'), { code: '40P01' });
    const f = fakeClient('p', [deadlock, undefined, timeout]);
    const tenantTx = createTenantTx({ primary: f.client, meter, sleep: noSleep });
    await tenantTx(ctx(), async () => 1); // retry then commit
    await tenantTx(ctx(), async () => 1).catch(() => undefined); // timeout (third failure slot)
    await tenantTx(ctx(), async () => {
      throw new ProblemError('CONFLICT_STATE');
    }).catch(() => undefined);
    await tenantTx(ctx(), async () => assertNoOpenTenantTx('kms')).catch(() => undefined);

    const totals = await sums(reader, TENANT_TX_TOTAL);
    const byOutcome = Object.fromEntries(totals.map((t) => [t.attrs['outcome'], t.value]));
    expect(byOutcome).toEqual({ commit: 1, timeout: 1, rollback: 1, io_guard: 1 });
    expect((await sums(reader, TENANT_TX_RETRIES)).map((r) => r.value)).toEqual([1]);
    const durations = await sums(reader, TENANT_TX_DURATION);
    expect(durations).toHaveLength(4);
    for (const d of [...totals, ...durations])
      expect(Object.keys(d.attrs).sort()).toEqual(['isolation', 'outcome', 'read_only', 'replica']);
  });
});
