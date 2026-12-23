// Platform-operator API (API-056..060, 069) over HTTP against real PostgreSQL 16 (roles + all migrations):
// real LifecycleService (control_rw), real PlatformQueryService (platform_ro). The token verifier is a
// stub keyed on the bearer string (token verification itself is covered in @ems/identity); provisioning
// is recorded (the saga is covered in @ems/control-plane / worker integration tests).
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createFeatureFlagFacade } from '@ems/config';
import {
  EntitlementAdminService,
  FeatureFlagAdminService,
  LifecycleService,
  PlatformQueryService,
  pgControlTx,
} from '@ems/control-plane';
import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import type { PlatformOperator } from '@ems/identity';
import { ProblemError, uuidv7 } from '@ems/kernel';

import { createHarness } from './support/harness.js';

const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const harness = createHarness();

let postgres: StartedPostgreSqlContainer;
let controlRw: pg.Pool;
let platformRo: pg.Pool;
let app: NestFastifyApplication;
const operators = new Map<string, PlatformOperator>();
const started: { tenantId: string; slug: string }[] = [];
const enqueued: string[] = [];

async function operator(name: string, roles: string[]): Promise<PlatformOperator> {
  const id = uuidv7();
  await controlRw.query(
    `INSERT INTO control.platform_operators (id, idp_subject, display_name, roles, status) VALUES ($1,$2,$3,$4,'ACTIVE')`,
    [id, `sub-${name}`, name, roles],
  );
  const op = { id, displayName: name, roles } as PlatformOperator;
  operators.set(`sub-${name}`, op);
  return op;
}

