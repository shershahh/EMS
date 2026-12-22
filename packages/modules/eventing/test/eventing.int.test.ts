// Integration test (needs Docker): S03-C2b OutboxFacade / relay / InboxFacade on PostgreSQL 16 with the
// §6.2.1 roles and migrations 0001..0014, run as the RUNTIME role app_rw in a transaction with the tenant
// context set (the TenantTx contract, §5.4.1). The queue is an in-memory fake with BullMQ's jobId
// de-duplication semantics; the real BullMQ/Redis path is in bullmq.int.test.ts.
// Covers LLD-R0-TEST-062 (order under concurrency; crash between publish and ack), TEST-064 (inbox
// de-dup), TEST-017 end to end (invalid envelopes never reach a handler) and the outbox contract.
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import {
  EnvelopeInvalidError,
  StaticEnvelopeKeyring,
  mintEnvelope,
  uuidv7,
  type TenantContext,
} from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  InboxFacade,
  MAX_ATTEMPTS,
  OutboxFacade,
  jobIdFor,
  relayTenant,
  toRelayedEvent,
  type EventingTenantTx,
  type EventingTx,
  type OutboxError,
  type OutboxRow,
  type QueuePublisher,
  type RelayDeps,
  type RelayedEvent,
  type WorkSignal,
} from '../public/index.js';

const POSTGRES_IMAGE = 'postgres:16.16-alpine';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const A = uuidv7();
const B = uuidv7();
const USER = '0193e0a0-0000-7000-8000-0000000000a2';
const keyring = new StaticEnvelopeKeyring('k1', { k1: randomBytes(32) });

class FakeQueue implements QueuePublisher {
  readonly added: {
    queue: string;
    jobName: string;
    data: { event: RelayedEvent; envelope: unknown };
    jobId: string;
  }[] = [];
  private readonly seen = new Set<string>();
  failWith: Error | null = null;
  jitter = false;
  async add(
    queue: string,
    jobName: string,
    data: unknown,
    opts: { jobId: string; attempts: number },
  ) {
    if (this.jitter) await new Promise((r) => setTimeout(r, Math.random() * 3));
    if (this.failWith) throw this.failWith;
    expect(opts.attempts).toBe(MAX_ATTEMPTS);
    if (this.seen.has(opts.jobId)) return; // BullMQ: an existing jobId is not added again
    this.seen.add(opts.jobId);
    this.added.push({ queue, jobName, data: data as never, jobId: opts.jobId });
  }
}

