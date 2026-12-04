// ADR-003 spike scenarios (R0 LLD §16 LLD-R0-ADR-003 item 4; CONF-R0-14). TEST-ONLY, S00-C9.
// Acceptance tests named by the ADR: interactive transactions under concurrency; `set_config(…, true)`
// isolation across pooled transactions; error-free prepared-statement reuse under 1 000 concurrent TenantTx;
// TEST-068 (5 s abort). The production TenantTx and its I/O guard (rest of TEST-068) are S01.
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';

import type { StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  MODE_BOUNCER,
  SERVER_POOL_SIZE,
  bouncerConfig,
  bouncerUrl,
  inTenantTx,
  inTenantTxPrismaTimeoutOnly,
  prismaThroughBouncer,
  startBouncer,
  startPostgresWithFixture,
  stopAll,
  type Mode,
  type PrismaHandle,
  type SpikeEnv,
} from '../src/harness.js';

const CONCURRENCY = 1_000;
const TENANTS = 50;

const RESULTS_DIR = new URL('../results/', import.meta.url);
mkdirSync(RESULTS_DIR, { recursive: true });
const record = (scenario: string, data: Record<string, unknown>): void => {
  // One JSON line per scenario (results/ is gitignored); the evidence doc quotes these lines.
  const line = JSON.stringify({ at: new Date().toISOString(), scenario, ...data });
  appendFileSync(new URL('adr-003-results.jsonl', RESULTS_DIR), `${line}\n`);
};

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Prisma messages start with a blank line and an invocation header; keep the last non-empty line. */
const lastLine = (message: string): string =>
  message
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .at(-1) ?? '';

const describeError = (e: unknown): string =>
  e instanceof Error
    ? `${e.constructor.name}${'code' in e ? ` code=${String(e.code)}` : ''}: ${lastLine(e.message)}`
    : String(e);

let env: SpikeEnv;

beforeAll(async () => {
  env = await startPostgresWithFixture();
});

afterAll(async () => {
  await env?.admin.end();
  await stopAll(env?.postgres, env?.network);
});