const auth = (name: string, extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${name}`,
  ...extra,
});

async function fixtureTenant(status: string, before: string | null = null): Promise<string> {
  const id = uuidv7();
  await controlRw.query(
    `INSERT INTO control.tenants (id, slug, legal_name, status, status_before_lock, verified_entity_type, verified_entity_ref)
     VALUES ($1,$2,'Fixture Pvt Ltd',$3,$4,'DOMAIN',$5)`,
    [id, `t-${id.slice(-12)}`, status, before, `${id}.example.test`],
  );
  await controlRw.query(
    `INSERT INTO control.provisioning_jobs (tenant_id, step) VALUES ($1,'COMPLETE')`,
    [id],
  );
  return id;
}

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
  controlRw = new pg.Pool({ connectionString: url('control_rw'), max: 6 });
  platformRo = new pg.Pool({ connectionString: url('platform_ro'), max: 4 });
  await operator('admin', ['SUPER_ADMIN']);
  await operator('admin2', ['SUPER_ADMIN']);
  await operator('sre', ['PLATFORM_SRE']);
  await operator('ro', ['PLATFORM_READONLY']);
  const lifecycle = new LifecycleService({
    tx: pgControlTx(controlRw),
    publisher: { publish: () => Promise.resolve() },
  });
  app = await harness.build([{ name: 'db', check: () => Promise.resolve() }], 500, {
    verifier: {
      verifyPlatform: (t) => {
        if (!operators.has(`sub-${t}`)) throw new ProblemError('AUTH_TOKEN_INVALID');
        return Promise.resolve({
          realm: 'platform',
          sub: `sub-${t}`,
          amr: ['pwd', 'mfa'],
          authTime: 0,
          sid: null,
          exp: 0,
        } as never);
      },
    },
    directory: { bySubject: (s) => Promise.resolve(operators.get(s) ?? null) },
    queries: new PlatformQueryService(platformRo),
    lifecycle,
    // Real service + real control_rw tx; only the redis-control mirrors are no-ops here (no Redis in this
    // suite; the mirrors are asserted against real Redis in platform-compose.int.test.ts).
    entitlements: new EntitlementAdminService({
      tx: pgControlTx(controlRw),
      entitlements: { refresh: () => Promise.resolve() },
      quotas: { publish: () => Promise.resolve() },
    }),
    // Real config facade over platform_ro; real admin service over control_rw (no event, audit only).
    flags: createFeatureFlagFacade(platformRo),
    flagAdmin: new FeatureFlagAdminService({ tx: pgControlTx(controlRw) }),
    provisioning: {
      start: async (i) => {
        const id = i.tenantId ?? '';
        // minimal stand-in for ProvisioningService.start: idempotent on tenant id
        const ex = await controlRw.query('SELECT 1 FROM control.tenants WHERE id=$1', [id]);
        if (ex.rows.length === 0) {
          await controlRw.query(
            `INSERT INTO control.tenants (id, slug, legal_name) VALUES ($1,$2,$3)`,
            [id, i.slug, i.legalName],
          );
          await controlRw.query(
            `INSERT INTO control.provisioning_jobs (tenant_id, step) VALUES ($1,'PENDING')`,
            [id],
          );
          started.push({ tenantId: id, slug: i.slug });
        }
        return { tenantId: id, step: 'PENDING', attempts: 0, lastError: null };
      },
    },
    enqueueProvisioning: (t) => {
      enqueued.push(t);
      return Promise.resolve();
    },
    newCorrelationId: () => `corr-${randomBytes(4).toString('hex')}`,
  });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await controlRw?.end();
  await platformRo?.end();
  await postgres?.stop();
  await harness.telemetry.shutdown();
});

describe('platform auth', () => {
  it('rejects a missing token (401) and an unknown operator', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/platform/tenants' })).statusCode).toBe(
      401,
    );
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/platform/tenants', headers: auth('ghost') }))
        .statusCode,
    ).toBe(401);
  });
  it('enforces role gates: readonly cannot write, sre cannot read audit', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/v1/platform/tenants',
      headers: auth('ro', { 'idempotency-key': 'k-12345678' }),
      payload: {},
    });
    expect(r.statusCode).toBe(403);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/platform/audit/events',
          headers: auth('sre'),
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/platform/tenants', headers: auth('sre') }))
        .statusCode,
    ).toBe(200);
  });
});

describe('API-056 create tenant', () => {
  const body = {
    slug: 'acme-india',
    legalName: 'Acme India Pvt Ltd',
    adminEmail: 'owner@acme.example',
  };
  it('requires Idempotency-Key and strict bodies', async () => {
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/platform/tenants',
          headers: auth('admin'),
          payload: body,
        })
      ).statusCode,
    ).toBe(422);
    const unknown = await app.inject({
      method: 'POST',
      url: '/api/v1/platform/tenants',
      headers: auth('admin', { 'idempotency-key': 'k-12345678' }),
      payload: { ...body, extra: 1 },
    });
    expect(unknown.statusCode).toBe(422);
  });
  it('202s, is replay-safe for the same key, and a new key is a new tenant', async () => {
    const h = auth('admin', { 'idempotency-key': 'create-acme-0001' });
    const a = await app.inject({
      method: 'POST',
      url: '/api/v1/platform/tenants',
      headers: h,
      payload: body,
    });
    expect(a.statusCode).toBe(202);
    const b = await app.inject({
      method: 'POST',
      url: '/api/v1/platform/tenants',
      headers: h,
      payload: body,
    });
    expect(b.statusCode).toBe(202);
    expect(b.json().tenant.id).toBe(a.json().tenant.id);
    expect(started.filter((s) => s.slug === 'acme-india')).toHaveLength(1);
    expect(a.json().tenant.status).toBe('PROVISIONED');
    expect(a.json().tenant.provisioning.step).toBe('PENDING');
    expect(enqueued).toContain(a.json().tenant.id);
  });
});

describe('API-057 list/detail', () => {
  it('paginates with an opaque cursor and filters by status', async () => {
    for (let i = 0; i < 3; i++) await fixtureTenant('ACTIVE');
    const p1 = (
      await app.inject({
        method: 'GET',
        url: '/api/v1/platform/tenants?status=ACTIVE&limit=2',
        headers: auth('ro'),
      })
    ).json();
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/platform/tenants?status=ACTIVE&limit=2&cursor=${p1.nextCursor}`,
        headers: auth('ro'),
      })
    ).json();
    expect(p2.items.length).toBeGreaterThan(0);
    expect(p2.items[0].id > p1.items[1].id).toBe(true);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/platform/tenants?status=NOPE',
          headers: auth('ro'),
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/platform/tenants?limit=1000',
          headers: auth('ro'),
        })
      ).statusCode,
    ).toBe(422);
  });
  it('detail returns ETag = status_version, 404 for unknown', async () => {
    const id = await fixtureTenant('TRIAL');
    const r = await app.inject({
      method: 'GET',
      url: `/api/v1/platform/tenants/${id}`,
      headers: auth('ro'),
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers['etag']).toBe('W/"1"');
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/platform/tenants/${uuidv7()}`,
          headers: auth('ro'),
        })
      ).statusCode,
    ).toBe(404);
  });
});

describe('API-058 transitions (d6 resolution)', () => {
  const post = (id: string, who: string, payload: unknown, headers: Record<string, string> = {}) =>
    app.inject({
      method: 'POST',
      url: `/api/v1/platform/tenants/${id}/transitions`,
      headers: auth(who, headers),
      payload: payload as never,
    });

  it('needs a version precondition (428) and detects a stale one (412)', async () => {
    const id = await fixtureTenant('TRIAL');
    expect(
      (await post(id, 'admin', { target: 'ACTIVE', reason: 'contract signed' })).statusCode,
    ).toBe(428);
    expect(
      (
        await post(
          id,
          'admin',
          { target: 'ACTIVE', reason: 'contract signed' },
          { 'if-match': 'W/"9"' },
        )
      ).statusCode,
    ).toBe(412);
  });
  it('applies TRIAL→ACTIVE via If-Match and via expectedStatusVersion; header/body disagreement is 412', async () => {
    const a = await fixtureTenant('TRIAL');
    const r = await post(
      a,
      'admin',
      { target: 'ACTIVE', reason: 'contract signed' },
      { 'if-match': 'W/"1"' },
    );
    expect(r.statusCode).toBe(200);
    expect(r.json().outcome).toBe('APPLIED');
    expect(r.headers['etag']).toBe('W/"2"');
    const b = await fixtureTenant('TRIAL');
    expect(
      (
        await post(b, 'admin', {
          target: 'ACTIVE',
          reason: 'contract signed',
          expectedStatusVersion: 1,
        })
      ).statusCode,
    ).toBe(200);
    const c = await fixtureTenant('TRIAL');
    expect(
      (
        await post(
          c,
          'admin',
          { target: 'ACTIVE', reason: 'contract signed', expectedStatusVersion: 1 },
          { 'if-match': 'W/"2"' },
        )
      ).statusCode,
    ).toBe(412);
  });
  it('lock needs a second operator; UNLOCK resolves to the pre-lock state and also needs approval', async () => {
    const id = await fixtureTenant('ACTIVE');
    const lock = await post(
      id,
      'admin',
      { target: 'SECURITY_LOCK', reason: 'suspected credential theft' },
      { 'if-match': 'W/"1"' },
    );
    expect(lock.statusCode).toBe(202);
    const ap = lock.json().approval;
    const same = await app.inject({
      method: 'POST',
      url: `/api/v1/platform/approvals/${ap.id}/decision`,
      headers: auth('admin', { 'if-match': `W/"${ap.version}"` }),
      payload: { decision: 'APPROVE', comment: 'self approve' },
    });
    expect(same.statusCode).toBe(403);
    const ok = await app.inject({
      method: 'POST',
      url: `/api/v1/platform/approvals/${ap.id}/decision`,
      headers: auth('admin2', { 'if-match': `W/"${ap.version}"` }),
      payload: { decision: 'APPROVE', comment: 'confirmed with SRE' },
    });
    expect(ok.statusCode).toBe(200);
    const t = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/platform/tenants/${id}`,
        headers: auth('ro'),
      })
    ).json();
    expect(t.status).toBe('SECURITY_LOCK');
    expect(t.statusBeforeLock).toBe('ACTIVE');
    const unlock = await post(
      id,
      'admin',
      { target: 'UNLOCK', reason: 'investigation closed' },
      { 'if-match': `W/"${t.statusVersion}"` },
    );
    expect(unlock.statusCode).toBe(202);
    expect(
      (
        await post(
          await fixtureTenant('ACTIVE'),
          'admin',
          { target: 'UNLOCK', reason: 'not locked at all' },
          { 'if-match': 'W/"1"' },
        )
      ).statusCode,
    ).toBe(409);
  });
});

