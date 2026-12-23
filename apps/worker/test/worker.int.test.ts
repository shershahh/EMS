// Integration test (needs Docker): the production worker composition (`startWorker`) against real
// PostgreSQL 16 (roles + all migrations) and Redis 7.4 — Prisma Mode A TenantTx (@ems/tenancy), BullMQ,
// schedulers, handlers and the platform loops. Everything below goes through the same code main.ts runs.
//   tenant relay  outbox row + dirty signal → JOB-002 → JOB-001 → published (EVT with no consumers)
//   control relay S02 transition → JOB-003 → kill-switch + consumer job; no handler ⇒ loud DLQ (JOB-005 alert)
//   audit chain   staged rows → JOB-006 → JOB-007 → valid hash chain
//   TEST-017      a job without a valid envelope fails permanently on the first attempt
//   JOB-004       cleanup deletes only expired rows of the signed tenant
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { AuditFacade, verifyChain, type ChainLink, type TenantAuditRow } from '@ems/audit';
import {
  LifecycleService,
  RedisControlStatusStore,
  pgControlTx,
  statusKey,
} from '@ems/control-plane';
import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import {
  BullMqDlqInspector,
  BullMqPublisher,
  OutboxFacade,
  RedisWorkSignal,
  type EventingTenantTx,
  type EventingTx,
} from '@ems/eventing';
import { uuidv7, type TenantContext } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Redis } from 'ioredis';
import pg from 'pg';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startWorker, type RunningWorker } from '../src/compose.js';
import { loadConfig } from '../src/config.js';
import { cleanupTenant } from '../src/jobs/cleanup-jobs.js';
import { connectionFromUrl } from '../src/redis-connection.js';

const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const REDIS_IMAGE =
  'redis:7.4.7-alpine@sha256:02f2cc4882f8bf87c79a220ac958f58c700bdec0dfb9b9ea61b62fb0e8f1bfcf';
const KEYRING = JSON.stringify({
  active: 'k1',
  keys: { k1: randomBytes(32).toString('base64') },
});

