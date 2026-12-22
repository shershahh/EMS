// Integration test (needs Docker): the real BullMQ / Redis path of S03-C2b on redis:7.4.7 (digest-pinned,
// as the rate-limiter and kill-switch suites) and PostgreSQL 16.
//   end to end   outbox -> relay -> BullMQ -> worker -> InboxFacade, delivered once
//   TEST-065     8 attempts with the injected (fast) backoff, then {queue}.dlq + alert
//   TEST-017     an invalid envelope fails permanently on the FIRST attempt (no retries) -> DLQ + alert
//   TEST-063     lost work signal -> delivered by the sweep within 30 s (sweep logic + clock injection)
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { StaticEnvelopeKeyring, tenantContext, uuidv7, type TenantContext } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import pg from 'pg';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  BullMqPublisher,
  InboxFacade,
  MAX_ATTEMPTS,
  OUTBOX_DIRTY_KEY,
  OutboxFacade,
  RedisWorkSignal,
  SWEEP_INTERVAL_MS,
  createEventWorker,
  dueRelayTenants,
  recordRelayRun,
  relayTenant,
  type DeadLetter,
  type EventingTenantTx,
  type EventingTx,
} from '../public/index.js';

const POSTGRES_IMAGE = 'postgres:16.16-alpine';
const REDIS_IMAGE =
  'redis:7.4.7-alpine@sha256:02f2cc4882f8bf87c79a220ac958f58c700bdec0dfb9b9ea61b62fb0e8f1bfcf';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const keyring = new StaticEnvelopeKeyring('k1', { k1: randomBytes(32) });
const NOW_ISO = '2026-12-15T10:00:00+05:30';

