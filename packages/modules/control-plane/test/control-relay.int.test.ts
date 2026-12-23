// Integration test (needs Docker): JOB-003 control relay (eventing.relay.control) over control.outbox_events
// written by the S02 LifecycleService, with the real redis-control kill-switch republish and a recording
// queue. Proves: signed per-consumer envelopes, kill-switch republish from the outbox row (the recovery
// path when the post-commit publish was lost), monotonic status in Redis under replay, per-aggregate
// order, retry/backoff/dead, lease exclusivity and tenant-less rows failing closed.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import {
  MAX_ATTEMPTS,
  relayControl,
  type ControlRelayDeps,
  type QueuePublisher,
} from '@ems/eventing';
import { StaticEnvelopeKeyring, uuidv7, verifyEnvelope } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Redis } from 'ioredis';
import pg from 'pg';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { LifecycleService, statusRepublishHook } from '../application/lifecycle-service.js';
import { pgControlTx } from '../infrastructure/pg-control-tx.js';
import { RedisControlStatusStore, statusKey } from '../infrastructure/redis-control-status.js';
import type { TenantStatusPublisher } from '../ports/index.js';

const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const REDIS_IMAGE =
  'redis:7.4.7-alpine@sha256:02f2cc4882f8bf87c79a220ac958f58c700bdec0dfb9b9ea61b62fb0e8f1bfcf';

interface Added {
  queue: string;
  name: string;
  data: { event: { tenantId: string; payload: unknown; seq: number }; envelope: unknown };
  jobId: string;
}