async function until<T>(fn: () => Promise<T | undefined | false>, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('worker composition (JOB-001..007, control relay, DLQ monitor)', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisC: StartedTestContainer;
  let appRw: pg.Pool;
  let controlRw: pg.Pool;
  let admin: pg.Pool;
  let redis: Redis;
  let worker: RunningWorker;
  let publisher: BullMqPublisher;
  let inspector: BullMqDlqInspector;
  let op: string;
  let redisBase: string;
  const logs: { level: string; msg: string; o: Record<string, unknown> }[] = [];

  const toSql = (q: TemplateStringsArray) =>
    q.reduce((acc, part, i) => (i === 0 ? part : `${acc}$${i}${part}`), '');
  const tenantTx: EventingTenantTx = async (ctx: TenantContext, fn) => {
    const c = await appRw.connect();
    const hooks: (() => void | Promise<void>)[] = [];
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_tenant', $1, true)", [ctx.tenantId]);
      const tx = {
        $queryRaw: async <T>(q: TemplateStringsArray, ...v: unknown[]) =>
          (await c.query(toSql(q), v)).rows as T,
        $executeRaw: async (q: TemplateStringsArray, ...v: unknown[]) =>
          (await c.query(toSql(q), v)).rowCount ?? 0,
        afterCommit: (h: () => void | Promise<void>) => void hooks.push(h),
      } satisfies EventingTx;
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
  const ctxFor = (tenantId: string): TenantContext =>
    ({
      tenantId,
      actor: { type: 'USER', id: '0193e0a0-0000-7000-8000-0000000000a2' },
      source: 'JWT',
      correlationId: 'corr-1',
      requestId: 'req-1',
    }) as unknown as TenantContext;

  async function newTenant(status = 'ACTIVE'): Promise<string> {
    const id = uuidv7();
    await controlRw.query(
      `INSERT INTO control.tenants (id, slug, legal_name, status, verified_entity_type, verified_entity_ref)
       VALUES ($1, $2, 'Fixture Pvt Ltd', $3, 'DOMAIN', $4)`,
      [id, `t-${id.slice(-12)}`, status, `${id}.example.test`],
    );
    return id;
  }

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
    appRw = new pg.Pool({ connectionString: url('app_rw'), max: 6 });
    controlRw = new pg.Pool({ connectionString: url('control_rw'), max: 4 });
    admin = new pg.Pool({ connectionString: postgres.getConnectionUri(), max: 2 });
    redisBase = `redis://${redisC.getHost()}:${String(redisC.getMappedPort(6379))}`;
    redis = new Redis(`${redisBase}/0`);
    op = uuidv7();
    await controlRw.query(
      `INSERT INTO control.platform_operators (id, idp_subject, display_name, roles) VALUES ($1, $2, 'Op', '{SUPER_ADMIN}')`,
      [op, `sub-${op}`],
    );
    const config = loadConfig({
      DATABASE_URL: url('app_rw'),
      PLATFORM_RO_DATABASE_URL: url('platform_ro'),
      CONTROL_RW_DATABASE_URL: url('control_rw'),
      REDIS_QUEUE_URL: `${redisBase}/0`,
      REDIS_CONTROL_URL: `${redisBase}/1`,
      JOB_ENVELOPE_KEYRING_JSON: KEYRING,
      WORKER_ID: 'worker-int',
    });
    const logger = (level: string) => (o: Record<string, unknown>, msg: string) =>
      void logs.push({ level, msg, o });
    worker = await startWorker(config, {
      // Stub hashers: the KMS-backed AuditFacade is proven in export.int.test.ts / the crypto suites.
      auditFacade: new AuditFacade({
        stateHasher: { hash: () => Promise.resolve(randomBytes(32)) },
        ipCipher: { encrypt: () => Promise.resolve(randomBytes(16)) },
        tenantTx: tenantTx as never,
      }),
      logger: { info: logger('info'), warn: logger('warn'), error: logger('error') },
      intervals: { relayScheduler: 200, auditScheduler: 300, controlRelay: 200, dlqMonitor: 500 },
    });
    const conn = connectionFromUrl(`${redisBase}/0`);
    publisher = new BullMqPublisher(conn);
    inspector = new BullMqDlqInspector(conn, ['platform']);
  }, 240_000);

  afterAll(async () => {
    await worker?.stop();
    await publisher?.close();
    await inspector?.close();
    redis?.disconnect();
    await Promise.all([appRw?.end(), controlRw?.end(), admin?.end()]);
    await Promise.all([postgres?.stop(), redisC?.stop()]);
  });

  it('tenant relay: an outbox row with a dirty signal is published by JOB-002 → JOB-001', async () => {
    const t = await newTenant();
    const outbox = new OutboxFacade({ workSignal: new RedisWorkSignal(redis) });
    await tenantTx(ctxFor(t), (tx) =>
      outbox.append(
        tx,
        { tenantId: t, correlationId: 'corr-1' },
        {
          aggregateType: 'entitlements',
          aggregateId: t,
          eventType: 'config.entitlements.changed',
          eventVersion: 1,
          payload: { tenantId: t, modules: [], quotas: [], version: 1 },
        },
      ),
    );
    const row = await until(async () => {
      const { rows } = await admin.query<{ published_at: Date | null; signed_envelope: unknown }>(
        `SELECT published_at, signed_envelope FROM app.outbox_events WHERE tenant_id = $1`,
        [t],
      );
      return rows[0]?.published_at ? rows[0] : false;
    });
    // EVT-003 has one consumer since S06 (config.entitlements.rebuild); its signed envelope is stored per consumer
    expect(Object.keys(row.signed_envelope as Record<string, unknown>)).toEqual([
      'config.entitlements.rebuild',
    ]);
  });

  it('control relay: a transition publishes the kill-switch and its consumer job (JOB-020 no-op for non-lock) and chains the tenant audit row', async () => {
    const t = await newTenant('TRIAL');
    const redisControl = new Redis(`${redisBase}/1`);
    const lifecycle = new LifecycleService({
      tx: pgControlTx(controlRw),
      publisher: new RedisControlStatusStore(redisControl),
    });
    const before = (await inspector.depths())['platform.dlq'] ?? 0;
    await lifecycle.requestTransition({
      tenantId: t,
      target: 'ACTIVE',
      reason: 'worker integration',
      expectedStatusVersion: 1,
      actor: { type: 'PLATFORM_OPERATOR', id: op },
      correlationId: 'corr',
    });
    expect(await redisControl.get(statusKey(t))).toBe('ACTIVE:2');
    await until(async () => {
      const { rows } = await admin.query<{ published_at: Date | null }>(
        `SELECT published_at FROM control.outbox_events WHERE tenant_id = $1`,
        [t],
      );
      return rows[0]?.published_at ? true : false;
    });
    // identity.revoke_sessions is registered since S07 (JOB-020); a TRIAL -> ACTIVE transition is not a
    // SECURITY_LOCK, so the handler completes without calling the IdP and nothing dead-letters.
    // (GAP: the "unregistered consumer is loud" path in compose.ts now has no integration coverage; TEST-017
    // covers the envelope-failure DLQ path only.)
    expect((await inspector.depths())['platform.dlq'] ?? 0).toBe(before);
    // Tenant audit row of the transition (written by the control relay hook, chained by JOB-006/007),
    // exactly once, readable only by that tenant, and without the operator's free-text reason.
    const chainedRows = await until(async () => {
      const { rows } = await admin.query<{ action: string; actor_id: string; reason: string }>(
        `SELECT action, actor_id, reason FROM app.audit_events WHERE tenant_id = $1`,
        [t],
      );
      return rows.length ? rows : undefined;
    });
    expect(chainedRows).toEqual([
      {
        action: 'control.tenant.status_change',
        actor_id: 'system:control-plane',
        reason: 'TL-02: TRIAL -> ACTIVE',
      },
    ]);
    expect(JSON.stringify(chainedRows)).not.toContain('worker integration');
    redisControl.disconnect();
  });

  it('audit chain: staged rows are chained by JOB-006 → JOB-007 into a valid contiguous chain', async () => {
    const t = await newTenant();
    const facade = new AuditFacade({
      stateHasher: { hash: () => Promise.resolve(randomBytes(32)) },
      ipCipher: { encrypt: () => Promise.resolve(randomBytes(16)) },
      tenantTx: tenantTx as never,
    });
    for (let i = 0; i < 12; i++)
      await tenantTx(ctxFor(t), (tx) =>
        facade.record(tx as never, ctxFor(t), {
          action: 'org.unit.move',
          resourceType: 'unit',
          resourceId: `unit-${String(i)}`,
          sourceChannel: 'API',
        }),
      );
    const links = await until(async () => {
      const { rows } = await admin.query<Record<string, unknown>>(
        `SELECT tenant_id, seq::int AS seq, actor_type, actor_id, action, resource_type, resource_id,
                encode(before_hash,'hex') AS before_hash, encode(after_hash,'hex') AS after_hash, sensitive_read,
                fields_read, reason, correlation_id, source_channel, encode(client_ip_enc,'hex') AS client_ip_enc,
                encode(user_agent_sha256,'hex') AS user_agent_sha256,
                to_char(at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at,
                encode(prev_hash,'hex') AS prev_hash, encode(hash,'hex') AS hash
           FROM app.audit_events WHERE tenant_id = $1 ORDER BY seq`,
        [t],
      );
      return rows.length === 12 ? rows : false;
    });
    const chain = links.map((r) => {
      const { prev_hash, hash, ...row } = r;
      return { row, prev_hash, hash } as unknown as ChainLink<TenantAuditRow>;
    });
    expect(verifyChain(chain)).toMatchObject({ ok: true, checked: 12 });
    const pending = await admin.query(`SELECT 1 FROM app.audit_pending WHERE tenant_id = $1`, [t]);
    expect(pending.rows).toHaveLength(0);
  });

  it('TEST-017: a job without a valid envelope fails permanently on the first attempt (DLQ, permanent)', async () => {
    const t = await newTenant();
    const before = logs.filter(
      (l) => l.msg === 'job dead-lettered' && l.o['permanent'] === true,
    ).length;
    await publisher.add(
      'platform',
      'eventing.relay.tenant',
      { payload: { tenantId: t } }, // no envelope
      { jobId: `forged__${t}`, attempts: 8 },
    );
    await until(() =>
      Promise.resolve(
        logs.filter(
          (l) =>
            l.msg === 'job dead-lettered' && l.o['permanent'] === true && l.o['attemptsMade'] === 1,
        ).length > before,
      ),
    );
  });

  it('JOB-004 cleanup: deletes only expired outbox/inbox/idempotency rows, only for the given tenant', async () => {
    const a = await newTenant();
    const b = await newTenant();
    const outboxRow = (t: string, agg: string, publishedDaysAgo: number | null) =>
      admin.query(
        `INSERT INTO app.outbox_events (id, tenant_id, aggregate_type, aggregate_id, seq, event_type, event_version, payload, correlation_id, published_at)
         VALUES ($1, $2, 'x', $3, 1, 'config.entitlements.changed', 1, '{}', 'c', ${publishedDaysAgo === null ? 'NULL' : `now() - interval '${String(publishedDaysAgo)} days'`})`,
        [uuidv7(), t, agg],
      );
    await outboxRow(a, uuidv7(), 8);
    await outboxRow(a, uuidv7(), 1);
    await outboxRow(a, uuidv7(), null);
    await outboxRow(b, uuidv7(), 8);
    for (const [t, days] of [
      [a, 31],
      [a, 1],
      [b, 31],
    ] as const)
      await admin.query(
        `INSERT INTO app.inbox_events (tenant_id, consumer_name, event_id, processed_at) VALUES ($1, 'c', $2, now() - interval '${String(days)} days')`,
        [t, uuidv7()],
      );
    for (const [t, key, exp] of [
      [a, 'idem-key-1', '-1 hour'],
      [a, 'idem-key-2', '1 hour'],
      [b, 'idem-key-1', '-1 hour'],
    ] as const)
      await admin.query(
        `INSERT INTO app.idempotency_keys (tenant_id, actor_id, idem_key, method, route, request_sha256, state, locked_until, expires_at)
         VALUES ($1, 'u', $2, 'POST', '/x', decode(repeat('00', 32), 'hex'), 'COMPLETED', now(), now() + interval '${exp}')`,
        [t, key],
      );
    const r = await cleanupTenant(tenantTx, a);
    expect(r).toEqual({ outbox: 1, inbox: 1, idempotency: 1 });
    const cnt = async (table: string, t: string) =>
      Number(
        (
          await admin.query<{ n: string }>(
            `SELECT count(*) n FROM app.${table} WHERE tenant_id = $1`,
            [t],
          )
        ).rows[0]!.n,
      );
    expect([
      await cnt('outbox_events', a),
      await cnt('inbox_events', a),
      await cnt('idempotency_keys', a),
    ]).toEqual([2, 1, 1]);
    expect([
      await cnt('outbox_events', b),
      await cnt('inbox_events', b),
      await cnt('idempotency_keys', b),
    ]).toEqual([1, 1, 1]);
  });
});
