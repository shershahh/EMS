// Integration test (needs Docker): S06-B3 FeatureFlagAdminService on control.* (control_rw) with a real
// platform_ro read facade (R0 LLD API-063, DB-014/015, §5.4.8). Exercises the real SQL: `roles && $2::text[]`,
// jsonb parameters, FOR UPDATE, ON CONFLICT upsert, platform audit chain append, single-tx rollback.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { createFeatureFlagFacade, type FeatureFlagFacade } from '@ems/config';
import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { ProblemError, uuidv7 } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FeatureFlagAdminService } from '../application/feature-flag-admin-service.js';
import { pgControlTx } from '../infrastructure/pg-control-tx.js';

const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;

describe('S06-B3 FeatureFlagAdminService (control_rw + platform_ro)', () => {
  let postgres: StartedPostgreSqlContainer;
  let controlRw: pg.Pool;
  let platformRo: pg.Pool;
  let admin: pg.Pool;
  let svc: FeatureFlagAdminService;
  let reads: FeatureFlagFacade;
  let sa: string;
  let n = 0;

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
  async function flag(valueType: string, def: unknown): Promise<string> {
    const key = `ff.t${++n}_${valueType.toLowerCase()}`;
    await controlRw.query(
      `INSERT INTO control.feature_flags (key, description, value_type, default_value, owner_module, expires_at)
       VALUES ($1, 'd', $2, $3::jsonb, 'config', '2020-01-01')`,
      [key, valueType, JSON.stringify(def)],
    );
    return key;
  }
  const rows = async <R extends Record<string, unknown>>(sql: string, p: unknown[] = []) =>
    (await admin.query<R>(sql, p)).rows;
  const req = (key: string, value: unknown, o: Record<string, unknown> = {}) => ({
    key,
    value,
    operatorId: sa,
    correlationId: 'corr-ff',
    scope: 'GLOBAL',
    ref: '*',
    ...o,
  });
  const audits = (key: string) =>
    rows<{
      action: string;
      actor_type: string;
      actor_id: string;
      resource_type: string;
      resource_id: string;
      target_tenant_id: string | null;
      detail: Record<string, unknown>;
      correlation_id: string;
      source_ip: string | null;
    }>(
      `SELECT action, actor_type, actor_id, resource_type, resource_id, target_tenant_id, detail,
              correlation_id, host(source_ip) AS source_ip
         FROM control.platform_audit_events WHERE resource_id = $1 OR resource_id LIKE $1 || '/%' ORDER BY seq`,
      [key],
    );
  const outboxCount = async () =>
    (await rows<{ c: string }>(`SELECT count(*)::text AS c FROM control.outbox_events`))[0]!.c;

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer('postgres:16.16-alpine')
      .withStartupTimeout(120_000)
      .start();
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
    reads = createFeatureFlagFacade(platformRo);
    svc = new FeatureFlagAdminService({ tx: pgControlTx(controlRw) });
    sa = await operator(['SUPER_ADMIN']);
  }, 180_000);

  afterAll(async () => {
    await Promise.all([controlRw?.end(), platformRo?.end(), admin?.end()]);
    await postgres?.stop();
  });

  describe('authorization (roles && text[], status ACTIVE)', () => {
    it('SUPER_ADMIN and PLATFORM_SRE (also among other roles) may write', async () => {
      const k = await flag('BOOLEAN', false);
      const sre = await operator(['PLATFORM_SRE']);
      const multi = await operator(['PLATFORM_READONLY', 'PLATFORM_SRE']);
      for (const operatorId of [sa, sre, multi]) {
        await svc.setDefault(req(k, true, { operatorId }));
      }
      expect((await reads.get(k)).definition.version).toBe(4);
    });

    it('other roles, empty roles, DISABLED/other status and unknown operators => AUTHZ_FORBIDDEN, nothing written', async () => {
      const k = await flag('BOOLEAN', false);
      const t = await tenant();
      const bad = [
        await operator(['PLATFORM_READONLY']),
        await operator(['SUPER_ADMIN'], 'DISABLED'),
        await operator(['PLATFORM_SRE'], 'DISABLED'),
        uuidv7(),
      ];
      for (const operatorId of bad) {
        expect(await code(svc.setDefault(req(k, true, { operatorId })))).toBe('AUTHZ_FORBIDDEN');
        expect(
          await code(svc.setOverride(req(k, true, { operatorId, scope: 'GLOBAL', ref: '*' }))),
        ).toBe('AUTHZ_FORBIDDEN');
        expect(
          await code(svc.setOverride(req(k, true, { operatorId, scope: 'TENANT', ref: t }))),
        ).toBe('AUTHZ_FORBIDDEN');
      }
      const v = await reads.get(k);
      expect(v.definition).toMatchObject({ defaultValue: false, version: 1 });
      expect(v.overrides).toEqual([]);
      expect(await audits(k)).toEqual([]);
    });

    it('authorization is checked before existence: forbidden operator on an unknown flag => AUTHZ_FORBIDDEN', async () => {
      const op = await operator(['PLATFORM_READONLY']);
      expect(await code(svc.setDefault(req('ff.nonexistent', true, { operatorId: op })))).toBe(
        'AUTHZ_FORBIDDEN',
      );
    });
  });

  describe('setDefault (API-063 PUT /feature-flags/{key})', () => {
    it('replaces default, bumps version each call, audits before/after, no target tenant, no outbox', async () => {
      const ob0 = await outboxCount();
      const k = await flag('INTEGER', 5);
      const a = await svc.setDefault(req(k, 7, { sourceIp: '10.1.2.3' }));
      expect(a.definition).toMatchObject({
        key: k,
        valueType: 'INTEGER',
        defaultValue: 7,
        version: 2,
      });
      expect(a.definition.expiresAt).toBe('2020-01-01'); // expired flag still writable, field passthrough
      const b = await svc.setDefault(req(k, 7)); // identical PUT still bumps
      expect(b.definition.version).toBe(3);
      const au = await audits(k);
      expect(au).toHaveLength(2);
      expect(au[0]).toMatchObject({
        action: 'platform.feature_flag.set',
        actor_type: 'PLATFORM_OPERATOR',
        actor_id: sa,
        resource_type: 'feature_flag',
        resource_id: k,
        target_tenant_id: null,
        correlation_id: 'corr-ff',
        source_ip: '10.1.2.3',
        detail: { key: k, before: 5, after: 7, version: 2 },
      });
      expect(au[1]!.detail).toMatchObject({ before: 7, after: 7, version: 3 });
      expect(au[1]!.source_ip).toBeNull();
      expect(await outboxCount()).toBe(ob0);
    });

    it.each([
      ['BOOLEAN', false, [true, false]],
      ['STRING', 'a', ['b', '', 'quote " \\ é \u{1F600}']],
      ['INTEGER', 0, [1, -1, 0, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]],
    ] as const)('%s values round-trip through jsonb exactly', async (type, def, values) => {
      const k = await flag(type, def);
      for (const v of values) {
        const out = await svc.setDefault(req(k, v));
        expect(out.definition.defaultValue).toBe(v);
        expect((await reads.get(k)).definition.defaultValue).toBe(v);
      }
    });

    it.each([
      ['BOOLEAN', false, ['true', 1, 0, null, {}, []]],
      ['STRING', 'a', [1, true, null, ['a'], { a: 1 }]],
      ['INTEGER', 1, ['1', 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, true, null, undefined]],
    ] as const)('%s flag rejects mismatched %#', async (type, def, values) => {
      const k = await flag(type, def);
      for (const v of values) {
        expect(await code(svc.setDefault(req(k, v)))).toBe('VALIDATION_FAILED');
        expect(await code(svc.setOverride(req(k, v, { scope: 'GLOBAL', ref: '*' })))).toBe(
          'VALIDATION_FAILED',
        );
      }
      const r = await reads.get(k);
      expect(r.definition).toMatchObject({ defaultValue: def, version: 1 });
      expect(r.overrides).toEqual([]);
      expect(await audits(k)).toEqual([]);
    });

    it('unknown flag => NOT_FOUND_RESOURCE; invalid key => VALIDATION_FAILED; both write nothing', async () => {
      const before = await rows(`SELECT 1 FROM control.platform_audit_events`);
      expect(await code(svc.setDefault(req('ff.unknown', true)))).toBe('NOT_FOUND_RESOURCE');
      expect(await code(svc.setDefault(req('Bad Key', true)))).toBe('VALIDATION_FAILED');
      expect(await rows(`SELECT 1 FROM control.platform_audit_events`)).toHaveLength(before.length);
    });

    it('does not touch overrides or other flags', async () => {
      const a = await flag('BOOLEAN', false);
      const b = await flag('BOOLEAN', false);
      await svc.setOverride(req(a, true, { scope: 'GLOBAL', ref: '*' }));
      await svc.setDefault(req(a, true));
      expect((await reads.get(a)).overrides).toHaveLength(1);
      expect((await reads.get(b)).definition).toMatchObject({ defaultValue: false, version: 1 });
    });
  });

  describe('setOverride (API-063 PUT /feature-flags/{key}/overrides/{scope}/{ref})', () => {
    it('upserts GLOBAL / PLAN_TIER / TENANT; second PUT overwrites in place with before in audit', async () => {
      const k = await flag('INTEGER', 0);
      const t = await tenant();
      const g1 = await svc.setOverride(req(k, 1, { scope: 'GLOBAL', ref: '*' }));
      expect(g1.overrides).toHaveLength(1);
      expect(g1.definition.version).toBe(1); // overrides do not bump the definition version
      await svc.setOverride(req(k, 2, { scope: 'GLOBAL', ref: '*' }));
      await svc.setOverride(req(k, 3, { scope: 'PLAN_TIER', ref: 'ENTERPRISE' }));
      const out = await svc.setOverride(req(k, 4, { scope: 'TENANT', ref: t }));
      expect(out.overrides.map((o) => [o.scope, o.scopeRef, o.value, o.updatedBy])).toEqual([
        ['GLOBAL', '*', 2, sa],
        ['PLAN_TIER', 'ENTERPRISE', 3, sa],
        ['TENANT', t, 4, sa],
      ]);

      const au = await audits(k);
      expect(au.map((a) => a.action)).toEqual(Array(4).fill('platform.feature_flag.override.set'));
      expect(au[0]).toMatchObject({
        resource_id: `${k}/GLOBAL/*`,
        target_tenant_id: null,
        detail: { key: k, scope: 'GLOBAL', ref: '*', before: null, after: 1 },
      });
      expect(au[1]!.detail).toMatchObject({ before: 1, after: 2 });
      expect(au[2]).toMatchObject({
        resource_id: `${k}/PLAN_TIER/ENTERPRISE`,
        target_tenant_id: null,
      });
      // targetTenantId only for TENANT scope
      expect(au[3]).toMatchObject({ resource_id: `${k}/TENANT/${t}`, target_tenant_id: t });
    });

    it('before = null for a first set, and falsy previous values (0 / false / "") are recorded, not null', async () => {
      const ki = await flag('INTEGER', 9);
      await svc.setOverride(req(ki, 0, { scope: 'GLOBAL', ref: '*' }));
      await svc.setOverride(req(ki, 1, { scope: 'GLOBAL', ref: '*' }));
      expect((await audits(ki))[1]!.detail.before).toBe(0);
      const kb = await flag('BOOLEAN', true);
      await svc.setOverride(req(kb, false, { scope: 'GLOBAL', ref: '*' }));
      await svc.setOverride(req(kb, true, { scope: 'GLOBAL', ref: '*' }));
      expect((await audits(kb))[1]!.detail.before).toBe(false);
      const ks = await flag('STRING', 'x');
      await svc.setOverride(req(ks, '', { scope: 'GLOBAL', ref: '*' }));
      await svc.setOverride(req(ks, 'y', { scope: 'GLOBAL', ref: '*' }));
      expect((await audits(ks))[1]!.detail.before).toBe('');
    });

    it('invalid scope/ref => VALIDATION_FAILED; unknown tenant => NOT_FOUND_RESOURCE; unknown flag => NOT_FOUND_RESOURCE', async () => {
      const k = await flag('BOOLEAN', false);
      const t = await tenant();
      for (const [scope, ref] of [
        ['GLOBAL', 'x'],
        ['PLAN_TIER', 'GOLD'],
        ['PLAN_TIER', '*'],
        ['TENANT', 'nope'],
        ['TENANT', t.toUpperCase()],
        ['USER', t],
      ]) {
        expect(await code(svc.setOverride(req(k, true, { scope, ref })))).toBe('VALIDATION_FAILED');
      }
      expect(await code(svc.setOverride(req(k, true, { scope: 'TENANT', ref: uuidv7() })))).toBe(
        'NOT_FOUND_RESOURCE',
      );
      expect(
        await code(svc.setOverride(req('ff.unknown', true, { scope: 'GLOBAL', ref: '*' }))),
      ).toBe('NOT_FOUND_RESOURCE');
      expect((await reads.get(k)).overrides).toEqual([]);
      expect(await audits(k)).toEqual([]);
    });

    it('PLAN_TIER FREE|STANDARD|ENTERPRISE are all accepted', async () => {
      const k = await flag('BOOLEAN', false);
      for (const ref of ['FREE', 'STANDARD', 'ENTERPRISE'])
        await svc.setOverride(req(k, true, { scope: 'PLAN_TIER', ref }));
      expect((await reads.get(k)).overrides.map((o) => o.scopeRef)).toEqual([
        'ENTERPRISE',
        'FREE',
        'STANDARD',
      ]);
    });

    it('is tenant-isolated: a TENANT override for A does not affect B, and A/B audit rows target only A', async () => {
      const k = await flag('BOOLEAN', false);
      const a = await tenant();
      const b = await tenant();
      await svc.setOverride(req(k, true, { scope: 'TENANT', ref: a }));
      expect((await reads.evaluate(k, { tenantId: a })).value).toBe(true);
      expect(await reads.evaluate(k, { tenantId: b })).toEqual({ value: false, source: 'DEFAULT' });
      expect(
        await rows(`SELECT 1 FROM control.platform_audit_events WHERE target_tenant_id=$1`, [b]),
      ).toHaveLength(0);
    });
  });

  describe('write -> read precedence (default -> GLOBAL -> PLAN_TIER -> TENANT)', () => {
    it('platform_ro facade sees the committed writes in precedence order', async () => {
      const k = await flag('INTEGER', 1);
      const t = await tenant();
      const u = await tenant();
      const ctxT = { tenantId: t, planTier: 'ENTERPRISE' } as const;
      expect(await reads.evaluate(k, ctxT)).toEqual({ value: 1, source: 'DEFAULT' });
      await svc.setOverride(req(k, 2, { scope: 'GLOBAL', ref: '*' }));
      expect(await reads.evaluate(k, ctxT)).toEqual({ value: 2, source: 'GLOBAL' });
      await svc.setOverride(req(k, 3, { scope: 'PLAN_TIER', ref: 'ENTERPRISE' }));
      expect(await reads.evaluate(k, ctxT)).toEqual({ value: 3, source: 'PLAN_TIER' });
      await svc.setOverride(req(k, 4, { scope: 'TENANT', ref: t }));
      expect(await reads.evaluate(k, ctxT)).toEqual({ value: 4, source: 'TENANT' });
      expect(await reads.evaluate(k, { tenantId: u, planTier: 'ENTERPRISE' })).toEqual({
        value: 3,
        source: 'PLAN_TIER',
      });
      expect(await reads.evaluate(k, { tenantId: u, planTier: 'FREE' })).toEqual({
        value: 2,
        source: 'GLOBAL',
      });
      await svc.setDefault(req(k, 99));
      expect((await reads.evaluate(k, {})).source).toBe('GLOBAL');
      expect((await reads.get(k)).definition.defaultValue).toBe(99);
    });
  });

  describe('atomicity and concurrency', () => {
    it('audit-chain failure rolls back the flag write (single control_rw tx)', async () => {
      const k = await flag('BOOLEAN', false);
      await controlRw.query(`SELECT 1`); // warm
      const real = pgControlTx(controlRw);
      const poisoned = new FeatureFlagAdminService({
        // empty correlationId makes appendPlatformAudit throw after the UPDATE/INSERT already ran
        tx: real,
      });
      expect(await code(poisoned.setDefault(req(k, true, { correlationId: ' ' })))).toMatch(
        /^OTHER:/,
      );
      expect(
        await code(
          poisoned.setOverride(req(k, true, { scope: 'GLOBAL', ref: '*', correlationId: ' ' })),
        ),
      ).toMatch(/^OTHER:/);
      const r = await reads.get(k);
      expect(r.definition).toMatchObject({ defaultValue: false, version: 1 });
      expect(r.overrides).toEqual([]);
      expect(await audits(k)).toEqual([]);
    });

    it('concurrent default writers serialise on the row lock: versions 2..N+1, one audit row each, chain verifies', async () => {
      const k = await flag('INTEGER', 0);
      const N = 6;
      await Promise.all(Array.from({ length: N }, (_, i) => svc.setDefault(req(k, i + 1))));
      expect((await reads.get(k)).definition.version).toBe(N + 1);
      const au = await audits(k);
      expect(au).toHaveLength(N);
      expect(au.map((a) => a.detail.version)).toEqual([2, 3, 4, 5, 6, 7]);
      // each 'before' is the previous 'after' (no lost update)
      for (let i = 1; i < N; i++) expect(au[i]!.detail.before).toBe(au[i - 1]!.detail.after);
      // platform chain stays linked and gap-free under concurrency
      const chain = await rows<{ seq: string; hash: string; prev_hash: string }>(
        `SELECT seq::text AS seq, encode(hash,'hex') AS hash, encode(prev_hash,'hex') AS prev_hash
           FROM control.platform_audit_events ORDER BY platform_audit_events.seq`,
      );
      chain.forEach((r, i) => {
        expect(Number(r.seq)).toBe(i + 1);
        if (i > 0) expect(r.prev_hash).toBe(chain[i - 1]!.hash);
      });
    });

    it('concurrent override writers on one key keep a single row and a consistent audit trail', async () => {
      const k = await flag('INTEGER', 0);
      await Promise.all(
        [1, 2, 3, 4, 5].map((v) => svc.setOverride(req(k, v, { scope: 'GLOBAL', ref: '*' }))),
      );
      expect((await reads.get(k)).overrides).toHaveLength(1);
      const au = await audits(k);
      expect(au).toHaveLength(5);
      expect(au.filter((a) => a.detail.before === null)).toHaveLength(1);
    });
  });
});