async function until<T>(fn: () => Promise<T | undefined | false>, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe('S03-C2b BullMQ + Redis path', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisC: StartedTestContainer;
  let appRw: pg.Pool;
  let admin: pg.Pool;
  let redis: Redis;
  let publisher: BullMqPublisher;
  const conn = () => ({
    host: redisC.getHost(),
    port: redisC.getMappedPort(6379),
    maxRetriesPerRequest: null,
  });
  const closers: (() => Promise<void>)[] = [];

  const tenantTx: EventingTenantTx = async (ctx: TenantContext, fn) => {
    const c = await appRw.connect();
    const hooks: (() => void | Promise<void>)[] = [];
    const toSql = (q: TemplateStringsArray) =>
      q.reduce((acc, part, i) => (i === 0 ? part : `${acc}$${i}${part}`), '');
    const tx: EventingTx = {
      $queryRaw: async <T>(q: TemplateStringsArray, ...v: unknown[]) =>
        (await c.query(toSql(q), v)).rows as T,
      $executeRaw: async (q: TemplateStringsArray, ...v: unknown[]) =>
        (await c.query(toSql(q), v)).rowCount ?? 0,
      afterCommit: (h) => void hooks.push(h),
    };
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_tenant', $1, true)", [ctx.tenantId]);
      const r = await fn(tx);
      await c.query('COMMIT');
      for (const h of hooks) await h();
      return r;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  };
  const ctxFor = (tenantId: string) =>
    tenantContext({
      tenantId,
      actor: { type: 'USER', id: 'u1' },
      source: 'JWT',
      correlationId: 'c',
      requestId: 'r',
    });
  const outbox = () => new OutboxFacade({ workSignal: new RedisWorkSignal(redis) });
  const appendDeactivated = (tenantId: string, userId: string) =>
    tenantTx(ctxFor(tenantId), (tx) =>
      outbox().append(
        tx,
        { tenantId, correlationId: 'c' },
        {
          aggregateType: 'user',
          aggregateId: userId,
          eventType: 'identity.user.deactivated',
          eventVersion: 1,
          payload: { userId, newStatus: 'DEACTIVATED', at: NOW_ISO },
        },
      ),
    );

  beforeAll(async () => {
    [postgres, redisC] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).start(),
      new GenericContainer(REDIS_IMAGE)
        .withExposedPorts(6379)
        .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
        .start(),
    ]);
    const passwords = Object.fromEntries(ROLES.map((r) => [r, randomUUID().replace(/-/g, '')]));
    const su = new pg.Client({ connectionString: postgres.getConnectionUri() });
    await su.connect();
    try {
      await su.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
      for (const r of ROLES) await su.query(`ALTER ROLE ${r} PASSWORD '${passwords[r]}'`);
    } finally {
      await su.end();
    }
    const url = (role: string) =>
      `postgres://${role}:${passwords[role]}@${postgres.getHost()}:${postgres.getPort()}/${postgres.getDatabase()}`;
    await migrateUp(url('migrator'));
    appRw = new pg.Pool({ connectionString: url('app_rw'), max: 6 });
    admin = new pg.Pool({ connectionString: postgres.getConnectionUri(), max: 2 });
    redis = new Redis(conn());
    publisher = new BullMqPublisher(conn());
  });
  afterAll(async () => {
    for (const c of closers) await c().catch(() => undefined);
    await publisher?.close();
    await redis?.quit().catch(() => undefined);
    await appRw?.end();
    await admin?.end();
    await postgres?.stop();
    await redisC?.stop();
  });

  it('outbox -> relay -> BullMQ -> worker -> inbox: delivered once, in seq order, with a valid envelope', async () => {
    const T = uuidv7();
    const u = randomUUID();
    for (let i = 0; i < 5; i++) await appendDeactivated(T, u);
    const inbox = new InboxFacade({ tenantTx, keyring });
    const seen: number[] = [];
    const w = createEventWorker({
      queue: 'platform',
      connection: conn(),
      concurrency: 1,
      processor: async (job) => {
        if (job.name !== 'authz.cache.invalidate') return; // other consumers of EVT-007 are not under test
        await inbox.consume(
          job.name,
          { data: job.data as never },
          async (_tx, ev) => void seen.push(ev.seq),
        );
      },
    });
    closers.push(w.close);
    for (let i = 0; i < 20; i++)
      await relayTenant({ tenantTx, queue: publisher, keyring, workerId: 'w' }, T);
    await until(async () => seen.length >= 5 && seen);
    expect(seen).toEqual([1, 2, 3, 4, 5]);
    // re-adding the same relay output is a no-op (job-id de-dup): nothing is delivered twice
    const published = await admin.query(
      `SELECT count(*)::int AS n FROM app.outbox_events WHERE tenant_id=$1 AND published_at IS NOT NULL`,
      [T],
    );
    expect(published.rows[0].n).toBe(5);
    await w.close();
  });

  it('TEST-065: a handler that always fails is attempted 8 times, then lands in platform.dlq and alerts', async () => {
    const T = uuidv7();
    const alerts: DeadLetter[] = [];
    let attempts = 0;
    const q = 'platform';
    await new Queue(q, { connection: conn() }).obliterate({ force: true }).catch(() => undefined);
    const w = createEventWorker({
      queue: q,
      connection: conn(),
      backoff: () => 5,
      onDeadLetter: (d) => alerts.push(d),
      processor: async () => {
        attempts += 1;
        throw new Error('downstream 500');
      },
    });
    closers.push(w.close);
    await publisher.add(
      q,
      'authz.cache.invalidate',
      { x: T },
      { jobId: `t65__${T}`, attempts: MAX_ATTEMPTS },
    );
    const alert = await until(async () => alerts[0]);
    expect(attempts).toBe(MAX_ATTEMPTS);
    expect(alert).toMatchObject({
      queue: q,
      jobName: 'authz.cache.invalidate',
      attemptsMade: MAX_ATTEMPTS,
      permanent: false,
    });
    const dlq = new Queue('platform.dlq', { connection: conn() });
    const entries = await dlq.getJobs(['waiting', 'delayed', 'active', 'completed']);
    expect(entries.some((j) => (j.data as { jobId?: string }).jobId === `t65__${T}`)).toBe(true);
    await dlq.close();
    await w.close();
  });

  it('TEST-017: an invalid envelope fails permanently on the first attempt (no retries) and alerts', async () => {
    const T = uuidv7();
    const u = randomUUID();
    await appendDeactivated(T, u);
    const alerts: DeadLetter[] = [];
    let handlerRuns = 0;
    let attempts = 0;
    const inbox = new InboxFacade({ tenantTx, keyring });
    const queue = 'platform';
    const w = createEventWorker({
      queue,
      connection: conn(),
      backoff: () => 5,
      onDeadLetter: (d) => alerts.push(d),
      processor: async (job) => {
        if (
          job.name !== 'identity.revoke_sessions' ||
          (job.data as { event: { tenantId: string } }).event.tenantId !== T
        )
          return;
        attempts += 1;
        await inbox.consume(
          job.name,
          { data: job.data as never },
          async () => void (handlerRuns += 1),
        );
      },
    });
    closers.push(w.close);
    // relay with a keyring whose key the consumer does not know: every envelope is BAD_HMAC for it
    const rogue = new StaticEnvelopeKeyring('k1', { k1: randomBytes(32) });
    for (let i = 0; i < 5; i++)
      await relayTenant({ tenantTx, queue: publisher, keyring: rogue, workerId: 'w' }, T);
    const alert = await until(async () =>
      alerts.find((a) => a.jobName === 'identity.revoke_sessions'),
    );
    expect(alert.permanent).toBe(true);
    expect(alert.reason).toMatch(/SYSTEM_ENVELOPE_INVALID: BAD_HMAC/);
    expect(attempts).toBe(1); // permanent: never retried
    expect(handlerRuns).toBe(0);
    await w.close();
  });

  it('TEST-063: a lost work signal is delivered by the sweep within 30 s', async () => {
    const T = uuidv7();
    const u = randomUUID();
    await appendDeactivated(T, u);
    await redis.zrem(OUTBOX_DIRTY_KEY, T); // the signal is lost
    const t0 = 1_800_000_000_000;
    // nothing signalled and a non-sweep tick: not due
    expect(await dueRelayTenants(redis, [T], t0, { sweep: false })).not.toContain(T);
    // sweep tick with no relay run recorded yet: due
    expect(await dueRelayTenants(redis, [T], t0, { sweep: true })).toContain(T);
    await recordRelayRun(redis, T, t0);
    // swept again 29 s later: relay ran recently, not due; 30 s later: due again
    expect(
      await dueRelayTenants(redis, [T], t0 + SWEEP_INTERVAL_MS - 1, { sweep: true }),
    ).not.toContain(T);
    expect(await dueRelayTenants(redis, [T], t0 + SWEEP_INTERVAL_MS, { sweep: true })).toContain(T);
    // and the relay the sweep triggers publishes the row (delay bounded by the sweep interval)
    const r = await relayTenant({ tenantTx, queue: publisher, keyring, workerId: 'w' }, T);
    expect(r.published).toBe(1);
  });

  it('a committed append raises the dirty signal with the tenant as member; a rollback does not', async () => {
    const T = uuidv7();
    await redis.zrem(OUTBOX_DIRTY_KEY, T);
    await tenantTx(ctxFor(T), async (tx) => {
      await outbox().append(
        tx,
        { tenantId: T, correlationId: 'c' },
        {
          aggregateType: 'user',
          aggregateId: randomUUID(),
          eventType: 'identity.user.invited',
          eventVersion: 1,
          payload: { userId: randomUUID(), source: 'INVITE', at: NOW_ISO },
        },
      );
      throw new Error('rollback');
    }).catch(() => undefined);
    expect(await redis.zscore(OUTBOX_DIRTY_KEY, T)).toBeNull();
    const u = randomUUID();
    await tenantTx(ctxFor(T), (tx) =>
      outbox().append(
        tx,
        { tenantId: T, correlationId: 'c' },
        {
          aggregateType: 'user',
          aggregateId: u,
          eventType: 'identity.user.invited',
          eventVersion: 1,
          payload: { userId: u, source: 'INVITE', at: NOW_ISO },
        },
      ),
    );
    expect(await redis.zscore(OUTBOX_DIRTY_KEY, T)).not.toBeNull();
  });
});
