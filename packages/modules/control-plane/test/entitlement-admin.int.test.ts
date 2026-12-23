// Integration test (needs Docker): S06-B2 EntitlementAdminService on control.* (control_rw) with real
// redis-control mirrors (R0 LLD API-061/062, EVT-003, TEST-038 bitmap rebuild / TEST-039 quota publish halves).
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { createEntitlementFacade, type EntitlementAdmin } from '@ems/config';
import { parseProducerPayload } from '@ems/contracts';
import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { ProblemError, uuidv7 } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Redis } from 'ioredis';
import pg from 'pg';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { EntitlementAdminService } from '../application/entitlement-admin-service.js';
import { pgControlTx } from '../infrastructure/pg-control-tx.js';
import {
  RedisEntitlementMirror,
  RedisQuotaMirror,
  quotaKey,
} from '../infrastructure/redis-control-config-mirror.js';

const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const REDIS_IMAGE =
  'redis:7.4.7-alpine@sha256:02f2cc4882f8bf87c79a220ac958f58c700bdec0dfb9b9ea61b62fb0e8f1bfcf';
const entKey = (t: string) => `t:${t}:ent`;

describe('S06-B2 EntitlementAdminService (control_rw + redis-control)', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisC: StartedTestContainer;
  let controlRw: pg.Pool;
  let platformRo: pg.Pool;
  let admin: pg.Pool;
  let redis: Redis;
  let config: EntitlementAdmin;
  let svc: EntitlementAdminService;
  let superOp: string;
  const mirrorErrors: { tenantId: string; error: unknown }[] = [];
  let rebuildFails = false;

  const code = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
    } catch (e) {
      return e instanceof ProblemError ? e.code : `OTHER:${String(e)}`;
    }
    return 'NO_ERROR';
  };
  async function operator(roles: string[], status = 'ACTIVE'): Promise<string> {
    const id = uuidv7();
    await controlRw.query(
      `INSERT INTO control.platform_operators (id, idp_subject, display_name, roles, status)
       VALUES ($1, $2, 'Op', $3, $4)`,
      [id, `sub-${id}`, roles, status],
    );
    return id;
  }
  async function tenant(): Promise<string> {
    const id = uuidv7();
    await controlRw.query(
      `INSERT INTO control.tenants (id, slug, legal_name, status, verified_entity_type, verified_entity_ref)
       VALUES ($1, $2, 'Fixture Pvt Ltd', 'ACTIVE', 'DOMAIN', $3)`,
      [id, `t-${id.slice(-12)}`, `${id}.example.test`],
    );
    return id;
  }
  const rows = async <R extends Record<string, unknown>>(sql: string, p: unknown[]) =>
    (await admin.query<R>(sql, p)).rows;
  const counts = async (t: string) => ({
    ent: (await rows(`SELECT 1 FROM control.tenant_entitlements WHERE tenant_id=$1`, [t])).length,
    quota: (await rows(`SELECT 1 FROM control.tenant_quotas WHERE tenant_id=$1`, [t])).length,
    audit: (
      await rows(`SELECT 1 FROM control.platform_audit_events WHERE target_tenant_id=$1`, [t])
    ).length,
    outbox: (await rows(`SELECT 1 FROM control.outbox_events WHERE tenant_id=$1`, [t])).length,
  });
  const base = (tenantId: string, o: Record<string, unknown> = {}) => ({
    tenantId,
    moduleCode: 'CORE_HR',
    enabled: true,
    source: 'CONSOLE',
    operatorId: superOp,
    correlationId: 'corr-1',
    ...o,
  });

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
    platformRo = new pg.Pool({ connectionString: url('platform_ro'), max: 4 });
    admin = new pg.Pool({ connectionString: postgres.getConnectionUri(), max: 2 });
    redis = new Redis({ host: redisC.getHost(), port: redisC.getMappedPort(6379) });
    config = createEntitlementFacade({ redisControl: redis, platformRoPool: platformRo });
    const realMirror = new RedisEntitlementMirror(config, redis);
    svc = new EntitlementAdminService({
      tx: pgControlTx(controlRw),
      entitlements: {
        refresh: (t) =>
          rebuildFails
            ? new RedisEntitlementMirror(
                { rebuild: () => Promise.reject(new Error('rebuild failed')) },
                redis,
              ).refresh(t)
            : realMirror.refresh(t),
      },
      quotas: new RedisQuotaMirror(redis),
      onMirrorError: (tenantId, error) => void mirrorErrors.push({ tenantId, error }),
    });
    superOp = await operator(['SUPER_ADMIN']);
  }, 180_000);

  afterAll(async () => {
    redis?.disconnect();
    await Promise.all([controlRw?.end(), platformRo?.end(), admin?.end()]);
    await Promise.all([postgres?.stop(), redisC?.stop()]);
  });

  describe('authorization and existence', () => {
    it('non-SUPER_ADMIN, inactive and unknown operators => AUTHZ_FORBIDDEN, nothing written', async () => {
      const t = await tenant();
      const sre = await operator(['PLATFORM_SRE']);
      const disabled = await operator(['SUPER_ADMIN'], 'DISABLED');
      for (const operatorId of [sre, disabled, uuidv7()]) {
        expect(await code(svc.setEntitlement(base(t, { operatorId })))).toBe('AUTHZ_FORBIDDEN');
        expect(
          await code(
            svc.setQuota({
              tenantId: t,
              quotaCode: 'storage_gb',
              limit: '1',
              operatorId,
              correlationId: 'c',
            }),
          ),
        ).toBe('AUTHZ_FORBIDDEN');
      }
      expect(await counts(t)).toEqual({ ent: 0, quota: 0, audit: 0, outbox: 0 });
      expect(await redis.get(entKey(t))).toBeNull();
    });

    it('unknown tenant => NOT_FOUND_RESOURCE (entitlement and quota)', async () => {
      const t = uuidv7();
      expect(await code(svc.setEntitlement(base(t)))).toBe('NOT_FOUND_RESOURCE');
      expect(
        await code(
          svc.setQuota({
            tenantId: t,
            quotaCode: 'storage_gb',
            limit: '1',
            operatorId: superOp,
            correlationId: 'c',
          }),
        ),
      ).toBe('NOT_FOUND_RESOURCE');
    });

    it('unknown module / quota => VALIDATION_FAILED, nothing written', async () => {
      const t = await tenant();
      expect(await code(svc.setEntitlement(base(t, { moduleCode: 'NOPE' })))).toBe(
        'VALIDATION_FAILED',
      );
      expect(
        await code(
          svc.setQuota({
            tenantId: t,
            quotaCode: 'nope',
            limit: '1',
            operatorId: superOp,
            correlationId: 'c',
          }),
        ),
      ).toBe('VALIDATION_FAILED');
      expect(await counts(t)).toEqual({ ent: 0, quota: 0, audit: 0, outbox: 0 });
    });
  });

  describe('entitlement write (API-061)', () => {
    it('upserts with version+1, one audit row, one EVT-003 outbox row, then mirrors the bitmap', async () => {
      const t = await tenant();
      const until = new Date(Date.now() + 86_400_000);
      const first = await svc.setEntitlement(base(t, { validUntil: until, sourceIp: '10.1.2.3' }));
      expect(first).toMatchObject({
        tenantId: t,
        moduleCode: 'CORE_HR',
        enabled: true,
        source: 'CONSOLE',
        version: 1,
        updatedBy: superOp,
      });
      expect(first.validUntil?.getTime()).toBe(until.getTime());

      const second = await svc.setEntitlement(
        base(t, { moduleCode: 'CORE_HR', enabled: false, source: 'PLAN', validUntil: null }),
      );
      expect(second).toMatchObject({
        enabled: false,
        source: 'PLAN',
        version: 2,
        validUntil: null,
      });
      await svc.setEntitlement(base(t, { moduleCode: 'LEAVE' }));

      const audits = await rows<{
        action: string;
        resource_type: string;
        resource_id: string;
        actor_id: string;
        detail: Record<string, unknown>;
        correlation_id: string;
      }>(
        `SELECT action, resource_type, resource_id, actor_id, detail, correlation_id
           FROM control.platform_audit_events WHERE target_tenant_id=$1 ORDER BY seq`,
        [t],
      );
      expect(audits).toHaveLength(3);
      expect(audits[0]).toMatchObject({
        action: 'tenant.entitlement.set',
        resource_type: 'tenant_entitlement',
        resource_id: 'CORE_HR',
        actor_id: superOp,
        correlation_id: 'corr-1',
        detail: { moduleCode: 'CORE_HR', enabled: true, source: 'CONSOLE', version: 1 },
      });

      const ob = await rows<{
        aggregate_type: string;
        aggregate_id: string;
        seq: string;
        event_type: string;
        event_version: number;
        payload: unknown;
      }>(
        `SELECT aggregate_type, aggregate_id, seq::text AS seq, event_type, event_version, payload
           FROM control.outbox_events WHERE tenant_id=$1 ORDER BY seq`,
        [t],
      );
      expect(ob.map((r) => r.seq)).toEqual(['1', '2', '3']);
      const last = ob[2]!;
      expect(last).toMatchObject({
        aggregate_type: 'tenant',
        aggregate_id: t,
        event_type: 'config.entitlements.changed',
        event_version: 1,
      });
      expect(() =>
        parseProducerPayload('config.entitlements.changed', 1, last.payload),
      ).not.toThrow();
      // snapshot of every module row (CORE_HR v2 + LEAVE v1) and no quotas yet
      expect(last.payload).toEqual({
        tenantId: t,
        modules: [
          { code: 'CORE_HR', enabled: false },
          { code: 'LEAVE', enabled: true },
        ],
        quotas: [],
        version: 3,
      });
    });

    it('after commit writes t:{tid}:ent = {256-bit hex bitmap}:{sum of versions}; readers see the module bits', async () => {
      const t = await tenant();
      await svc.setEntitlement(base(t, { moduleCode: 'CORE_HR' }));
      await svc.setEntitlement(base(t, { moduleCode: 'LEAVE' }));
      await svc.setEntitlement(base(t, { moduleCode: 'ATTENDANCE', enabled: false }));
      // bits 0 and 1 set, bit 2 clear; version = 1+1+1
      expect(await redis.get(entKey(t))).toBe(`${'0'.repeat(63)}3:3`);
      expect(await config.isEnabled(t, 'CORE_HR')).toBe(true);
      expect(await config.isEnabled(t, 'ATTENDANCE')).toBe(false);
    });

    it('repeated identical PUT bumps the version (and the mirror version)', async () => {
      const t = await tenant();
      const a = await svc.setEntitlement(base(t));
      const b = await svc.setEntitlement(base(t));
      expect(b.version).toBe(a.version + 1);
      expect(await redis.get(entKey(t))).toBe(`${'0'.repeat(63)}1:2`);
      expect((await counts(t)).outbox).toBe(2);
      expect((await counts(t)).audit).toBe(2);
    });

    it('is tenant-isolated: another tenant is untouched', async () => {
      const a = await tenant();
      const b = await tenant();
      await svc.setEntitlement(base(a));
      expect(await counts(b)).toEqual({ ent: 0, quota: 0, audit: 0, outbox: 0 });
      expect(await redis.get(entKey(b))).toBeNull();
    });

    it('mirror failure: write stays committed, onMirrorError is called, t:{tid}:ent is deleted', async () => {
      const t = await tenant();
      await svc.setEntitlement(base(t));
      expect(await redis.get(entKey(t))).not.toBeNull();
      mirrorErrors.length = 0;
      rebuildFails = true;
      try {
        const out = await svc.setEntitlement(base(t, { moduleCode: 'LEAVE' }));
        expect(out.version).toBe(1);
      } finally {
        rebuildFails = false;
      }
      expect(mirrorErrors).toHaveLength(1);
      expect(mirrorErrors[0]!.tenantId).toBe(t);
      expect((mirrorErrors[0]!.error as Error).message).toBe('rebuild failed');
      expect(await redis.get(entKey(t))).toBeNull();
      expect(await counts(t)).toEqual({ ent: 2, quota: 0, audit: 2, outbox: 2 });
      // readers rebuild from the DB on the miss (fail closed -> recover)
      expect(await config.isEnabled(t, 'LEAVE')).toBe(true);
    });

    it('rolls everything back in one transaction when the outbox insert fails (no row, audit, outbox, mirror)', async () => {
      const t = await tenant();
      const bad = new EntitlementAdminService({
        tx: pgControlTx(controlRw),
        entitlements: { refresh: () => Promise.reject(new Error('must not run')) },
        quotas: new RedisQuotaMirror(redis),
        newId: () => 'not-a-uuid',
        onMirrorError: () => {
          throw new Error('mirror hook must not run after a rollback');
        },
      });
      expect(await code(bad.setEntitlement(base(t)))).toMatch(/^OTHER:/);
      expect(
        await code(
          bad.setQuota({
            tenantId: t,
            quotaCode: 'storage_gb',
            limit: '5',
            operatorId: superOp,
            correlationId: 'c',
          }),
        ),
      ).toMatch(/^OTHER:/);
      expect(await counts(t)).toEqual({ ent: 0, quota: 0, audit: 0, outbox: 0 });
      expect(await redis.get(entKey(t))).toBeNull();
      expect(await redis.get(quotaKey(t, 'storage_gb'))).toBeNull();
    });
  });

  describe('quota write (API-062)', () => {
    it('upserts limit with version+1, audits, emits EVT-003 with the full snapshot, then SETs quota:{tid}:{code}', async () => {
      const t = await tenant();
      const req = (limit: string, quotaCode = 'storage_gb') => ({
        tenantId: t,
        quotaCode,
        limit,
        operatorId: superOp,
        correlationId: 'corr-q',
      });
      await svc.setEntitlement(base(t));
      const q1 = await svc.setQuota(req('10.5'));
      expect(q1).toMatchObject({
        tenantId: t,
        quotaCode: 'storage_gb',
        limit: '10.5000',
        version: 1,
        updatedBy: superOp,
      });
      expect(await redis.get(quotaKey(t, 'storage_gb'))).toBe('10.5000');
      const q2 = await svc.setQuota(req('10.5'));
      expect(q2.version).toBe(2); // identical PUT still bumps
      await svc.setQuota(req('7', 'monthly_ai_tokens'));
      expect(await redis.get(quotaKey(t, 'monthly_ai_tokens'))).toBe('7.0000');

      const a = await rows<{
        action: string;
        resource_type: string;
        resource_id: string;
        detail: Record<string, unknown>;
      }>(
        `SELECT action, resource_type, resource_id, detail FROM control.platform_audit_events
          WHERE target_tenant_id=$1 AND action='tenant.quota.set' ORDER BY seq`,
        [t],
      );
      expect(a).toHaveLength(3);
      expect(a[0]).toMatchObject({
        resource_type: 'tenant_quota',
        resource_id: 'storage_gb',
        detail: { quotaCode: 'storage_gb', limit: '10.5000', version: 1 },
      });

      const ob = await rows<{ payload: unknown }>(
        `SELECT payload FROM control.outbox_events WHERE tenant_id=$1 ORDER BY seq DESC LIMIT 1`,
        [t],
      );
      expect(() =>
        parseProducerPayload('config.entitlements.changed', 1, ob[0]!.payload),
      ).not.toThrow();
      expect(ob[0]!.payload).toEqual({
        tenantId: t,
        modules: [{ code: 'CORE_HR', enabled: true }],
        quotas: [
          { code: 'monthly_ai_tokens', limit: '7.0000' },
          { code: 'storage_gb', limit: '10.5000' },
        ],
        version: 1 + 2 + 1,
      });
      expect((await counts(t)).outbox).toBe(4);
    });

    it('quota mirror failure does not fail the committed write and calls onMirrorError', async () => {
      const t = await tenant();
      const errs: unknown[] = [];
      const failing = new EntitlementAdminService({
        tx: pgControlTx(controlRw),
        entitlements: { refresh: () => Promise.resolve() },
        quotas: { publish: () => Promise.reject(new Error('redis down')) },
        onMirrorError: (_t, e) => void errs.push(e),
      });
      const out = await failing.setQuota({
        tenantId: t,
        quotaCode: 'storage_gb',
        limit: '3',
        operatorId: superOp,
        correlationId: 'c',
      });
      expect(out.version).toBe(1);
      expect(errs).toHaveLength(1);
      expect((await counts(t)).quota).toBe(1);
      expect(await redis.get(quotaKey(t, 'storage_gb'))).toBeNull();
    });

    it('concurrent writers on one tenant serialise: distinct outbox seq values, no lost updates', async () => {
      const t = await tenant();
      await Promise.all(
        ['CORE_HR', 'LEAVE', 'ATTENDANCE', 'EXPENSES', 'PERFORMANCE'].map((m) =>
          svc.setEntitlement(base(t, { moduleCode: m })),
        ),
      );
      const seqs = (
        await rows<{ seq: string }>(
          `SELECT seq::text FROM control.outbox_events WHERE tenant_id=$1 ORDER BY seq`,
          [t],
        )
      ).map((r) => r.seq);
      expect(seqs).toEqual(['1', '2', '3', '4', '5']);
      expect((await counts(t)).ent).toBe(5);
    });
  });
});