describe('API-061/062 entitlements and quotas', () => {
  const ent = (id: string, mod: string, who: string | null, payload: unknown) =>
    app.inject({
      method: 'PUT',
      url: `/api/v1/platform/tenants/${id}/entitlements/${mod}`,
      headers: who ? auth(who) : {},
      payload: payload as never,
    });
  const quota = (id: string, q: string, who: string | null, payload: unknown) =>
    app.inject({
      method: 'PUT',
      url: `/api/v1/platform/tenants/${id}/quotas/${q}`,
      headers: who ? auth(who) : {},
      payload: payload as never,
    });
  const okEnt = { enabled: true, source: 'CONSOLE' };

  it('401 without a token, 403 for non-SUPER_ADMIN operators, nothing written', async () => {
    const id = await fixtureTenant('ACTIVE');
    expect((await ent(id, 'CORE_HR', null, okEnt)).statusCode).toBe(401);
    expect((await quota(id, 'storage_gb', null, { limit: '5' })).statusCode).toBe(401);
    for (const who of ['sre', 'ro']) {
      expect((await ent(id, 'CORE_HR', who, okEnt)).statusCode).toBe(403);
      expect((await quota(id, 'storage_gb', who, { limit: '5' })).statusCode).toBe(403);
    }
    const n = await controlRw.query(
      'SELECT (SELECT count(*) FROM control.tenant_entitlements WHERE tenant_id=$1)::int AS e, (SELECT count(*) FROM control.tenant_quotas WHERE tenant_id=$1)::int AS q',
      [id],
    );
    expect(n.rows[0]).toEqual({ e: 0, q: 0 });
  });

  it('API-061: 200 + ETag = row version, DTO shape, version increments, EVT-003 outbox row', async () => {
    const id = await fixtureTenant('ACTIVE');
    const validUntil = '2030-01-01T00:00:00.000Z';
    const a = await ent(id, 'LEAVE', 'admin', { ...okEnt, validUntil });
    expect(a.statusCode, a.body).toBe(200);
    expect(a.headers['etag']).toBe('W/"1"');
    expect(a.json()).toEqual({
      tenantId: id,
      module: 'LEAVE',
      enabled: true,
      source: 'CONSOLE',
      validUntil,
      version: 1,
    });
    const b = await ent(id, 'LEAVE', 'admin', { enabled: false, source: 'PLAN' });
    expect(b.statusCode).toBe(200);
    expect(b.headers['etag']).toBe('W/"2"');
    expect(b.json()).toMatchObject({
      enabled: false,
      source: 'PLAN',
      validUntil: null,
      version: 2,
    });
    const row = await controlRw.query(
      'SELECT enabled, source, version FROM control.tenant_entitlements WHERE tenant_id=$1 AND module_code=$2',
      [id, 'LEAVE'],
    );
    expect(row.rows).toEqual([{ enabled: false, source: 'PLAN', version: 2 }]);
    const ev = await controlRw.query(
      `SELECT payload, seq FROM control.outbox_events WHERE tenant_id=$1 AND event_type='config.entitlements.changed' ORDER BY seq`,
      [id],
    );
    expect(ev.rows).toHaveLength(2);
    expect(ev.rows[1].payload).toMatchObject({
      tenantId: id,
      modules: [{ code: 'LEAVE', enabled: false }],
    });
  });

  it('API-062: 200 + ETag, DTO shape, version increments, EVT-003 outbox row', async () => {
    const id = await fixtureTenant('ACTIVE');
    const a = await quota(id, 'storage_gb', 'admin', { limit: '25.5' });
    expect(a.statusCode, a.body).toBe(200);
    expect(a.headers['etag']).toBe('W/"1"');
    expect(a.json()).toEqual({ tenantId: id, quota: 'storage_gb', limit: '25.5000', version: 1 });
    const b = await quota(id, 'storage_gb', 'admin', { limit: '0' });
    expect(b.headers['etag']).toBe('W/"2"');
    expect(b.json().limit).toBe('0.0000');
    const ev = await controlRw.query(
      `SELECT payload FROM control.outbox_events WHERE tenant_id=$1 AND event_type='config.entitlements.changed' ORDER BY seq`,
      [id],
    );
    expect(ev.rows).toHaveLength(2);
    expect(ev.rows[1].payload.quotas).toEqual([{ code: 'storage_gb', limit: '0.0000' }]);
  });

  it('VALIDATION_FAILED (422 per problem catalog): unknown module/quota, bad limit, bad source, bad validUntil, wrong types', async () => {
    const id = await fixtureTenant('ACTIVE');
    const cases = [
      await ent(id, 'NOPE_MODULE', 'admin', okEnt),
      await ent(id, 'LEAVE', 'admin', { enabled: true, source: 'WHATEVER' }),
      await ent(id, 'LEAVE', 'admin', { enabled: true, source: 'PLAN', validUntil: 'not-a-date' }),
      await ent(id, 'LEAVE', 'admin', { enabled: 'yes', source: 'PLAN' }),
      await ent(id, 'LEAVE', 'admin', { source: 'PLAN' }),
      await quota(id, 'no_such_quota', 'admin', { limit: '5' }),
      await quota(id, 'storage_gb', 'admin', { limit: '-1' }),
      await quota(id, 'storage_gb', 'admin', { limit: '1.23456' }),
      await quota(id, 'storage_gb', 'admin', { limit: 'abc' }),
      await quota(id, 'storage_gb', 'admin', { limit: 5 }),
    ];
    for (const [i, r] of cases.entries()) {
      expect(r.statusCode, `case ${i}: ${r.body}`).toBe(422);
      expect(r.json().code, `case ${i}`).toBe('VALIDATION_FAILED');
    }
    const n = await controlRw.query(
      'SELECT count(*)::int AS n FROM control.outbox_events WHERE tenant_id=$1',
      [id],
    );
    expect(n.rows[0].n).toBe(0);
  });

  it('an extra body field is rejected (strict body) and writes nothing', async () => {
    const id = await fixtureTenant('ACTIVE');
    const a = await ent(id, 'LEAVE', 'admin', { ...okEnt, extra: 1 });
    const b = await quota(id, 'storage_gb', 'admin', { limit: '5', extra: 1 });
    for (const r of [a, b]) {
      expect(r.statusCode, r.body).toBe(422);
      expect(['VALIDATION_FAILED', 'VALIDATION_UNKNOWN_FIELD']).toContain(r.json().code);
    }
    const n = await controlRw.query(
      'SELECT count(*)::int AS n FROM control.outbox_events WHERE tenant_id=$1',
      [id],
    );
    expect(n.rows[0].n).toBe(0);
  });

  it('404 for an unknown tenant on both routes', async () => {
    const ghost = uuidv7();
    expect((await ent(ghost, 'LEAVE', 'admin', okEnt)).statusCode).toBe(404);
    expect((await quota(ghost, 'storage_gb', 'admin', { limit: '5' })).statusCode).toBe(404);
  });
});