describe('JOB-003 control relay (control_rw + redis-control)', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisC: StartedTestContainer;
  let controlRw: pg.Pool;
  let admin: pg.Pool;
  let redis: Redis;
  let store: RedisControlStatusStore;
  let svc: LifecycleService;
  let op: string;
  const keyring = new StaticEnvelopeKeyring('k1', { k1: randomBytes(32) });
  let lostPublish = true;
  // The lifecycle service's post-commit publisher "loses" the message, as in a redis-control outage.
  const flaky: TenantStatusPublisher = {
    publish: (id, s) => (lostPublish ? Promise.reject(new Error('lost')) : store.publish(id, s)),
  };

  const added: Added[] = [];
  const queue: QueuePublisher = {
    add: (q, name, data, opts) => {
      added.push({ queue: q, name, data: data as Added['data'], jobId: opts.jobId });
      return Promise.resolve();
    },
  };
  const deps = (o: Partial<ControlRelayDeps> = {}): ControlRelayDeps => ({
    tx: pgControlTx(controlRw),
    queue,
    keyring,
    workerId: `w-${randomBytes(3).toString('hex')}`,
    beforePublish: statusRepublishHook(store),
    ...o,
  });

  async function tenant(status = 'TRIAL'): Promise<string> {
    const id = uuidv7();
    await controlRw.query(
      `INSERT INTO control.tenants (id, slug, legal_name, status) VALUES ($1, $2, 'Fixture Pvt Ltd', $3)`,
      [id, `t-${id.slice(-12)}`, status],
    );
    return id;
  }
  const move = (id: string, target: string, v: number, emergency = false) =>
    svc.requestTransition({
      tenantId: id,
      target: target as never,
      reason: 'relay test',
      expectedStatusVersion: v,
      emergency,
      actor: { type: 'PLATFORM_OPERATOR', id: op },
      correlationId: 'corr',
    });
  const outbox = async (id: string) =>
    (
      await admin.query<{
        seq: number;
        published_at: Date | null;
        attempts: number;
        dead_at: Date | null;
        last_error: string | null;
        signed_envelope: Record<string, unknown> | null;
        lease_until: Date | null;
      }>(
        `SELECT seq::int AS seq, published_at, attempts, dead_at, last_error, signed_envelope, lease_until
           FROM control.outbox_events WHERE tenant_id = $1 ORDER BY seq`,
        [id],
      )
    ).rows;
  const forTenant = (id: string) => added.filter((a) => a.data.event.tenantId === id);

  beforeAll(async () => {
    [postgres, redisC] = await Promise.all([
      new PostgreSqlContainer('postgres:16.16-alpine').withStartupTimeout(120_000).start(),
      new GenericContainer(REDIS_IMAGE).withExposedPorts(6379).start(),
    ]);
    const passwords = Object.fromEntries(ROLES.map((r) => [r, randomBytes(18).toString('hex')]));
    const su = new pg.Client({ connectionString: postgres.getConnectionUri() });
    await su.connect();
    try {
      await su.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
      for (const role of ROLES) await su.query(`ALTER ROLE ${role} PASSWORD '${passwords[role]}'`);
    } finally {
      await su.end();
    }
    const url = (role: string) =>
      `postgresql://${role}:${passwords[role]}@${postgres.getHost()}:${postgres.getPort()}/${postgres.getDatabase()}`;
    await migrateUp(url('migrator'));
    controlRw = new pg.Pool({ connectionString: url('control_rw'), max: 8 });
    admin = new pg.Pool({ connectionString: postgres.getConnectionUri(), max: 2 });
    redis = new Redis({ host: redisC.getHost(), port: redisC.getMappedPort(6379) });
    store = new RedisControlStatusStore(redis);
    svc = new LifecycleService({ tx: pgControlTx(controlRw), publisher: flaky });
    op = uuidv7();
    await controlRw.query(
      `INSERT INTO control.platform_operators (id, idp_subject, display_name, roles) VALUES ($1, $2, 'Op', '{SUPER_ADMIN}')`,
      [op, `sub-${op}`],
    );
  }, 180_000);

  afterAll(async () => {
    redis?.disconnect();
    await controlRw?.end();
    await admin?.end();
    await Promise.all([postgres?.stop(), redisC?.stop()]);
  });

  it('publishes EVT-001: signed envelope per consumer, job id dedupe key, row acked; recovers the lost kill-switch publish', async () => {
    const t = await tenant();
    await move(t, 'ACTIVE', 1); // post-commit publish is lost (flaky)
    expect(await redis.get(statusKey(t))).toBeNull();

    const r = await relayControl(deps());
    expect(r).toMatchObject({ published: expect.any(Number) as number, failed: 0, dead: 0 });
    expect(await redis.get(statusKey(t))).toBe('ACTIVE:2'); // republished from the outbox row

    const jobs = forTenant(t);
    expect(jobs).toHaveLength(1);
    const [job] = jobs;
    expect(job).toMatchObject({ queue: 'platform', name: 'identity.revoke_sessions' });
    const [row] = await outbox(t);
    expect(job!.jobId).toBe(
      `identity.revoke_sessions__${(await admin.query<{ id: string }>(`SELECT id FROM control.outbox_events WHERE tenant_id = $1`, [t])).rows[0]!.id}`,
    );
    expect(job!.data.event).toMatchObject({
      tenantId: t, eventType: 'control.tenant.status_changed', seq: 1, causationId: null,
      payload: { fromStatus: 'TRIAL', toStatus: 'ACTIVE', statusVersion: 2 },
    }); // prettier-ignore
    expect(() =>
      verifyEnvelope(keyring, {
        envelope: job!.data.envelope,
        payload: job!.data.event,
        tenantId: t,
        jobName: 'identity.revoke_sessions',
      }),
    ).not.toThrow();
    // an envelope minted for another tenant does not verify
    expect(() =>
      verifyEnvelope(keyring, {
        envelope: job!.data.envelope,
        payload: job!.data.event,
        tenantId: uuidv7(),
      }),
    ).toThrow();
    expect(row!.published_at).not.toBeNull();
    expect(Object.keys(row!.signed_envelope!)).toEqual(['identity.revoke_sessions']);
    expect(row!.lease_until).toBeNull();
  });

  it('a second run publishes nothing more (acked rows are never re-sent)', async () => {
    const before = added.length;
    expect(await relayControl(deps())).toMatchObject({ published: 0, batches: 0 });
    expect(added).toHaveLength(before);
  });

  it('per-aggregate order: rows publish in seq order, one head at a time per batch', async () => {
    const t = await tenant();
    await move(t, 'ACTIVE', 1);
    await move(t, 'OFFBOARDING', 2);
    await move(t, 'SECURITY_LOCK', 3, true);
    await relayControl(deps());
    expect(forTenant(t).map((a) => a.data.event.seq)).toEqual([1, 2, 3]);
    expect(await redis.get(statusKey(t))).toBe('SECURITY_LOCK:4');
  });

  it('a blocked head blocks its aggregate (no overtaking) but not other tenants', async () => {
    const a = await tenant();
    const b = await tenant();
    await move(a, 'ACTIVE', 1);
    await move(a, 'OFFBOARDING', 2);
    await move(b, 'ACTIVE', 1);
    let failA = true;
    const hook = statusRepublishHook(store);
    const r = await relayControl(
      deps({
        beforePublish: (e) =>
          e.tenantId === a && failA ? Promise.reject(new Error('boom')) : hook(e),
      }),
    );
    failA = false;
    expect(forTenant(a)).toHaveLength(0); // seq 2 must not overtake the failed seq 1
    expect(forTenant(b)).toHaveLength(1);
    expect(r.failed).toBe(1);
    const rows = await outbox(a);
    expect(rows[0]).toMatchObject({ attempts: 1, published_at: null });
    expect(rows[0]!.last_error).toBe('boom');
    expect(rows[1]).toMatchObject({ attempts: 0 });
    // backoff: the failed row is leased into the future, so an immediate rerun skips it
    expect(rows[0]!.lease_until!.getTime()).toBeGreaterThan(Date.now());
    await relayControl(deps());
    expect(forTenant(a)).toHaveLength(0);
    // once the lease passed, order resumes 1 → 2
    await admin.query(
      `UPDATE control.outbox_events SET lease_until = now() - interval '1 second' WHERE tenant_id = $1`,
      [a],
    );
    await relayControl(deps());
    expect(forTenant(a).map((x) => x.data.event.seq)).toEqual([1, 2]);
  });

  it(`a row that keeps failing is dead after ${String(MAX_ATTEMPTS)} attempts and reported once`, async () => {
    const t = await tenant();
    await move(t, 'ACTIVE', 1);
    const dead: { id: string; error: string }[] = [];
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await admin.query(
        `UPDATE control.outbox_events SET lease_until = NULL WHERE tenant_id = $1`,
        [t],
      );
      await relayControl(
        deps({
          beforePublish: () => Promise.reject(new Error('redis-control down')),
          onDead: (d) => dead.push(d),
        }),
      );
    }
    const [row] = await outbox(t);
    expect(row).toMatchObject({ attempts: MAX_ATTEMPTS, published_at: null });
    expect(row!.dead_at).not.toBeNull();
    expect(dead).toHaveLength(1);
    await admin.query(`UPDATE control.outbox_events SET lease_until = NULL WHERE tenant_id = $1`, [
      t,
    ]);
    expect(await relayControl(deps())).toMatchObject({ published: 0, batches: 0 }); // dead rows are never claimed
    expect(forTenant(t)).toHaveLength(0);
  });

  it('replaying an OLD row never lowers the kill-switch status in Redis (monotonic), but re-sets equal versions', async () => {
    const t = await tenant();
    await move(t, 'ACTIVE', 1); // v2
    await move(t, 'OFFBOARDING', 2); // v3
    await store.publish(t, { status: 'OFFBOARDING', statusVersion: 3n });
    // re-open the v2 row as if the relay had crashed before the ack
    await admin.query(
      `UPDATE control.outbox_events SET published_at = NULL, signed_envelope = NULL WHERE tenant_id = $1 AND seq = 1`,
      [t],
    );
    await admin.query(
      `UPDATE control.outbox_events SET published_at = NULL, signed_envelope = NULL WHERE tenant_id = $1 AND seq = 2`,
      [t],
    );
    await relayControl(deps());
    expect(await redis.get(statusKey(t))).toBe('OFFBOARDING:3');
    // a duplicate message is delivered again for the same version (at-least-once)
    const msgs: string[] = [];
    const sub = new Redis({ host: redisC.getHost(), port: redisC.getMappedPort(6379) });
    await sub.subscribe('ctl:tenant-status');
    sub.on('message', (_c, m) => msgs.push(m));
    await store.publish(t, { status: 'OFFBOARDING', statusVersion: 3n });
    await store.publish(t, { status: 'ACTIVE', statusVersion: 2n }); // older: dropped
    await new Promise((r) => setTimeout(r, 150));
    sub.disconnect();
    expect(msgs).toEqual([`${t}:OFFBOARDING:3`]);
  });

  it('digit-string version compare is exact beyond 2^53 and across digit counts', async () => {
    const t = uuidv7();
    await store.publish(t, { status: 'ACTIVE', statusVersion: 9n });
    await store.publish(t, { status: 'PAST_DUE', statusVersion: 10n });
    expect(await redis.get(statusKey(t))).toBe('PAST_DUE:10');
    await store.publish(t, { status: 'ACTIVE', statusVersion: 9n });
    expect(await redis.get(statusKey(t))).toBe('PAST_DUE:10');
    await store.publish(t, { status: 'ACTIVE', statusVersion: 9007199254740993n });
    await store.publish(t, { status: 'RESTRICTED', statusVersion: 9007199254740992n });
    expect(await redis.get(statusKey(t))).toBe('ACTIVE:9007199254740993');
  });

  it('concurrent relays never enqueue the same row twice (advisory lock + leases)', async () => {
    const t = await tenant();
    await move(t, 'ACTIVE', 1);
    await move(t, 'OFFBOARDING', 2);
    await Promise.all(Array.from({ length: 6 }, () => relayControl(deps())));
    expect(forTenant(t).map((a) => a.data.event.seq)).toEqual([1, 2]);
    expect((await outbox(t)).every((r) => r.published_at !== null)).toBe(true);
  });

  it('a row without tenant_id or with an unknown event fails closed (retried, never dropped or enqueued)', async () => {
    const before = added.length;
    const noTenant = uuidv7();
    const unknown = uuidv7();
    await controlRw.query(
      `INSERT INTO control.outbox_events (id, tenant_id, aggregate_type, aggregate_id, seq, event_type, event_version, payload)
       VALUES ($1, NULL, 'platform', 'p1', 1, 'control.tenant.status_changed', 1, '{}'),
              ($2, $3, 'weird', 'w1', 1, 'control.nothing.happened', 1, '{}')`,
      [noTenant, unknown, await tenant()],
    );
    await relayControl(deps());
    const { rows } = await admin.query<{
      id: string;
      attempts: number;
      last_error: string;
      published_at: Date | null;
    }>(
      `SELECT id, attempts, last_error, published_at FROM control.outbox_events WHERE id = ANY($1)`,
      [[noTenant, unknown]],
    );
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.attempts).toBe(1);
      expect(r.published_at).toBeNull();
    }
    expect(rows.find((r) => r.id === noTenant)!.last_error).toMatch(/tenant_id/);
    expect(rows.find((r) => r.id === unknown)!.last_error).toMatch(/not in catalog/);
    expect(added).toHaveLength(before);
  });

  it('with a working post-commit publish the relay replay is a harmless duplicate', async () => {
    lostPublish = false;
    const t = await tenant();
    await move(t, 'ACTIVE', 1);
    expect(await redis.get(statusKey(t))).toBe('ACTIVE:2');
    await relayControl(deps());
    expect(await redis.get(statusKey(t))).toBe('ACTIVE:2');
    expect(forTenant(t)).toHaveLength(1);
  });
});