describe.each<Mode>(['A', 'B'])('Mode %s through PgBouncer (transaction pooling)', (mode) => {
  let bouncer: StartedTestContainer;
  let h: PrismaHandle;
  const tag = `mode-${mode}`;

  beforeAll(async () => {
    bouncer = await startBouncer(env, MODE_BOUNCER[mode]);
    h = prismaThroughBouncer(bouncerUrl(env, bouncer, mode), mode === 'B', CONCURRENCY);
  });

  afterAll(async () => {
    await h?.close();
    await stopAll(bouncer);
  });

  it('runs in transaction pooling with the mode-specific prepared-statement setting', async () => {
    const cfg = await bouncerConfig(env, bouncer);
    record(`${tag}/config`, {
      pool_mode: cfg.get('pool_mode'),
      max_prepared_statements: cfg.get('max_prepared_statements'),
      default_pool_size: cfg.get('default_pool_size'),
    });
    expect(cfg.get('pool_mode')).toBe('transaction');
    expect(cfg.get('max_prepared_statements')).toBe(
      String(MODE_BOUNCER[mode].maxPreparedStatements),
    );
  });

  it('keeps set_config(…, true) transaction-local across pooled server connections', async () => {
    const tenant = randomUUID();
    await inTenantTx(h.prisma, tenant, (tx) =>
      tx.spikeProbe.create({
        data: { tenantId: tenant, id: randomUUID(), payload: `${tag}/local` },
      }),
    );

    // 200 later transactions, none binding a tenant, spread over every server connection in the pool.
    const probes = await Promise.all(
      Array.from({ length: 200 }, () =>
        h.prisma.$transaction(async (tx) => {
          const [row] = await tx.$queryRaw<
            { setting: string | null; pid: number; visible: bigint }[]
          >`
            SELECT current_setting('app.current_tenant', true) AS setting,
                   pg_backend_pid() AS pid,
                   (SELECT count(*) FROM app.spike_probe) AS visible`;
          return row;
        }),
      ),
    );
    const leaked = probes.filter((p) => p?.setting !== null && p?.setting !== '');
    const pids = new Set(probes.map((p) => p?.pid));
    record(`${tag}/tx-local`, {
      transactions: probes.length,
      serverBackends: pids.size,
      leaked: leaked.length,
    });
    expect(leaked).toHaveLength(0);
    expect(probes.every((p) => p?.visible === 0n)).toBe(true);
    // Server connections were reused (pooled), not one per client transaction.
    expect(pids.size).toBeLessThanOrEqual(SERVER_POOL_SIZE);
  });

  it('enforces FORCE RLS: no context sees nothing, cross-tenant writes fail, the connection survives', async () => {
    const t1 = randomUUID();
    const t2 = randomUUID();
    await inTenantTx(h.prisma, t1, (tx) =>
      tx.spikeProbe.create({ data: { tenantId: t1, id: randomUUID(), payload: `${tag}/rls` } }),
    );

    const seenByT2 = await inTenantTx(h.prisma, t2, (tx) => tx.spikeProbe.findMany());
    expect(seenByT2).toHaveLength(0);

    const noContext = await h.prisma.$transaction((tx) => tx.spikeProbe.count());
    expect(noContext).toBe(0);

    const crossWrite = inTenantTx(h.prisma, t2, (tx) =>
      tx.spikeProbe.create({ data: { tenantId: t1, id: randomUUID(), payload: `${tag}/cross` } }),
    );
    await expect(crossWrite).rejects.toThrow(/row-level security/i);

    const noContextWrite = h.prisma.$transaction((tx) =>
      tx.spikeProbe.create({
        data: { tenantId: t1, id: randomUUID(), payload: `${tag}/nocontext` },
      }),
    );
    await expect(noContextWrite).rejects.toThrow(/row-level security/i);

    const seenByT1 = await inTenantTx(h.prisma, t1, (tx) => tx.spikeProbe.findMany());
    expect(seenByT1.map((r) => r.tenantId)).toEqual([t1]);
    record(`${tag}/force-rls`, {
      t2Visible: seenByT2.length,
      noContextVisible: noContext,
      t1Visible: seenByT1.length,
    });
  });

  it('uses named server-side prepared statements only in Mode B', async () => {
    const tenant = randomUUID();
    const count = await inTenantTx(h.prisma, tenant, async (tx) => {
      await tx.spikeProbe.findMany();
      await tx.spikeProbe.count();
      const [row] = await tx.$queryRaw<
        { n: bigint }[]
      >`SELECT count(*) AS n FROM pg_prepared_statements`;
      return Number(row?.n ?? -1);
    });
    record(`${tag}/prepared`, { serverPreparedStatementsOnBackend: count });
    if (mode === 'A') expect(count).toBe(0);
    else expect(count).toBeGreaterThan(0);
  });

  it(`runs ${CONCURRENCY} concurrent TenantTx with no errors and no cross-tenant reads`, async () => {
    const tenants = Array.from({ length: TENANTS }, () => randomUUID());
    const payload = `${tag}/concurrency`;
    const started = performance.now();
    const outcomes = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, (_, i) => {
        const tenant = tenants[i % TENANTS] as string;
        return inTenantTx(h.prisma, tenant, async (tx) => {
          await tx.spikeProbe.create({ data: { tenantId: tenant, id: randomUUID(), payload } });
          const rows = await tx.spikeProbe.findMany({ where: { payload } });
          const [ctx] = await tx.$queryRaw<
            { t: string }[]
          >`SELECT current_setting('app.current_tenant', true) AS t`;
          return { tenant, foreign: rows.filter((r) => r.tenantId !== tenant).length, ctx: ctx?.t };
        });
      }),
    );
    const elapsedMs = Math.round(performance.now() - started);
    const failures = outcomes.filter((o) => o.status === 'rejected');
    const errorKinds = [...new Set(failures.map((f) => describeError(f.reason)))].slice(0, 5);
    const ok = outcomes.flatMap((o) => (o.status === 'fulfilled' ? [o.value] : []));
    const crossReads = ok.filter((v) => v.foreign > 0 || v.ctx !== v.tenant).length;
    const persisted = await env.admin.query<{ n: string }>(
      'SELECT count(*) AS n FROM app.spike_probe WHERE payload = $1',
      [payload],
    );
    record(`${tag}/concurrency`, {
      transactions: CONCURRENCY,
      tenants: TENANTS,
      serverPoolSize: SERVER_POOL_SIZE,
      failures: failures.length,
      errorKinds,
      crossReads,
      persisted: Number(persisted.rows[0]?.n),
      elapsedMs,
    });
    expect(failures).toHaveLength(0);
    expect(crossReads).toBe(0);
    expect(Number(persisted.rows[0]?.n)).toBe(CONCURRENCY);
  });

  // Spike finding (verified 2026-12-04, both modes): Prisma 7's interactive-transaction `timeout` does NOT
  // interrupt a statement still running at 5 s. The statement runs to completion (~7 s here); Prisma then
  // refuses the commit (P2028) and rolls back. So Prisma's timeout alone cannot meet TEST-068's "aborts at 5 s";
  // the LLD §5.4.1 server-side `statement_timeout` (next test) does.
  it('Prisma tx timeout does not interrupt an in-flight statement; commit is refused and nothing leaks', async () => {
    const tenant = randomUUID();
    const payload = `${tag}/expired-${randomUUID()}`;
    const started = performance.now();
    const slow = inTenantTxPrismaTimeoutOnly(h.prisma, tenant, async (tx) => {
      await tx.spikeProbe.create({ data: { tenantId: tenant, id: randomUUID(), payload } });
      await tx.$queryRaw`SELECT pg_sleep(7)::text AS slept`;
    });
    const error = await slow.then(
      () => undefined,
      (e: unknown) => e,
    );
    const abortedAfterMs = Math.round(performance.now() - started);

    // Is the server still executing the statement the client gave up on?
    const active = await env.admin.query<{ n: string }>(
      "SELECT count(*) AS n FROM pg_stat_activity WHERE usename = 'app_rw' AND query LIKE '%pg_sleep(7)%' AND state = 'active'",
    );
    const serverStillRunning = Number(active.rows[0]?.n);

    await new Promise((r) => setTimeout(r, 3_000)); // let the 7 s statement finish server-side
    const after = await Promise.all(
      Array.from({ length: 2 * SERVER_POOL_SIZE }, () =>
        h.prisma.$transaction(async (tx) => {
          const [row] = await tx.$queryRaw<
            { t: string | null }[]
          >`SELECT current_setting('app.current_tenant', true) AS t`;
          return row?.t ?? null;
        }),
      ),
    );
    const idleInTx = await env.admin.query<{ n: string }>(
      "SELECT count(*) AS n FROM pg_stat_activity WHERE usename = 'app_rw' AND state LIKE 'idle in transaction%'",
    );
    const persisted = await env.admin.query<{ n: string }>(
      'SELECT count(*) AS n FROM app.spike_probe WHERE payload = $1',
      [payload],
    );
    record(`${tag}/abort-5s`, {
      error: describeError(error),
      abortedAfterMs,
      serverStillRunningAfterClientAbort: serverStillRunning,
      writePersisted: Number(persisted.rows[0]?.n),
      leakedContextAfter: after.filter((t) => t !== null && t !== '').length,
      idleInTransaction: Number(idleInTx.rows[0]?.n),
    });
    expect(error).toMatchObject({ code: 'P2028' });
    // Not interrupted at 5 s: the client returned only after the 7 s statement finished.
    expect(abortedAfterMs).toBeGreaterThanOrEqual(6_900);
    expect(serverStillRunning).toBe(0);
    expect(Number(persisted.rows[0]?.n)).toBe(0);
    expect(after.filter((t) => t !== null && t !== '')).toHaveLength(0);
    expect(Number(idleInTx.rows[0]?.n)).toBe(0);
  });

  it('LLD §5.4.1 TenantTx shape aborts at 5 s server-side, rolls back, and leaks no setting', async () => {
    const tenant = randomUUID();
    const payload = `${tag}/stmt-timeout-${randomUUID()}`;
    const started = performance.now();
    const error = await inTenantTx(h.prisma, tenant, async (tx) => {
      await tx.spikeProbe.create({ data: { tenantId: tenant, id: randomUUID(), payload } });
      await tx.$queryRaw`SELECT pg_sleep(7)::text AS slept`;
    }).then(
      () => undefined,
      (e: unknown) => e,
    );
    const elapsedMs = Math.round(performance.now() - started);
    const persisted = await env.admin.query<{ n: string }>(
      'SELECT count(*) AS n FROM app.spike_probe WHERE payload = $1',
      [payload],
    );
    const after = await Promise.all(
      Array.from({ length: 2 * SERVER_POOL_SIZE }, () =>
        h.prisma.$transaction(async (tx) => {
          const [row] = await tx.$queryRaw<
            { v: string }[]
          >`SELECT current_setting('statement_timeout') AS v`;
          return row?.v;
        }),
      ),
    );
    record(`${tag}/statement-timeout`, {
      error: describeError(error),
      elapsedMs,
      writePersisted: Number(persisted.rows[0]?.n),
      leakedTimeoutAfter: after.filter((v) => v !== '0').length,
    });
    expect(messageOf(error)).toMatch(/57014/);
    expect(messageOf(error)).toMatch(/statement timeout/i);
    // Measured from before BEGIN, so the bound includes set-up round trips; the cancel is server-side at 5 s.
    expect(elapsedMs).toBeGreaterThanOrEqual(4_900);
    expect(elapsedMs).toBeLessThan(6_000);
    expect(Number(persisted.rows[0]?.n)).toBe(0);
    expect(after.every((v) => v === '0')).toBe(true);
  });
});

describe('negative control: named statements through PgBouncer with max_prepared_statements = 0', () => {
  let bouncer: StartedTestContainer;
  let h: PrismaHandle;

  beforeAll(async () => {
    bouncer = await startBouncer(env, MODE_BOUNCER.A);
    h = prismaThroughBouncer(bouncerUrl(env, bouncer, 'B'), true, 200);
  });

  afterAll(async () => {
    await h?.close();
    await stopAll(bouncer);
  });

  it('fails, which shows the PgBouncer setting is what makes Mode B work', async () => {
    const tenant = randomUUID();
    const outcomes = await Promise.allSettled(
      Array.from({ length: 200 }, () =>
        inTenantTx(h.prisma, tenant, (tx) => tx.spikeProbe.count()),
      ),
    );
    const failures = outcomes.filter((o) => o.status === 'rejected');
    const errorKinds = [...new Set(failures.map((f) => describeError(f.reason)))].slice(0, 5);
    record('negative-control/named-statements-without-bouncer-support', {
      transactions: outcomes.length,
      failures: failures.length,
      errorKinds,
    });
    expect(failures.length).toBeGreaterThan(0);
    expect(errorKinds.join(' ')).toMatch(/prepared statement/i);
  });
});