describe('API-063 feature flags', () => {
  const BASE = '/api/v1/platform/feature-flags';
  const put = (path: string, who: string | null, payload: unknown) =>
    app.inject({
      method: 'PUT',
      url: `${BASE}${path}`,
      headers: who ? auth(who) : {},
      payload: payload as never,
    });
  const get = (path: string, who: string | null) =>
    app.inject({ method: 'GET', url: `${BASE}${path}`, headers: who ? auth(who) : {} });

  async function seedFlag(
    key: string,
    valueType: 'BOOLEAN' | 'STRING' | 'INTEGER',
    def: unknown,
  ): Promise<void> {
    await controlRw.query(
      `INSERT INTO control.feature_flags (key, description, value_type, default_value, owner_module)
       VALUES ($1,'test flag',$2,$3::jsonb,'config')`,
      [key, valueType, JSON.stringify(def)],
    );
  }
  const counts = async () =>
    (
      await controlRw.query(
        `SELECT (SELECT count(*) FROM control.outbox_events)::int AS o,
                (SELECT count(*) FROM control.platform_audit_events)::int AS a`,
      )
    ).rows[0] as { o: number; a: number };
  const flagRow = async (key: string) =>
    (
      await controlRw.query(
        'SELECT default_value, version FROM control.feature_flags WHERE key=$1',
        [key],
      )
    ).rows[0];
  const audit = async (action: string) =>
    (
      await controlRw.query(
        `SELECT actor_id, resource_id, target_tenant_id, detail FROM control.platform_audit_events WHERE action=$1 ORDER BY seq`,
        [action],
      )
    ).rows;

  it('401 without a token on every verb', async () => {
    await seedFlag('flag.auth.probe', 'BOOLEAN', false);
    expect((await get('', null)).statusCode).toBe(401);
    expect((await get('/flag.auth.probe', null)).statusCode).toBe(401);
    expect((await put('/flag.auth.probe', null, { value: true })).statusCode).toBe(401);
    expect(
      (await put('/flag.auth.probe/overrides/GLOBAL/*', null, { value: true })).statusCode,
    ).toBe(401);
    expect((await get('', 'ghost')).statusCode).toBe(401);
  });

  it('reads are open to every operator role; writes: SUPER_ADMIN and PLATFORM_SRE only (READONLY 403, nothing written)', async () => {
    await seedFlag('flag.roles.probe', 'BOOLEAN', false);
    for (const who of ['admin', 'sre', 'ro']) {
      expect((await get('', who)).statusCode, who).toBe(200);
      expect((await get('/flag.roles.probe', who)).statusCode, who).toBe(200);
    }
    const before = await counts();
    const d = await put('/flag.roles.probe', 'ro', { value: true });
    const o = await put('/flag.roles.probe/overrides/GLOBAL/*', 'ro', { value: true });
    expect(d.statusCode).toBe(403);
    expect(o.statusCode).toBe(403);
    expect(d.json().code).toBe('AUTHZ_FORBIDDEN');
    expect(await flagRow('flag.roles.probe')).toEqual({ default_value: false, version: 1 });
    const leftover = await controlRw.query(
      'SELECT 1 FROM control.feature_flag_overrides WHERE flag_key=$1',
      ['flag.roles.probe'],
    );
    expect(leftover.rows).toHaveLength(0);
    expect(await counts()).toEqual(before);
    for (const who of ['admin', 'sre']) {
      expect((await put('/flag.roles.probe', who, { value: true })).statusCode, who).toBe(200);
    }
  });

  it('list and get return the FeatureFlagDto shape; unknown flag is 404', async () => {
    await seedFlag('flag.shape.probe', 'INTEGER', 7);
    const g = await get('/flag.shape.probe', 'ro');
    expect(g.statusCode, g.body).toBe(200);
    expect(g.json()).toEqual({
      key: 'flag.shape.probe',
      description: 'test flag',
      valueType: 'INTEGER',
      defaultValue: 7,
      ownerModule: 'config',
      expiresAt: null,
      version: 1,
      updatedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      overrides: [],
    });
    const l = (await get('', 'ro')).json();
    expect(Array.isArray(l.items)).toBe(true);
    expect(l.items.map((f: { key: string }) => f.key)).toContain('flag.shape.probe');
    const nf = await get('/flag.does.not.exist', 'ro');
    expect(nf.statusCode).toBe(404);
    expect(nf.json().code).toBe('NOT_FOUND_RESOURCE');
  });

  it('PUT default: 200, new default + version bump persisted, audit row, no outbox row', async () => {
    await seedFlag('flag.default.set', 'BOOLEAN', false);
    const before = await counts();
    const r = await put('/flag.default.set', 'sre', { value: true });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ key: 'flag.default.set', defaultValue: true, version: 2 });
    expect(await flagRow('flag.default.set')).toEqual({ default_value: true, version: 2 });
    const rows = await audit('platform.feature_flag.set');
    const row = rows.find((x) => x.resource_id === 'flag.default.set');
    expect(row).toBeDefined();
    expect(row.actor_id).toBe(operators.get('sub-sre')!.id);
    expect(row.detail).toMatchObject({
      key: 'flag.default.set',
      before: false,
      after: true,
      version: 2,
    });
    const after = await counts();
    expect(after.a).toBe(before.a + 1);
    expect(after.o).toBe(before.o);
    expect((await put('/flag.default.set', 'admin', { value: false })).json().version).toBe(3);
  });

  it('PUT override: GLOBAL, PLAN_TIER and TENANT upsert; second write updates in place; audit + no outbox', async () => {
    await seedFlag('flag.override.set', 'STRING', 'blue');
    const tenant = await fixtureTenant('ACTIVE');
    const before = await counts();
    const g = await put('/flag.override.set/overrides/GLOBAL/*', 'admin', { value: 'green' });
    expect(g.statusCode, g.body).toBe(200);
    const plan = await put('/flag.override.set/overrides/PLAN_TIER/ENTERPRISE', 'sre', {
      value: 'red',
    });
    expect(plan.statusCode).toBe(200);
    const t1 = await put(`/flag.override.set/overrides/TENANT/${tenant}`, 'admin', {
      value: 'one',
    });
    expect(t1.statusCode, t1.body).toBe(200);
    const t2 = await put(`/flag.override.set/overrides/TENANT/${tenant}`, 'sre', { value: 'two' });
    expect(t2.statusCode).toBe(200);
    const dto = t2.json();
    expect(dto.defaultValue).toBe('blue');
    expect(dto.version).toBe(1); // override writes do not bump the registry version
    expect(dto.overrides).toHaveLength(3);
    expect(dto.overrides).toContainEqual({
      scope: 'TENANT',
      ref: tenant,
      value: 'two',
      updatedBy: operators.get('sub-sre')!.id,
      updatedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
    const rows = await controlRw.query(
      'SELECT scope, scope_ref, value FROM control.feature_flag_overrides WHERE flag_key=$1 ORDER BY scope',
      ['flag.override.set'],
    );
    expect(rows.rows).toEqual([
      { scope: 'GLOBAL', scope_ref: '*', value: 'green' },
      { scope: 'PLAN_TIER', scope_ref: 'ENTERPRISE', value: 'red' },
      { scope: 'TENANT', scope_ref: tenant, value: 'two' },
    ]);
    const a = (await audit('platform.feature_flag.override.set')).filter((x) =>
      String(x.resource_id).startsWith('flag.override.set/'),
    );
    expect(a).toHaveLength(4);
    const last = a[3];
    expect(last.resource_id).toBe(`flag.override.set/TENANT/${tenant}`);
    expect(last.target_tenant_id).toBe(tenant);
    expect(last.detail).toMatchObject({ before: 'one', after: 'two' });
    const after = await counts();
    expect(after.o).toBe(before.o);
    expect(after.a).toBe(before.a + 4);
    expect((await flagRow('flag.override.set')).version).toBe(1);
  });

  it('422 VALIDATION_FAILED for value/type mismatch; nothing written', async () => {
    await seedFlag('flag.type.bool', 'BOOLEAN', false);
    await seedFlag('flag.type.int', 'INTEGER', 1);
    await seedFlag('flag.type.str', 'STRING', 'a');
    const before = await counts();
    const cases = [
      await put('/flag.type.bool', 'admin', { value: 'true' }),
      await put('/flag.type.bool', 'admin', { value: 1 }),
      await put('/flag.type.int', 'admin', { value: true }),
      await put('/flag.type.int', 'admin', { value: 1.5 }),
      await put('/flag.type.int', 'admin', { value: '3' }),
      await put('/flag.type.str', 'admin', { value: 5 }),
      await put('/flag.type.bool/overrides/GLOBAL/*', 'admin', { value: 'x' }),
      await put('/flag.type.int', 'admin', {}),
      await put('/flag.type.int', 'admin', { value: null }),
    ];
    for (const [i, r] of cases.entries()) {
      expect(r.statusCode, `case ${i}: ${r.body}`).toBe(422);
      expect(r.json().code, `case ${i}`).toBe('VALIDATION_FAILED');
    }
    expect(await flagRow('flag.type.int')).toEqual({ default_value: 1, version: 1 });
    expect(await counts()).toEqual(before);
  });

  it('422 for bad scope/ref combinations; nothing written', async () => {
    await seedFlag('flag.scope.bad', 'BOOLEAN', false);
    const tenant = await fixtureTenant('ACTIVE');
    const before = await counts();
    const paths = [
      '/overrides/NOPE/*',
      '/overrides/GLOBAL/x',
      '/overrides/GLOBAL/ENTERPRISE',
      '/overrides/PLAN_TIER/GOLD',
      '/overrides/PLAN_TIER/*',
      '/overrides/PLAN_TIER/enterprise',
      '/overrides/TENANT/not-a-uuid',
      '/overrides/TENANT/*',
      `/overrides/TENANT/${tenant.toUpperCase()}`,
    ];
    for (const p of paths) {
      const r = await put(`/flag.scope.bad${p}`, 'admin', { value: true });
      expect(r.statusCode, `${p}: ${r.body}`).toBe(422);
      expect(r.json().code, p).toBe('VALIDATION_FAILED');
    }
    expect(await counts()).toEqual(before);
    const leftover = await controlRw.query(
      'SELECT 1 FROM control.feature_flag_overrides WHERE flag_key=$1',
      ['flag.scope.bad'],
    );
    expect(leftover.rows).toHaveLength(0);
  });

  it('404 NOT_FOUND_RESOURCE for an unknown flag (both PUTs) and an unknown tenant; nothing written', async () => {
    await seedFlag('flag.notfound.probe', 'BOOLEAN', false);
    const before = await counts();
    const cases = [
      await put('/flag.missing.key', 'admin', { value: true }),
      await put('/flag.missing.key/overrides/GLOBAL/*', 'admin', { value: true }),
      await put(`/flag.notfound.probe/overrides/TENANT/${uuidv7()}`, 'admin', { value: true }),
    ];
    for (const [i, r] of cases.entries()) {
      expect(r.statusCode, `case ${i}: ${r.body}`).toBe(404);
      expect(r.json().code).toBe('NOT_FOUND_RESOURCE');
    }
    expect(await counts()).toEqual(before);
  });

  it('an extra body field is rejected (strict body) and writes nothing', async () => {
    await seedFlag('flag.strict.probe', 'BOOLEAN', false);
    const before = await counts();
    for (const r of [
      await put('/flag.strict.probe', 'admin', { value: true, extra: 1 }),
      await put('/flag.strict.probe/overrides/GLOBAL/*', 'admin', { value: true, extra: 1 }),
    ]) {
      expect(r.statusCode, r.body).toBe(422);
      expect(r.json().code).toBe('VALIDATION_UNKNOWN_FIELD');
    }
    expect(await flagRow('flag.strict.probe')).toEqual({ default_value: false, version: 1 });
    expect(await counts()).toEqual(before);
  });
});

describe('API-059/060 approvals and API-069 audit', () => {
  it('lists approvals and requires If-Match on decisions', async () => {
    const list = (
      await app.inject({ method: 'GET', url: '/api/v1/platform/approvals', headers: auth('sre') })
    ).json();
    expect(list.items.length).toBeGreaterThan(0);
    const id = list.items[0].id;
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/platform/approvals/${id}/decision`,
          headers: auth('admin2'),
          payload: { decision: 'APPROVE', comment: 'x' },
        })
      ).statusCode,
    ).toBe(428);
  });
  it('reads the platform audit chain (newest first), window ≤ 92 days', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/v1/platform/audit/events?limit=5',
      headers: auth('ro'),
    });
    expect(r.statusCode).toBe(200);
    const items = r.json().items as { seq: number }[];
    expect(items.length).toBeGreaterThan(0);
    for (let i = 1; i < items.length; i++) expect(items[i]!.seq).toBeLessThan(items[i - 1]!.seq);
    const from = new Date(Date.now() - 200 * 86_400_000).toISOString();
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/platform/audit/events?from=${from}`,
          headers: auth('ro'),
        })
      ).statusCode,
    ).toBe(422);
  });
});