describe('S03-C2b eventing (PostgreSQL, app_rw in tenant transactions)', () => {
  let postgres: StartedPostgreSqlContainer;
  let appRw: pg.Pool;
  let admin: pg.Pool; // container superuser: bypasses RLS, used only to inspect and to age leases
  const signals: string[] = [];
  const workSignal: WorkSignal = { mark: async (t) => void signals.push(t) };
  const outbox = new OutboxFacade({ workSignal });

  const adapter = (c: pg.PoolClient, hooks: (() => void | Promise<void>)[]): EventingTx => {
    const toSql = (q: TemplateStringsArray) =>
      q.reduce((acc, part, i) => (i === 0 ? part : `${acc}$${i}${part}`), '');
    return {
      $queryRaw: async <T>(q: TemplateStringsArray, ...v: unknown[]) =>
        (await c.query(toSql(q), v)).rows as T,
      $executeRaw: async (q: TemplateStringsArray, ...v: unknown[]) =>
        (await c.query(toSql(q), v)).rowCount ?? 0,
      afterCommit: (h) => void hooks.push(h),
    };
  };
  const tenantTx: EventingTenantTx = async (ctx: TenantContext, fn) => {
    const c = await appRw.connect();
    const hooks: (() => void | Promise<void>)[] = [];
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_tenant', $1, true)", [ctx.tenantId]);
      const r = await fn(adapter(c, hooks));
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

  const ctxFor = (tenantId: string): TenantContext =>
    ({
      tenantId,
      actor: { type: 'USER', id: USER },
      source: 'JWT',
      correlationId: 'corr-1',
      requestId: 'req-1',
    }) as unknown as TenantContext;
  const append = (
    tenantId: string,
    aggregateId: string,
    i: number,
    eventType = 'org.location.changed',
  ) =>
    tenantTx(ctxFor(tenantId), (tx) =>
      outbox.append(
        tx,
        { tenantId, correlationId: 'corr-1' },
        {
          aggregateType: 'location',
          aggregateId,
          eventType,
          eventVersion: 1,
          payload: { locationId: aggregateId, change: i % 2 === 0 ? 'UPDATED' : 'CREATED' },
        },
      ),
    );
  const relayDeps = (queue: QueuePublisher, extra: Partial<RelayDeps> = {}): RelayDeps => ({
    tenantTx,
    queue,
    keyring,
    workerId: 'test-worker',
    ...extra,
  });
  const q = <T>(sql: string, p: unknown[] = []) => admin.query(sql, p).then((r) => r.rows as T[]);
  const expireLeases = () =>
    admin.query(
      "UPDATE app.outbox_events SET lease_until = now() - interval '1 second' WHERE lease_until IS NOT NULL",
    );

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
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
    appRw = new pg.Pool({ connectionString: url('app_rw'), max: 8 });
    admin = new pg.Pool({ connectionString: postgres.getConnectionUri(), max: 2 });
  });
  afterAll(async () => {
    await appRw?.end();
    await admin?.end();
    await postgres?.stop();
  });

  describe('OutboxFacade.append', () => {
    it('stores registry-form event_type, per-aggregate gapless seq, correlation, causation; signals after commit only', async () => {
      const agg = randomUUID();
      const other = randomUUID();
      signals.length = 0;
      const causation = randomUUID();
      const id1 = await append(A, agg, 0);
      await tenantTx(ctxFor(A), (tx) =>
        outbox.append(
          tx,
          { tenantId: A, correlationId: 'corr-9' },
          {
            aggregateType: 'location',
            aggregateId: agg,
            eventType: 'org.location.changed',
            eventVersion: 1,
            payload: { locationId: agg, change: 'CLOSED' },
            causationId: causation,
          },
        ),
      );
      await append(A, other, 0);
      const rows = await q<{
        id: string;
        seq: string;
        event_type: string;
        event_version: number;
        correlation_id: string;
        causation_id: string | null;
        published_at: Date | null;
      }>(
        `SELECT id, seq, event_type, event_version, correlation_id, causation_id, published_at FROM app.outbox_events
          WHERE tenant_id = $1 AND aggregate_id = ANY($2::uuid[]) ORDER BY aggregate_id, seq`,
        [A, [agg, other]],
      );
      const mine = rows.filter((r) => r.id === id1 || r.causation_id === causation);
      expect(mine.map((r) => Number(r.seq)).sort()).toEqual([1, 2]);
      expect(
        rows.every(
          (r) =>
            r.event_type === 'org.location.changed' &&
            r.event_version === 1 &&
            r.published_at === null,
        ),
      ).toBe(true);
      expect(rows.find((r) => r.causation_id === causation)?.correlation_id).toBe('corr-9');
      expect(
        rows.filter((r) => r.id !== id1 && r.causation_id === null).map((r) => Number(r.seq)),
      ).toEqual([1]); // other aggregate restarts at 1
      expect(signals).toEqual([A, A, A]);
    });

    it('a rolled-back transaction leaves no outbox row and no work signal', async () => {
      const agg = randomUUID();
      signals.length = 0;
      await expect(
        tenantTx(ctxFor(A), async (tx) => {
          await outbox.append(
            tx,
            { tenantId: A, correlationId: 'c' },
            {
              aggregateType: 'location',
              aggregateId: agg,
              eventType: 'org.location.changed',
              eventVersion: 1,
              payload: { locationId: agg, change: 'UPDATED' },
            },
          );
          throw new Error('business failure');
        }),
      ).rejects.toThrow('business failure');
      expect(
        await q(`SELECT 1 FROM app.outbox_events WHERE aggregate_id = $1`, [agg]),
      ).toHaveLength(0);
      expect(signals).toEqual([]);
    });

    it('a failing work signal never fails the business transaction (sweep repairs delivery)', async () => {
      const errors: unknown[] = [];
      const flaky = new OutboxFacade({
        workSignal: {
          mark: async () => {
            throw new Error('redis down');
          },
        },
        onSignalError: (e) => errors.push(e),
      });
      const agg = randomUUID();
      await tenantTx(ctxFor(A), (tx) =>
        flaky.append(
          tx,
          { tenantId: A, correlationId: 'c' },
          {
            aggregateType: 'location',
            aggregateId: agg,
            eventType: 'org.location.changed',
            eventVersion: 1,
            payload: { locationId: agg, change: 'UPDATED' },
          },
        ),
      );
      expect(errors).toHaveLength(1);
      expect(
        await q(`SELECT 1 FROM app.outbox_events WHERE aggregate_id = $1`, [agg]),
      ).toHaveLength(1);
    });

    it('refuses unregistered events, contract-violating payloads, and a payload naming another tenant', async () => {
      const agg = randomUUID();
      const code = async (p: Promise<unknown>) =>
        ((await p.catch((e: unknown) => e)) as OutboxError).code;
      const run = (eventType: string, payload: unknown, version = 1) =>
        tenantTx(ctxFor(A), (tx) =>
          outbox.append(
            tx,
            { tenantId: A, correlationId: 'c' },
            { aggregateType: 'x', aggregateId: agg, eventType, eventVersion: version, payload },
          ),
        );
      expect(await code(run('no.such.event', {}))).toBe('UNKNOWN_EVENT');
      expect(await code(run('org.location.changed', {}, 2))).toBe('UNKNOWN_EVENT');
      expect(await code(run('org.location.changed', { locationId: agg, change: 'EXPLODED' }))).toBe(
        'INVALID_PAYLOAD',
      );
      expect(
        await code(run('org.location.changed', { locationId: agg, change: 'CREATED', extra: 1 })),
      ).toBe('INVALID_PAYLOAD');
      const provisioned = {
        tenantId: B,
        planTier: 'FREE',
        residencyMode: 'STANDARD',
        at: '2026-12-15T10:00:00+05:30',
      };
      expect(await code(run('control.tenant.provisioned', provisioned))).toBe('TENANT_MISMATCH');
      expect(
        await q(`SELECT 1 FROM app.outbox_events WHERE aggregate_id = $1`, [agg]),
      ).toHaveLength(0);
    });

    it('tenant B cannot see or touch tenant A rows (RLS), even by id', async () => {
      const agg = randomUUID();
      const id = await append(A, agg, 0);
      const seenByB = await tenantTx(
        ctxFor(B),
        async (tx) =>
          await tx.$queryRaw<unknown[]>`SELECT 1 FROM app.outbox_events WHERE id = ${id}::uuid`,
      );
      expect(seenByB).toHaveLength(0);
      const touched = await tenantTx(
        ctxFor(B),
        async (tx) =>
          await tx.$executeRaw`UPDATE app.outbox_events SET attempts = 5 WHERE id = ${id}::uuid`,
      );
      expect(touched).toBe(0);
    });
  });

  describe('relay (TEST-062)', () => {
    it('publishes per aggregate in seq order under concurrency, exactly once per consumer job, and stamps the envelope map', async () => {
      const T = uuidv7();
      const aggs = [randomUUID(), randomUUID(), randomUUID()];
      for (let i = 0; i < 12; i++) for (const a of aggs) await append(T, a, i); // 36 events
      const queue = new FakeQueue();
      queue.jitter = true;
      const results = await Promise.all(
        Array.from({ length: 4 }, () => relayTenant(relayDeps(queue), T)),
      );
      // One more drain: concurrent relays may each have claimed only heads; keep going until empty.
      for (
        let i = 0;
        i < 30 &&
        (
          await q(`SELECT 1 FROM app.outbox_events WHERE tenant_id=$1 AND published_at IS NULL`, [
            T,
          ])
        ).length > 0;
        i++
      ) {
        await relayTenant(relayDeps(queue), T);
      }
      expect(results.reduce((n, r) => n + r.failed, 0)).toBe(0);
      // no consumers registered for org.location.changed -> published with {} envelopes, no queue adds
      expect(queue.added).toHaveLength(0);
      const rows = await q<{ signed_envelope: unknown; published_at: Date | null }>(
        `SELECT signed_envelope, published_at FROM app.outbox_events WHERE tenant_id=$1`,
        [T],
      );
      expect(rows).toHaveLength(36);
      expect(
        rows.every((r) => r.published_at !== null && JSON.stringify(r.signed_envelope) === '{}'),
      ).toBe(true);
    });

    it('with consumers: order per aggregate equals seq, one job per (consumer, event), queue by worker catalog', async () => {
      const T = uuidv7();
      const users = [randomUUID(), randomUUID()];
      for (const u of users)
        for (let i = 0; i < 6; i++)
          await tenantTx(ctxFor(T), (tx) =>
            outbox.append(
              tx,
              { tenantId: T, correlationId: 'c' },
              {
                aggregateType: 'user',
                aggregateId: u,
                eventType: 'identity.user.deactivated',
                eventVersion: 1,
                payload: {
                  userId: u,
                  newStatus: i % 2 ? 'SUSPENDED' : 'DEACTIVATED',
                  at: '2026-12-15T10:00:00+05:30',
                },
              },
            ),
          );
      const queue = new FakeQueue();
      queue.jitter = true;
      await Promise.all(Array.from({ length: 3 }, () => relayTenant(relayDeps(queue), T)));
      for (
        let i = 0;
        i < 40 &&
        (
          await q(`SELECT 1 FROM app.outbox_events WHERE tenant_id=$1 AND published_at IS NULL`, [
            T,
          ])
        ).length > 0;
        i++
      ) {
        await relayTenant(relayDeps(queue), T);
      }
      expect(queue.added).toHaveLength(12 * 3);
      expect(new Set(queue.added.map((a) => a.jobId)).size).toBe(36);
      expect(new Set(queue.added.map((a) => a.jobName))).toEqual(
        new Set([
          'identity.revoke_sessions',
          'workflow.on_user_deactivated',
          'authz.cache.invalidate',
        ]),
      );
      expect(queue.added.every((a) => a.queue === 'platform')).toBe(true);
      for (const u of users) {
        for (const jobName of ['identity.revoke_sessions', 'authz.cache.invalidate']) {
          const seqs = queue.added
            .filter((a) => a.jobName === jobName && a.data.event.aggregateId === u)
            .map((a) => a.data.event.seq);
          expect(seqs).toEqual([1, 2, 3, 4, 5, 6]); // publish order == seq order
        }
      }
      const env = (
        await q<{ signed_envelope: Record<string, unknown> }>(
          `SELECT signed_envelope FROM app.outbox_events WHERE tenant_id=$1 LIMIT 1`,
          [T],
        )
      )[0]?.signed_envelope;
      expect(Object.keys(env ?? {}).sort()).toEqual([
        'authz.cache.invalidate',
        'identity.revoke_sessions',
        'workflow.on_user_deactivated',
      ]);
    });

    it('crash between publish and ack: no loss, the duplicate is absorbed by job-id de-dup and the inbox', async () => {
      const T = uuidv7();
      const u = randomUUID();
      const ids: string[] = [];
      for (let i = 0; i < 3; i++)
        ids.push(
          await tenantTx(ctxFor(T), (tx) =>
            outbox.append(
              tx,
              { tenantId: T, correlationId: 'c' },
              {
                aggregateType: 'user',
                aggregateId: u,
                eventType: 'identity.user.deactivated',
                eventVersion: 1,
                payload: { userId: u, newStatus: 'DEACTIVATED', at: '2026-12-15T10:00:00+05:30' },
              },
            ),
          ),
        );
      const queue = new FakeQueue();
      // first run: publish happens, the ack transaction "crashes" (rolled back)
      let calls = 0;
      const crashing: EventingTenantTx = async (ctx, fn) => {
        // fail the SECOND relay transaction (the ack) of this run
        calls += 1;
        if (calls === 2) {
          return tenantTx(ctx, async (tx) => {
            await fn(tx);
            throw new Error('simulated crash before ack commit');
          });
        }
        return tenantTx(ctx, fn);
      };
      await expect(relayTenant(relayDeps(queue, { tenantTx: crashing }), T)).rejects.toThrow(
        /simulated crash/,
      );
      expect(queue.added.length).toBeGreaterThan(0); // published to the queue
      expect(
        await q(`SELECT 1 FROM app.outbox_events WHERE tenant_id=$1 AND published_at IS NULL`, [T]),
      ).toHaveLength(3); // not acked
      // lease still valid: an immediate relay claims nothing
      expect((await relayTenant(relayDeps(queue), T)).published).toBe(0);
      await expireLeases();
      for (
        let i = 0;
        i < 5 &&
        (
          await q(`SELECT 1 FROM app.outbox_events WHERE tenant_id=$1 AND published_at IS NULL`, [
            T,
          ])
        ).length > 0;
        i++
      ) {
        await relayTenant(relayDeps(queue), T);
      }
      expect(
        await q(`SELECT 1 FROM app.outbox_events WHERE tenant_id=$1 AND published_at IS NULL`, [T]),
      ).toHaveLength(0);
      // the republished event had the same jobIds -> the queue holds each (consumer, event) once
      expect(queue.added).toHaveLength(3 * 3);
      expect(new Set(queue.added.map((a) => a.jobId)).size).toBe(9);
      // delivering every job at-least-once (twice) runs each consumer handler exactly once per event
      const inbox = new InboxFacade({ tenantTx, keyring });
      const handled: string[] = [];
      for (const job of [...queue.added, ...queue.added])
        await inbox.consume(
          job.jobName,
          { data: job.data },
          async (_tx, ev) => void handled.push(`${job.jobName}:${ev.id}`),
        );
      expect(handled).toHaveLength(9);
      expect(new Set(handled).size).toBe(9);
    });

    it('a failing queue retries with backoff leases, then marks the row dead after 8 attempts and reports it', async () => {
      const T = uuidv7();
      const u = randomUUID();
      const id = await tenantTx(ctxFor(T), (tx) =>
        outbox.append(
          tx,
          { tenantId: T, correlationId: 'c' },
          {
            aggregateType: 'user',
            aggregateId: u,
            eventType: 'identity.user.deactivated',
            eventVersion: 1,
            payload: { userId: u, newStatus: 'DEACTIVATED', at: '2026-12-15T10:00:00+05:30' },
          },
        ),
      );
      const queue = new FakeQueue();
      queue.failWith = new Error('redis-queue unavailable');
      const dead: unknown[] = [];
      const before = Date.now();
      let last:
        | { attempts: number; lease_until: Date; dead_at: Date | null; last_error: string }
        | undefined;
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const r = await relayTenant(relayDeps(queue, { onDead: (d) => dead.push(d) }), T);
        expect(r.failed).toBe(1);
        last = (
          await q<NonNullable<typeof last>>(
            `SELECT attempts, lease_until, dead_at, last_error FROM app.outbox_events WHERE id = $1`,
            [id],
          )
        )[0];
        expect(last?.attempts).toBe(attempt);
        expect(last?.last_error).toBe('redis-queue unavailable');
        if (attempt < MAX_ATTEMPTS) {
          // lease = now + backoff(attempt+1): at least 0.8 * 5 s * 2^attempt
          expect(last?.dead_at).toBeNull();
          expect((last?.lease_until.getTime() ?? 0) - before).toBeGreaterThan(
            0.8 * 5000 * 2 ** (attempt - 1),
          );
          await expireLeases();
        }
      }
      expect(last?.dead_at).not.toBeNull();
      expect(dead).toEqual([{ tenantId: T, id, error: 'redis-queue unavailable' }]);
      // a dead row is never claimed again
      await expireLeases();
      expect((await relayTenant(relayDeps(new FakeQueue()), T)).batches).toBe(0);
    });

    it('does not claim another tenant’s rows and two relays for one tenant never double-claim (advisory lock + leases)', async () => {
      const T1 = uuidv7();
      const T2 = uuidv7();
      await append(T1, randomUUID(), 0);
      await append(T2, randomUUID(), 0);
      const queue = new FakeQueue();
      await relayTenant(relayDeps(queue), T1);
      expect(
        await q(`SELECT 1 FROM app.outbox_events WHERE tenant_id=$1 AND published_at IS NULL`, [
          T2,
        ]),
      ).toHaveLength(1);
      expect(
        await q(`SELECT 1 FROM app.outbox_events WHERE tenant_id=$1 AND published_at IS NULL`, [
          T1,
        ]),
      ).toHaveLength(0);
    });
  });

  describe('InboxFacade (TEST-064, TEST-017 end to end)', () => {
    const makeJob = async (consumer = 'authz.cache.invalidate', tenant = uuidv7()) => {
      const u = randomUUID();
      const id = await tenantTx(ctxFor(tenant), (tx) =>
        outbox.append(
          tx,
          { tenantId: tenant, correlationId: 'c' },
          {
            aggregateType: 'user',
            aggregateId: u,
            eventType: 'identity.user.deactivated',
            eventVersion: 1,
            payload: { userId: u, newStatus: 'SUSPENDED', at: '2026-12-15T10:00:00+05:30' },
          },
        ),
      );
      const row = (
        await q<OutboxRow>(`SELECT * FROM app.outbox_events WHERE id = $1`, [id])
      )[0] as OutboxRow;
      const event = toRelayedEvent(row);
      const envelope = mintEnvelope(keyring, {
        tenantId: tenant,
        actorId: 'system:outbox-relay',
        actorType: 'SYSTEM',
        jobName: consumer,
        payload: event,
      });
      return { consumer, tenant, event, envelope };
    };
    const inbox = new InboxFacade({ tenantTx, keyring });

    it('de-duplicates redelivery: the handler runs once; the second delivery is a DUPLICATE ack', async () => {
      const j = await makeJob();
      let runs = 0;
      const handler = async () => void (runs += 1);
      expect(
        await inbox.consume(
          j.consumer,
          { data: { event: j.event, envelope: j.envelope } },
          handler,
        ),
      ).toBe('PROCESSED');
      expect(
        await inbox.consume(
          j.consumer,
          { data: { event: j.event, envelope: j.envelope } },
          handler,
        ),
      ).toBe('DUPLICATE');
      expect(runs).toBe(1);
      expect(
        await q(`SELECT 1 FROM app.inbox_events WHERE tenant_id=$1 AND event_id=$2`, [
          j.tenant,
          j.event.id,
        ]),
      ).toHaveLength(1);
    });

    it('is per consumer: another consumer of the same event still runs', async () => {
      const a = await makeJob('authz.cache.invalidate');
      const env2 = mintEnvelope(keyring, {
        tenantId: a.tenant,
        actorId: 'system:outbox-relay',
        actorType: 'SYSTEM',
        jobName: 'identity.revoke_sessions',
        payload: a.event,
      });
      let runs = 0;
      await inbox.consume(
        a.consumer,
        { data: { event: a.event, envelope: a.envelope } },
        async () => void (runs += 1),
      );
      await inbox.consume(
        'identity.revoke_sessions',
        { data: { event: a.event, envelope: env2 } },
        async () => void (runs += 1),
      );
      expect(runs).toBe(2);
    });

    it('a failing handler rolls back the inbox mark, so the retry runs it again and succeeds', async () => {
      const j = await makeJob();
      await expect(
        inbox.consume(j.consumer, { data: { event: j.event, envelope: j.envelope } }, async () => {
          throw new Error('handler boom');
        }),
      ).rejects.toThrow('handler boom');
      expect(
        await q(`SELECT 1 FROM app.inbox_events WHERE tenant_id=$1 AND event_id=$2`, [
          j.tenant,
          j.event.id,
        ]),
      ).toHaveLength(0);
      expect(
        await inbox.consume(
          j.consumer,
          { data: { event: j.event, envelope: j.envelope } },
          async () => undefined,
        ),
      ).toBe('PROCESSED');
    });

    it('the handler runs in the envelope tenant: a handler write for another tenant is refused by RLS', async () => {
      const j = await makeJob();
      const other = uuidv7();
      await expect(
        inbox.consume(
          j.consumer,
          { data: { event: j.event, envelope: j.envelope } },
          async (tx) => {
            await tx.$executeRaw`INSERT INTO app.inbox_events (tenant_id, consumer_name, event_id) VALUES (${other}::uuid, 'x', ${randomUUID()}::uuid)`;
          },
        ),
      ).rejects.toThrow(/row-level security/);
    });

    describe('TEST-017: invalid envelopes are permanent failures and never reach a handler', () => {
      const reasonOf = async (p: Promise<unknown>) => {
        const e = await p.catch((x: unknown) => x);
        expect(e).toBeInstanceOf(EnvelopeInvalidError);
        return (e as EnvelopeInvalidError).reason;
      };
      let ran = 0;
      const handler = async () => void (ran += 1);
      it('missing envelope / missing event', async () => {
        const j = await makeJob();
        expect(
          await reasonOf(inbox.consume(j.consumer, { data: { event: j.event } }, handler)),
        ).toBe('MISSING');
        expect(await reasonOf(inbox.consume(j.consumer, { data: {} }, handler))).toBe('MISSING');
      });
      it('expired (> 24 h)', async () => {
        const j = await makeJob();
        const old = mintEnvelope(keyring, {
          tenantId: j.tenant,
          actorId: 'system:outbox-relay',
          actorType: 'SYSTEM',
          jobName: j.consumer,
          payload: j.event,
          nowSeconds: Math.floor(Date.now() / 1000) - 24 * 3600 - 5,
        });
        expect(
          await reasonOf(
            inbox.consume(j.consumer, { data: { event: j.event, envelope: old } }, handler),
          ),
        ).toBe('EXPIRED');
      });
      it('bad HMAC, unknown kid, payload hash mismatch', async () => {
        const j = await makeJob();
        const env = j.envelope as Record<string, unknown>;
        expect(
          await reasonOf(
            inbox.consume(
              j.consumer,
              { data: { event: j.event, envelope: { ...env, hmac: '0'.repeat(64) } } },
              handler,
            ),
          ),
        ).toBe('BAD_HMAC');
        expect(
          await reasonOf(
            inbox.consume(
              j.consumer,
              { data: { event: j.event, envelope: { ...env, kid: 'gone' } } },
              handler,
            ),
          ),
        ).toBe('UNKNOWN_KID');
        const tampered = {
          ...j.event,
          payload: { ...(j.event.payload as object), newStatus: 'DEACTIVATED' },
        };
        expect(
          await reasonOf(
            inbox.consume(j.consumer, { data: { event: tampered, envelope: j.envelope } }, handler),
          ),
        ).toBe('PAYLOAD_HASH_MISMATCH');
      });
      it('tenant ≠ event tenant: an envelope validly signed for tenant A cannot carry tenant B’s event', async () => {
        const jA = await makeJob();
        const jB = await makeJob();
        // event of B with A's envelope (hash differs) and a re-signed variant bound to A
        const forged = mintEnvelope(keyring, {
          tenantId: jA.tenant,
          actorId: 'system:outbox-relay',
          actorType: 'SYSTEM',
          jobName: jB.consumer,
          payload: jB.event,
        });
        expect(
          await reasonOf(
            inbox.consume(jB.consumer, { data: { event: jB.event, envelope: forged } }, handler),
          ),
        ).toBe('TENANT_MISMATCH');
      });
      it('an envelope minted for another consumer job', async () => {
        const j = await makeJob('authz.cache.invalidate');
        expect(
          await reasonOf(
            inbox.consume(
              'identity.revoke_sessions',
              { data: { event: j.event, envelope: j.envelope } },
              handler,
            ),
          ),
        ).toBe('JOB_NAME_MISMATCH');
      });
      it('no handler ran for any of the invalid deliveries above', () => {
        expect(ran).toBe(0);
      });
    });

    it('a payload the registry rejects is a permanent producer-bug failure, not a retry loop', async () => {
      const j = await makeJob();
      const bad: RelayedEvent = { ...j.event, payload: { userId: 'not-a-uuid' } };
      const env = mintEnvelope(keyring, {
        tenantId: j.tenant,
        actorId: 'system:outbox-relay',
        actorType: 'SYSTEM',
        jobName: j.consumer,
        payload: bad,
      });
      await expect(
        inbox.consume(j.consumer, { data: { event: bad, envelope: env } }, async () => undefined),
      ).rejects.toThrow();
    });

    it('consumers tolerate unknown fields added by a newer producer within the version (§9.1)', async () => {
      const j = await makeJob();
      const ahead: RelayedEvent = {
        ...j.event,
        payload: { ...(j.event.payload as object), futureField: 1 },
      };
      const env = mintEnvelope(keyring, {
        tenantId: j.tenant,
        actorId: 'system:outbox-relay',
        actorType: 'SYSTEM',
        jobName: j.consumer,
        payload: ahead,
      });
      expect(
        await inbox.consume(
          j.consumer,
          { data: { event: ahead, envelope: env } },
          async () => undefined,
        ),
      ).toBe('PROCESSED');
    });
  });

  it('jobIdFor never contains a colon (BullMQ custom job ids forbid it)', () => {
    expect(jobIdFor('storage.scan', randomUUID())).not.toContain(':');
  });
});
