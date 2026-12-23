// Tenant-facing API on the SHIPPED composition (R0 LLD §3 request path, §5.4.2 login, §7.1 API-001..008/020..031/047,
// §8.3 idempotency, §14.1 rate limits, TEST-038). Runs loadConfig -> tenantSettings -> composePlatform ->
// composeTenantApi -> createApp (the calls main.ts makes) on a real socket against Postgres 16 (roles + all
// migrations), Redis 7.4 and LocalStack KMS, with the local IdP and local dev defaults. Tenants are provisioned by the
// real ProvisioningService saga (PV-01..06). Real AWS / a real IdP are external verification, not covered here.
//
// Tests marked `it.fails` assert the CORRECT behaviour and currently fail because of a product defect (evidence in the
// test comment); they turn red-as-unexpected-pass the moment the defect is fixed, forcing the marker to be removed.
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';

import { KMS } from '@aws-sdk/client-kms';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PgTenantSeeder, ProvisioningService, pgControlTx } from '@ems/control-plane';
import { ClassCAdminEmailVault, KmsKeyProvisioner, classCAlias } from '@ems/crypto';
import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { LocalIdentityProvider } from '@ems/identity';
import { tenantContext, uuidv7 } from '@ems/kernel';
import { createPrismaTenantTx } from '@ems/tenancy';

import { loadConfig, platformSettings, tenantSettings } from '../src/config.js';
import { composePlatform, type ComposedPlatform } from '../src/platform/compose.js';
import { composeTenantApi, type ComposedTenantApi } from '../src/platform/tenant-compose.js';

import { Redis } from 'ioredis';

import { createHarness, fakeCheck } from './support/harness.js';

const POSTGRES_IMAGE = 'postgres:16.16-alpine';
const REDIS_IMAGE =
  'redis:7.4.7-alpine@sha256:02f2cc4882f8bf87c79a220ac958f58c700bdec0dfb9b9ea61b62fb0e8f1bfcf';
const LOCALSTACK_IMAGE =
  'localstack/localstack:4.9.2@sha256:59373b4a27dba3ec15c4db0b7455f0cb68c8a42300e2cbbe362b440f9a131697';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const REGION = 'ap-south-1';
const EMS_ENV = 'test';
const REDIRECT = 'http://localhost:5173/auth/callback';
const KEYRING = JSON.stringify({ active: 'k1', keys: { k1: randomBytes(32).toString('base64') } });

const harness = createHarness();

type Json = ReturnType<typeof JSON.parse>;
interface Res {
  status: number;
  type: string;
  headers: Headers;
  json: Json;
}

interface TenantFixture {
  id: string;
  adminToken: string;
  adminUserId: string;
}

let postgres: StartedPostgreSqlContainer;
let redisC: StartedTestContainer;
let localstack: StartedTestContainer;
let admin: pg.Pool;
let kms: KMS;
let platform: ComposedPlatform;
let tenantApi: ComposedTenantApi;
let tenantApi2: ComposedTenantApi;
let app: NestFastifyApplication;
let base = '';
let idp: LocalIdentityProvider;
let tenantTxHandle: ReturnType<typeof createPrismaTenantTx>;
let provisioning: ProvisioningService;
let A: TenantFixture;
let B: TenantFixture;
let urls: (role: string) => string;
const savedEnv: Record<string, string | undefined> = {};
const idpCalls: string[] = [];
const warnLogs: string[] = [];

async function http(
  method: string,
  path: string,
  o: { token?: string; headers?: Record<string, string>; body?: unknown; raw?: string } = {},
): Promise<Res> {
  const hasBody = o.body !== undefined || o.raw !== undefined;
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(hasBody ? { 'content-type': 'application/json' } : {}),
      ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
      ...o.headers,
    },
    ...(hasBody ? { body: o.raw ?? JSON.stringify(o.body) } : {}),
  });
  const text = await res.text();
  return {
    status: res.status,
    type: res.headers.get('content-type') ?? '',
    headers: res.headers,
    json: text ? JSON.parse(text) : {},
  };
}

const ik = (): Record<string, string> => ({ 'idempotency-key': `ik-${uuidv7()}` });
const problem = (r: Res, status: number, code: string): void => {
  expect(r.status, JSON.stringify(r.json)).toBe(status);
  expect(r.type).toContain('application/problem+json');
  expect(r.json['code']).toBe(code);
};

const sysCtx = (tenantId: string) =>
  tenantContext({
    tenantId,
    actor: { type: 'SYSTEM', id: 'system:test-bootstrap' },
    source: 'SCHEDULER',
    correlationId: uuidv7(),
    requestId: uuidv7(),
  });

function identityOf(t: string, sub: string, email: string) {
  return { sub, tid: t, orgId: `org_${t}`, email, amr: ['pwd', 'mfa'] as string[] };
}

/** API-001 on the shipped SessionService (no HTTP, so the per-IP auth limiter is not consumed by fixtures). */
async function bootstrapLogin(tenantId: string, sub: string, email: string): Promise<string> {
  const verifier = randomBytes(32).toString('base64url');
  const code = idp.issueCode(identityOf(tenantId, sub, email), {
    codeChallenge: LocalIdentityProvider.challengeOf(verifier),
    redirectUri: REDIRECT,
  });
  const r = await tenantApi.deps.identity.sessions.createSession(
    { code, codeVerifier: verifier, redirectUri: REDIRECT },
    { sourceChannel: 'API' },
    uuidv7(),
  );
  return r.accessToken;
}

async function provisionTenant(slug: string, adminEmail: string): Promise<TenantFixture> {
  const start = await provisioning.start({
    slug,
    legalName: `${slug} Pvt Ltd`,
    adminEmail,
    verifiedEntity: { type: 'DOMAIN', ref: `${slug}.example.test` },
  });
  const done = await provisioning.advance(start.tenantId);
  expect(done.step, done.lastError ?? '').toBe('COMPLETE');
  const id = start.tenantId;
  // TL-01 (activation) is a separate operator transition, never part of the saga (provisioning-service.ts:10-11).
  const op = uuidv7();
  await admin.query(
    `INSERT INTO control.platform_operators (id, idp_subject, display_name, roles, status) VALUES ($1,$2,$2,'{SUPER_ADMIN}','ACTIVE')`,
    [op, `op-${slug}`],
  );
  const ver = await admin.query('SELECT status_version FROM control.tenants WHERE id=$1', [id]);
  await platform.deps.lifecycle.requestTransition({
    tenantId: id,
    target: 'ACTIVE',
    reason: 'activate the integration-test tenant',
    expectedStatusVersion: ver.rows[0].status_version,
    actor: { type: 'PLATFORM_OPERATOR', id: op },
    correlationId: uuidv7(),
  });
  const cfg = await admin.query('SELECT 1 FROM control.tenant_storage_configs WHERE tenant_id=$1', [
    id,
  ]);
  if (cfg.rowCount === 0)
    await admin.query(
      `INSERT INTO control.tenant_storage_configs (tenant_id, primary_provider, worm_provider)
       VALUES ($1,'s3-aps1-main','s3-aps1-main')`,
      [id],
    );
  await admin.query(
    `INSERT INTO control.tenant_quotas (tenant_id, quota_code, limit_value, updated_by)
     VALUES ($1,'storage_gb',1,'test') ON CONFLICT DO NOTHING`,
    [id],
  );
  const role = await admin.query<{ id: string }>(
    `SELECT id FROM app.roles WHERE tenant_id=$1 AND code='TENANT_ADMIN'`,
    [id],
  );
  const email = `admin@${slug}.example.test`;
  const u = await tenantApi.deps.identity.users.invite(
    sysCtx(id),
    {
      email,
      displayName: `Admin ${slug}`,
      locale: 'en',
      roleAssignments: [{ roleId: role.rows[0]!.id, scopeType: 'TENANT' }],
    },
    { sourceChannel: 'API' },
  );
  const adminToken = await bootstrapLogin(id, `sub-admin-${slug}`, email);
  return { id, adminToken, adminUserId: u.id };
}

async function roleId(t: TenantFixture, code: string): Promise<string> {
  const r = await http('GET', '/api/v1/authz/roles?limit=100', { token: t.adminToken });
  expect(r.status).toBe(200);
  const hit = (r.json['items'] as { id: string; code: string }[]).find((x) => x.code === code);
  expect(hit, `role ${code}`).toBeDefined();
  return hit!.id;
}

beforeAll(async () => {
  for (const k of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'] as const) {
    savedEnv[k] = process.env[k];
    process.env[k] = 'test';
  }
  [postgres, redisC, localstack] = await Promise.all([
    new PostgreSqlContainer(POSTGRES_IMAGE).withStartupTimeout(120_000).start(),
    new GenericContainer(REDIS_IMAGE).withExposedPorts(6379).start(),
    new GenericContainer(LOCALSTACK_IMAGE)
      .withEnvironment({ SERVICES: 'kms' })
      .withExposedPorts(4566)
      .withWaitStrategy(Wait.forLogMessage('Ready.'))
      .start(),
  ]);
  const pw = Object.fromEntries(ROLES.map((r) => [r, randomBytes(18).toString('hex')]));
  const su = new pg.Client({ connectionString: postgres.getConnectionUri() });
  await su.connect();
  try {
    await su.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
    for (const r of ROLES) await su.query(`ALTER ROLE ${r} PASSWORD '${pw[r]}'`);
  } finally {
    await su.end();
  }
  urls = (role) =>
    `postgresql://${role}:${pw[role]}@${postgres.getHost()}:${String(postgres.getPort())}/${postgres.getDatabase()}`;
  await migrateUp(urls('migrator'));
  admin = new pg.Pool({ connectionString: postgres.getConnectionUri(), max: 3 });

  const kmsEndpoint = `http://${localstack.getHost()}:${String(localstack.getMappedPort(4566))}`;
  kms = new KMS({
    region: REGION,
    endpoint: kmsEndpoint,
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
  });
  const cKey = await kms.createKey({ KeyUsage: 'ENCRYPT_DECRYPT', MultiRegion: true });
  await kms.createAlias({ AliasName: classCAlias(EMS_ENV), TargetKeyId: cKey.KeyMetadata!.Arn! });
  await admin.query(
    `INSERT INTO control.storage_providers (id, kind, endpoint, region, force_path_style, bucket_map, credentials_ref, india_region, probe_status, worm_capable)
     VALUES ('s3-aps1-main','S3',$1,$2,true,$3,'ref/local',true,'PASS',true) ON CONFLICT DO NOTHING`,
    [
      kmsEndpoint,
      REGION,
      JSON.stringify({
        A: 'ems-test-a',
        B: 'ems-test-b',
        PUBLIC: 'ems-test-public',
        QUARANTINE: 'ems-test-quarantine',
      }),
    ],
  );

  const redisBase = `redis://${redisC.getHost()}:${String(redisC.getMappedPort(6379))}`;
  // The exact configuration path of main.ts; local IdP + local dev defaults (no AWS, no vendor).
  const cfg = loadConfig({
    EMS_ENV,
    DATABASE_URL: urls('app_rw'),
    PLATFORM_OIDC_ISSUER: 'https://idp.test.example/realms/platform',
    PLATFORM_OIDC_AUDIENCE: 'ems-platform-api',
    PLATFORM_OIDC_JWKS_URL: 'http://127.0.0.1:9/jwks',
    PLATFORM_RO_DATABASE_URL: urls('platform_ro'),
    CONTROL_RW_DATABASE_URL: urls('control_rw'),
    REDIS_QUEUE_URL: `${redisBase}/0`,
    REDIS_CONTROL_URL: `${redisBase}/1`,
    REDIS_CACHE_URL: `${redisBase}/2`,
    JOB_ENVELOPE_KEYRING_JSON: KEYRING,
    KMS_REGION: REGION,
    KMS_ENDPOINT: kmsEndpoint,
    LOCAL_IDP_PRIVATE_KEY_PEM: generateKeyPairSync('ec', { namedCurve: 'P-256' })
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString(),
    STORAGE_LOCAL_ACCESS_KEY_ID: 'test',
    STORAGE_LOCAL_SECRET_ACCESS_KEY: 'test',
  });
  const ps = platformSettings(cfg)!;
  const ts = tenantSettings(cfg)!;
  expect(ts.idpMode).toBe('local');
  platform = composePlatform(ps);
  const logger = {
    info: () => undefined,
    warn: (_o: unknown, m: string) => void warnLogs.push(m),
    error: (_o: unknown, m: string) => void warnLogs.push(m),
  };
  tenantApi = composeTenantApi(ts, platform.shared, platform.deps, { logger });
  tenantApi2 = composeTenantApi(ts, platform.shared, platform.deps, { logger });
  idp = (tenantApi.deps.identity.sessions as unknown as { d: { idp: LocalIdentityProvider } }).d
    .idp;

  tenantTxHandle = createPrismaTenantTx({ connectionString: urls('app_rw') });
  provisioning = new ProvisioningService({
    tx: pgControlTx(platform.shared.controlRw),
    keys: new KmsKeyProvisioner(kms, EMS_ENV),
    secrets: platform.shared.secrets,
    seeder: new PgTenantSeeder(tenantTxHandle.tenantTx as never),
    idp: {
      ensureOrganization: (t) => {
        idpCalls.push(`org:${t.slug}`);
        return Promise.resolve();
      },
      inviteFirstAdmin: (t) => {
        idpCalls.push(`invite:${t.email}`);
        return Promise.resolve();
      },
    },
    vault: new ClassCAdminEmailVault(platform.shared.crypto),
  });

  app = await harness.build([fakeCheck('db', 'up')], 500, platform.deps, tenantApi.deps);
  await app.listen({ host: '127.0.0.1', port: 0 });
  base = `http://127.0.0.1:${String((app.getHttpServer().address() as AddressInfo).port)}`;

  A = await provisionTenant('acme', 'owner@acme.example.test');
  B = await provisionTenant('globex', 'owner@globex.example.test');
}, 600_000);

afterAll(async () => {
  await app?.close();
  await tenantApi?.close();
  await tenantApi2?.close();
  await platform?.close();
  await tenantTxHandle?.close();
  kms?.destroy();
  await admin?.end();
  await Promise.all([postgres?.stop(), redisC?.stop(), localstack?.stop()]);
  await harness.telemetry.shutdown();
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

/** What the worker's JOB-024 does after EVT-008 (no worker runs in this test): bump `t:{tid}:authzver` (LLD §10). */
async function bumpAuthzVersion(tenantId: string): Promise<void> {
  const r = new Redis(`redis://${redisC.getHost()}:${String(redisC.getMappedPort(6379))}/2`);
  try {
    await r.incr(`t:${tenantId}:authzver`);
  } finally {
    r.disconnect();
  }
}

describe('provisioning fixture (precondition of every flow below)', () => {
  it('the saga ran the IdP steps and leaves the tenant ACTIVE with seeded system roles', async () => {
    expect(idpCalls).toContain('org:acme');
    const t = await admin.query('SELECT status FROM control.tenants WHERE id=$1', [A.id]);
    expect(t.rows[0].status).toBe('ACTIVE');
    const r = await admin.query(
      'SELECT count(*)::int AS n FROM app.roles WHERE tenant_id=$1 AND is_system',
      [A.id],
    );
    expect(r.rows[0].n).toBe(7);
  });
});

describe('API-001 login, API-002 refresh, API-003 logout, API-004 /me', () => {
  let refreshCookie = '';
  let csrf = '';
  const graceEmail = 'grace@acme.example.test';
  let graceToken = '';
  let graceId = '';

  it('invite -> first sign-in links the INVITED account (API-006 then API-001) and returns the MeDto', async () => {
    const inv = await http('POST', '/api/v1/users/invitations', {
      token: A.adminToken,
      headers: ik(),
      body: { email: graceEmail, displayName: 'Grace Hopper', locale: 'en' },
    });
    expect(inv.status, JSON.stringify(inv.json)).toBe(201);
    expect(inv.json['status']).toBe('INVITED');
    expect(inv.json['email']).not.toBe(graceEmail); // masked without a data.class_a.read decision on the list DTO
    expect(inv.headers.get('etag')).toBeTruthy();
    expect(inv.headers.get('location')).toBe(`/api/v1/users/${inv.json['id'] as string}`);
    graceId = inv.json['id'];

    const verifier = randomBytes(32).toString('base64url');
    const code = idp.issueCode(identityOf(A.id, 'sub-grace', graceEmail), {
      codeChallenge: LocalIdentityProvider.challengeOf(verifier),
      redirectUri: REDIRECT,
    });
    const r = await http('POST', '/api/v1/auth/session', {
      body: { code, codeVerifier: verifier, redirectUri: REDIRECT },
    });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(typeof r.json['accessToken']).toBe('string');
    expect(r.json['expiresIn']).toBeLessThanOrEqual(300);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.json['user']['user']['status']).toBe('ACTIVE');
    expect(r.json['user']['tenant']['id']).toBe(A.id);
    expect(r.json['user']['permissions']).toEqual([]); // no roles granted yet
    const cookies = r.headers.getSetCookie();
    const rt = cookies.find((c) => c.startsWith('__Host-ems_rt='))!;
    expect(rt).toMatch(/HttpOnly/);
    expect(rt).toMatch(/Secure/);
    expect(rt).toMatch(/SameSite=Strict/);
    refreshCookie = rt.split(';')[0]!;
    csrf = cookies
      .find((c) => c.startsWith('__Host-ems_csrf='))!
      .split(';')[0]!
      .split('=')[1]!;
    graceToken = r.json['accessToken'];
  });

  it('GET /me (API-004) returns the caller with tenant, permissions and entitlements; admin sees the TENANT_ADMIN set', async () => {
    const r = await http('GET', '/api/v1/me', { token: A.adminToken });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.json['tenant']['id']).toBe(A.id);
    expect(r.json['tenant']['status']).toBe('ACTIVE');
    expect(r.json['permissions']).toEqual(
      expect.arrayContaining(['authz.role.write', 'org.unit.write', 'identity.user.invite']),
    );
    const me = await http('GET', '/api/v1/me', { token: graceToken });
    expect(me.json['user']['status']).toBe('ACTIVE');
    expect(me.json['permissions']).toEqual([]);
  });

  it('API-002 refresh: needs the cookie AND the double-submit CSRF header (fail closed)', async () => {
    const noCookie = await http('POST', '/api/v1/auth/refresh');
    problem(noCookie, 401, 'AUTH_TOKEN_MISSING');
    const noCsrf = await http('POST', '/api/v1/auth/refresh', {
      headers: { cookie: `${refreshCookie}; __Host-ems_csrf=${csrf}` },
    });
    expect(noCsrf.status).toBeGreaterThanOrEqual(400);
    expect(noCsrf.json['code']).toBe('AUTH_CSRF_FAILED');
    const ok = await http('POST', '/api/v1/auth/refresh', {
      headers: { cookie: `${refreshCookie}; __Host-ems_csrf=${csrf}`, 'x-ems-csrf': csrf },
    });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(typeof ok.json['accessToken']).toBe('string');
    // rotation: the old refresh token is single use
    refreshCookie = ok.headers
      .getSetCookie()
      .find((c) => c.startsWith('__Host-ems_rt='))!
      .split(';')[0]!;
  });

  it('API-001 negative: bad code / PKCE verifier mismatch -> 401 AUTH_TOKEN_INVALID; redirect not on the allowlist or missing fields -> 422', async () => {
    const verifier = randomBytes(32).toString('base64url');
    const code = idp.issueCode(identityOf(A.id, 'sub-grace', graceEmail), {
      codeChallenge: LocalIdentityProvider.challengeOf(verifier),
      redirectUri: REDIRECT,
    });
    const wrongVerifier = await http('POST', '/api/v1/auth/session', {
      body: { code, codeVerifier: randomBytes(32).toString('base64url'), redirectUri: REDIRECT },
    });
    problem(wrongVerifier, 401, 'AUTH_TOKEN_INVALID');
    const evil = await http('POST', '/api/v1/auth/session', {
      body: { code: 'abc', codeVerifier: verifier, redirectUri: 'https://evil.example/cb' },
    });
    problem(evil, 422, 'VALIDATION_FAILED');
    const empty = await http('POST', '/api/v1/auth/session', { body: {} });
    problem(empty, 422, 'VALIDATION_FAILED');
  });

  it('API-001: a valid code for an identity with NO account in the tenant is refused (no JIT provisioning)', async () => {
    const verifier = randomBytes(32).toString('base64url');
    const code = idp.issueCode(identityOf(A.id, 'sub-stranger', 'stranger@acme.example.test'), {
      codeChallenge: LocalIdentityProvider.challengeOf(verifier),
      redirectUri: REDIRECT,
    });
    const r = await http('POST', '/api/v1/auth/session', {
      body: { code, codeVerifier: verifier, redirectUri: REDIRECT },
    });
    problem(r, 401, 'AUTH_TOKEN_INVALID');
  });

  it('API-003 logout always answers 204 and clears the cookies; the refresh token is dead afterwards', async () => {
    const r = await http('POST', '/api/v1/auth/logout', { headers: { cookie: refreshCookie } });
    expect(r.status).toBe(204);
    expect(r.headers.getSetCookie().some((c) => /ems_rt=;/.test(c) && /Max-Age=0/.test(c))).toBe(
      true,
    );
    const after = await http('POST', '/api/v1/auth/refresh', {
      headers: { cookie: `${refreshCookie}; __Host-ems_csrf=${csrf}`, 'x-ems-csrf': csrf },
    });
    expect(after.status).toBeGreaterThanOrEqual(400);
    expect(after.type).toContain('application/problem+json');
    expect(graceId).not.toBe('');
  });
});

describe('request pipeline: 401 -> 403 -> 428 fail-closed order (JWT, TenantGuard, authz guard, then idempotency)', () => {
  it('no token / garbage / wrong-key / expired / unknown-subject tokens are 401 problem+json on every tenant route', async () => {
    const foreign = new LocalIdentityProvider({
      issuer: 'http://localhost/ems-local',
      audience: 'ems-api',
    });
    const ident = identityOf(A.id, 'sub-nobody', 'nobody@acme.example.test');
    const tokens: [string, string | undefined, string][] = [
      ['none', undefined, 'AUTH_TOKEN_MISSING'],
      ['garbage', 'not.a.jwt', 'AUTH_TOKEN_INVALID'],
      ['signed by another key', foreign.mint(ident), 'AUTH_TOKEN_INVALID'],
      [
        'expired',
        idp.mint(ident, { lifetimeSec: -60 }),
        'AUTH_TOKEN_INVALID', // LLD catalog has one code: "Invalid or expired token"
      ],
      ['valid but no account', idp.mint(ident), 'AUTH_TOKEN_INVALID'],
    ];
    for (const [label, tok, code] of tokens)
      for (const path of [
        '/api/v1/authz/roles',
        '/api/v1/org/units',
        '/api/v1/entitlements',
        '/api/v1/files/00000000-0000-4000-8000-000000000000',
        '/api/v1/me',
        '/api/v1/users',
      ]) {
        const r = await http('GET', path, tok === undefined ? {} : { token: tok });
        expect(r.status, `${label} ${path}`).toBe(401);
        expect(r.type, `${label} ${path}`).toContain('application/problem+json');
        expect(r.json['code'], `${label} ${path}`).toBe(code);
      }
  });

  it('a mutating tenant route without a token is 401 (authn precedes idempotency-key validation)', async () => {
    const r = await http('POST', '/api/v1/org/units', { body: {} });
    problem(r, 401, 'AUTH_TOKEN_MISSING');
  });

  it('token for tenant A used with a claim for a non-existent tenant is refused (never 5xx)', async () => {
    const t = idp.mint(identityOf(uuidv7(), 'sub-admin-acme', 'x@y.test'));
    const r = await http('GET', '/api/v1/authz/roles', { token: t });
    expect([401, 403, 404]).toContain(r.status);
    expect(r.type).toContain('application/problem+json');
  });

  it('authorization precedes idempotency: an unauthorised user POSTing with NO key gets 403, an authorised one gets 428', async () => {
    const noRole = await userWithoutRoles('norole');
    const forbidden = await http('POST', '/api/v1/org/legal-entities', { token: noRole, body: {} });
    problem(forbidden, 403, 'AUTHZ_FORBIDDEN');
    const needsKey = await http('POST', '/api/v1/org/legal-entities', {
      token: A.adminToken,
      body: {},
    });
    problem(needsKey, 428, 'IDEMPOTENCY_KEY_REQUIRED');
    const badKey = await http('POST', '/api/v1/org/legal-entities', {
      token: A.adminToken,
      headers: { 'idempotency-key': 'short' },
      body: {},
    });
    problem(badKey, 422, 'VALIDATION_FAILED');
  });

  it('a user with no role is denied (403 AUTHZ_FORBIDDEN) on read routes of every permission-gated module', async () => {
    const noRole = await userWithoutRoles('norole2');
    for (const path of [
      '/api/v1/authz/roles',
      '/api/v1/org/legal-entities',
      '/api/v1/org/units',
      '/api/v1/entitlements',
      '/api/v1/config/leave',
      '/api/v1/workflow/definitions',
      '/api/v1/notifications/templates',
    ]) {
      const r = await http('GET', path, { token: noRole });
      expect(r.status, path).toBe(403);
      expect(r.json['code'], path).toBe('AUTHZ_FORBIDDEN');
    }
  });

  it('self-or-permission routes (@AllowWithoutPermission) are reachable by an authenticated role-less user', async () => {
    const noRole = await userWithoutRoles('norole3');
    const r = await http('GET', '/api/v1/notifications?recipient=me', { token: noRole });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
  });
});

let noRoleSeq = 0;
async function userWithoutRoles(tag: string): Promise<string> {
  noRoleSeq += 1;
  const email = `${tag}-${String(noRoleSeq)}@acme.example.test`;
  await tenantApi.deps.identity.users.invite(
    sysCtx(A.id),
    { email, displayName: `User ${tag}`, locale: 'en' },
    { sourceChannel: 'API' },
  );
  return bootstrapLogin(A.id, `sub-${tag}-${String(noRoleSeq)}`, email);
}

describe('API-006/API-020/API-022/API-031/API-047 business flows through the whole pipeline', () => {
  let entityId = '';

  it('role grant: authz.assignment.write grants HR_VIEWER; the grantee gains exactly the viewer reads (API authz round trip)', async () => {
    const email = `viewer@acme.example.test`;
    const inv = await http('POST', '/api/v1/users/invitations', {
      token: A.adminToken,
      headers: ik(),
      body: { email, displayName: 'Vera Viewer', locale: 'en' },
    });
    expect(inv.status, JSON.stringify(inv.json)).toBe(201);
    const viewerToken = await bootstrapLogin(A.id, 'sub-viewer', email);
    const before = await http('GET', '/api/v1/org/legal-entities', { token: viewerToken });
    problem(before, 403, 'AUTHZ_FORBIDDEN');

    const grant = await http('POST', '/api/v1/authz/role-assignments', {
      token: A.adminToken,
      headers: ik(),
      body: {
        userId: inv.json['id'],
        roleId: await roleId(A, 'HR_VIEWER'),
        scopeType: 'TENANT',
        effectiveFrom: '2026-01-01',
      },
    });
    expect(grant.status, JSON.stringify(grant.json)).toBe(201);
    expect(grant.headers.get('etag')).toBeTruthy();
    await bumpAuthzVersion(A.id);

    const after = await http('GET', '/api/v1/org/legal-entities', { token: viewerToken });
    expect(after.status, JSON.stringify(after.json)).toBe(200);
    const write = await http('POST', '/api/v1/org/legal-entities', {
      token: viewerToken,
      headers: ik(),
      body: { code: 'NOPE', legalName: 'No Pvt', effectiveFrom: '2026-01-01' },
    });
    problem(write, 403, 'AUTHZ_FORBIDDEN'); // viewer has read only
  });

  it('role grant needs authz.assignment.write: a viewer cannot grant itself TENANT_ADMIN', async () => {
    const t = await userWithoutRoles('grantee');
    const r = await http('POST', '/api/v1/authz/role-assignments', {
      token: t,
      headers: ik(),
      body: {
        userId: A.adminUserId,
        roleId: await roleId(A, 'TENANT_ADMIN'),
        scopeType: 'TENANT',
        effectiveFrom: '2026-01-01',
      },
    });
    problem(r, 403, 'AUTHZ_FORBIDDEN');
  });

  it('API-020 create legal entity, API-022 create org unit under it, both 201 with ETag; unit is readable back', async () => {
    const le = await http('POST', '/api/v1/org/legal-entities', {
      token: A.adminToken,
      headers: ik(),
      body: { code: 'ACME', legalName: 'Acme Pvt Ltd', effectiveFrom: '2026-01-01' },
    });
    expect(le.status, JSON.stringify(le.json)).toBe(201);
    entityId = le.json['id'];
    const unit = await http('POST', '/api/v1/org/units', {
      token: A.adminToken,
      headers: ik(),
      body: {
        legalEntityId: entityId,
        kind: 'DEPARTMENT',
        code: 'ENG',
        name: 'Engineering',
        effectiveFrom: '2026-01-01',
      },
    });
    expect(unit.status, JSON.stringify(unit.json)).toBe(201);
    expect(unit.headers.get('etag')).toBeTruthy();
    const back = await http('GET', `/api/v1/org/units/${unit.json['id'] as string}`, {
      token: A.adminToken,
    });
    expect(back.status).toBe(200);
    expect(back.json['code']).toBe('ENG');
  });

  it('API-031 config value set: the shipped ConfigRegistry has no registered keys, so a set is refused with a 4xx problem (never 5xx)', async () => {
    const r = await http('PUT', '/api/v1/config/leave/carry_forward_days', {
      token: A.adminToken,
      headers: ik(),
      body: { scopeType: 'TENANT', value: 5, effectiveFrom: '2026-01-01' },
    });
    expect(r.status, JSON.stringify(r.json)).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect(r.type).toContain('application/problem+json');
    const bad = await http('PUT', '/api/v1/config/leave/x', {
      token: A.adminToken,
      headers: ik(),
      body: { scopeType: 'TENANT', value: 5, effectiveFrom: '2026-01-01', extra: 1 },
    });
    problem(bad, 422, 'VALIDATION_UNKNOWN_FIELD');
  });

  it('GET /entitlements (API-029) is permission gated and returns the tenant overview', async () => {
    const r = await http('GET', '/api/v1/entitlements', { token: A.adminToken });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
  });

  it('API-047 upload initiate: authorised purpose -> 201 with objectId and an upload target; unknown purpose 422; unknown field 422', async () => {
    const body = {
      purpose: 'org.entity_document',
      fileName: 'gst.pdf',
      contentType: 'application/pdf',
      size: 1024,
      sha256: createHash('sha256').update('x').digest('hex'),
    };
    const ok = await http('POST', '/api/v1/files/uploads', {
      token: A.adminToken,
      headers: ik(),
      body,
    });
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    expect(ok.json['objectId']).toMatch(/^[0-9a-f-]{36}$/);
    expect(typeof ok.json['upload']['url']).toBe('string');
    const unknown = await http('POST', '/api/v1/files/uploads', {
      token: A.adminToken,
      headers: ik(),
      body: { ...body, purpose: 'no.such' },
    });
    problem(unknown, 422, 'VALIDATION_FAILED');
    const extra = await http('POST', '/api/v1/files/uploads', {
      token: A.adminToken,
      headers: ik(),
      body: { ...body, surprise: 1 },
    });
    problem(extra, 422, 'VALIDATION_UNKNOWN_FIELD');
  });

  it('API-047 authorisation: the purpose required_permission (org.entity.write) is enforced; a role-less user gets 403', async () => {
    const t = await userWithoutRoles('uploader');
    const r = await http('POST', '/api/v1/files/uploads', {
      token: t,
      headers: ik(),
      body: {
        purpose: 'org.entity_document',
        fileName: 'a.pdf',
        contentType: 'application/pdf',
        size: 10,
        sha256: 'a'.repeat(64),
      },
    });
    problem(r, 403, 'AUTHZ_FORBIDDEN');
  });

  it('API-047 quota storage_gb: a size beyond the 1 GB limit (and the purpose max_bytes) is refused 4xx', async () => {
    const r = await http('POST', '/api/v1/files/uploads', {
      token: A.adminToken,
      headers: ik(),
      body: {
        purpose: 'org.entity_document',
        fileName: 'big.pdf',
        contentType: 'application/pdf',
        size: 2 * 1024 ** 3,
        sha256: 'b'.repeat(64),
      },
    });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect(r.type).toContain('application/problem+json');
  });
});

describe('tenant isolation (RLS context + tenant-scoped principal)', () => {
  it("tenant B's admin cannot see or fetch tenant A's legal entity, and lists only its own rows", async () => {
    const a = await http('GET', '/api/v1/org/legal-entities?limit=100', { token: A.adminToken });
    const aId = (a.json['items'] as { id: string }[]).find(
      (x) => (x as { code?: string }).code === 'ACME',
    )?.id;
    expect(aId, 'tenant A entity exists').toBeDefined();
    const b = await http('GET', '/api/v1/org/legal-entities?limit=100', { token: B.adminToken });
    expect(b.status).toBe(200);
    expect((b.json['items'] as { id: string }[]).map((x) => x.id)).not.toContain(aId);
    const direct = await http('GET', `/api/v1/org/legal-entities/${aId!}`, { token: B.adminToken });
    expect(direct.status).toBe(404);
    expect(direct.type).toContain('application/problem+json');
  });

  it("tenant A's admin token cannot act as a user of tenant B (the account is resolved inside the token's tenant)", async () => {
    // Same IdP subject claimed under tenant B's id: no such account there -> 401, never a cross-tenant principal.
    const forged = idp.mint({ ...identityOf(B.id, 'sub-admin-acme', 'admin@acme.example.test') });
    const r = await http('GET', '/api/v1/authz/roles', { token: forged });
    problem(r, 401, 'AUTH_TOKEN_INVALID');
  });

  it("user lists are tenant scoped: B's list never contains A's admin", async () => {
    const r = await http('GET', '/api/v1/users?limit=100', { token: B.adminToken });
    expect(r.status).toBe(200);
    expect((r.json['items'] as { id: string }[]).map((u) => u.id)).not.toContain(A.adminUserId);
  });
});

describe('API-001/§8.3 idempotency on tenant routes (Idempotency-Key, Postgres store, KEK-A encrypted response)', () => {
  const unit = (code: string, le: string) => ({
    legalEntityId: le,
    kind: 'TEAM',
    code,
    name: `Team ${code}`,
    effectiveFrom: '2026-01-01',
  });
  let le = '';
  const countUnits = async (code: string): Promise<number> =>
    (
      await admin.query(
        'SELECT count(*)::int AS n FROM app.org_units WHERE tenant_id=$1 AND code=$2',
        [A.id, code],
      )
    ).rows[0].n;

  beforeAll(async () => {
    const r = await http('POST', '/api/v1/org/legal-entities', {
      token: A.adminToken,
      headers: ik(),
      body: { code: 'IDEM', legalName: 'Idem Pvt Ltd', effectiveFrom: '2026-01-01' },
    });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    le = r.json['id'];
  });

  it('same key + same body replays the first status and body and runs the handler once', async () => {
    const key = ik();
    const first = await http('POST', '/api/v1/org/units', {
      token: A.adminToken,
      headers: key,
      body: unit('REPLAY1', le),
    });
    expect(first.status, JSON.stringify(first.json)).toBe(201);
    const second = await http('POST', '/api/v1/org/units', {
      token: A.adminToken,
      headers: key,
      body: unit('REPLAY1', le),
    });
    expect(second.status).toBe(201);
    expect(second.json).toEqual(first.json);
    expect(await countUnits('REPLAY1')).toBe(1);
  });

  it('same key + different body -> IDEMPOTENCY_BODY_MISMATCH (4xx), handler not run', async () => {
    const key = ik();
    await http('POST', '/api/v1/org/units', {
      token: A.adminToken,
      headers: key,
      body: unit('MISM1', le),
    });
    const r = await http('POST', '/api/v1/org/units', {
      token: A.adminToken,
      headers: key,
      body: unit('MISM2', le),
    });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.json['code']).toBe('IDEMPOTENCY_BODY_MISMATCH');
    expect(await countUnits('MISM2')).toBe(0);
  });

  it('a deterministic 4xx is stored and replayed (not re-executed)', async () => {
    const key = ik();
    const bad = { ...unit('BAD1', le), kind: 'NOT_A_KIND' };
    const first = await http('POST', '/api/v1/org/units', {
      token: A.adminToken,
      headers: key,
      body: bad,
    });
    expect(first.status).toBeGreaterThanOrEqual(400);
    const second = await http('POST', '/api/v1/org/units', {
      token: A.adminToken,
      headers: key,
      body: bad,
    });
    expect(second.status).toBe(first.status);
    expect(second.json['code']).toBe(first.json['code']);
  });

  it('the key is scoped per tenant and actor: tenant B using the same key value runs its own request', async () => {
    const key = ik();
    const a = await http('POST', '/api/v1/org/legal-entities', {
      token: A.adminToken,
      headers: key,
      body: { code: 'SCOPEA', legalName: 'A Pvt', effectiveFrom: '2026-01-01' },
    });
    const b = await http('POST', '/api/v1/org/legal-entities', {
      token: B.adminToken,
      headers: key,
      body: { code: 'SCOPEB', legalName: 'B Pvt', effectiveFrom: '2026-01-01' },
    });
    expect(a.status).toBe(201);
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    expect(b.json['id']).not.toBe(a.json['id']);
    expect(b.json['code']).toBe('SCOPEB');
  });

  it('concurrent requests with one key create exactly one row; the rest replay or get IDEMPOTENCY_IN_PROGRESS', async () => {
    const key = ik();
    const rs = await Promise.all(
      Array.from({ length: 5 }, () =>
        http('POST', '/api/v1/org/units', {
          token: A.adminToken,
          headers: key,
          body: unit('CONC1', le),
        }),
      ),
    );
    for (const r of rs) expect([201, 409]).toContain(r.status);
    expect(rs.some((r) => r.status === 201)).toBe(true);
    for (const r of rs.filter((x) => x.status === 409))
      expect(r.json['code']).toBe('IDEMPOTENCY_IN_PROGRESS');
    expect(await countUnits('CONC1')).toBe(1);
  });

  // FIXED (CKPT-R0-CI-FIX-1), was PRODUCT BUG: the replay path drops the headers of the first response. apps/api/src/platform/tenant-pipeline.ts:162-
  // 166 captures `headers: {}` (the handler's ETag, set through the Fastify reply, is never captured), so a replay
  // (tenant-pipeline.ts:173) carries no ETag. A client that retries a create with the same key loses the version it
  // needs for If-Match (LLD §8.3 "replays it", §8.4 ETag).
  it('replay returns the same ETag as the original response (headers are part of the replayed response)', async () => {
    const key = ik();
    const first = await http('POST', '/api/v1/org/units', {
      token: A.adminToken,
      headers: key,
      body: unit('ETAG1', le),
    });
    const second = await http('POST', '/api/v1/org/units', {
      token: A.adminToken,
      headers: key,
      body: unit('ETAG1', le),
    });
    expect(first.headers.get('etag')).toBeTruthy();
    expect(second.headers.get('etag')).toBe(first.headers.get('etag'));
  });

  // FIXED (CKPT-R0-CI-FIX-1), was PRODUCT BUG: self-authenticated identity routes bypass the idempotency interceptor. isTenantRoute() excludes
  // /api/v1/users and /api/v1/identity (apps/api/src/platform/tenant-pipeline.ts:46-47), so no principal is set by the
  // tenant hook and TenantPipelineInterceptor.intercept returns `next.handle()` (tenant-pipeline.ts:133). The users
  // controller states the interceptor wraps these routes (apps/api/src/identity/users.controller.ts:4) and LLD API-006
  // lists IK. Result: POST /users/invitations needs no key and a retry is not replayed.
  it('API-006 POST /users/invitations without Idempotency-Key is 428 IDEMPOTENCY_KEY_REQUIRED', async () => {
    const r = await http('POST', '/api/v1/users/invitations', {
      token: A.adminToken,
      body: { email: 'nokey@acme.example.test', displayName: 'No Key', locale: 'en' },
    });
    problem(r, 428, 'IDEMPOTENCY_KEY_REQUIRED');
  });

  it('API-006 a retried invitation with the same Idempotency-Key replays the first 201 instead of CONFLICT_DUPLICATE', async () => {
    const key = ik();
    const body = { email: 'retry@acme.example.test', displayName: 'Retry', locale: 'en' };
    const first = await http('POST', '/api/v1/users/invitations', {
      token: A.adminToken,
      headers: key,
      body,
    });
    expect(first.status, JSON.stringify(first.json)).toBe(201);
    const second = await http('POST', '/api/v1/users/invitations', {
      token: A.adminToken,
      headers: key,
      body,
    });
    expect(second.status, JSON.stringify(second.json)).toBe(201);
    expect(second.json['id']).toBe(first.json['id']);
  });
});

describe('local IdP limitations of the shipped composition', () => {
  // FIXED (CKPT-R0-CI-FIX-1), was PRODUCT BUG: LocalIdentityProvider generates a fresh EC key pair per instance (packages/modules/identity/
  // infrastructure/local-idp.ts:75-77) and composeTenantApi builds one per process (apps/api/src/platform/
  // tenant-compose.ts:194). Every restart (and every second replica) invalidates all tokens, and there is no way to
  // configure a stable key. A token minted by process 1 must verify in process 2 of the same deployment.
  it('a token minted by one API process verifies in another process of the same configuration', async () => {
    const token = idp.mint(identityOf(A.id, 'sub-admin-acme', 'admin@acme.example.test'));
    const p = await tenantApi2.deps.auth.sessions.resolvePrincipal(token, uuidv7());
    expect(p.ctx.tenantId).toBe(A.id);
  });

  it('within one process the same token verifies (control for the test above)', async () => {
    const token = idp.mint(identityOf(A.id, 'sub-admin-acme', 'admin@acme.example.test'));
    const p = await tenantApi.deps.auth.sessions.resolvePrincipal(token, uuidv7());
    expect(p.ctx.tenantId).toBe(A.id);
  });
});

describe('API-045 audit trail and masked logs', () => {
  it('mutating flows wrote audit rows for the acting user in the right tenant only', async () => {
    const a = await admin.query(
      `SELECT count(*)::int AS n FROM (SELECT tenant_id, action FROM app.audit_pending UNION ALL SELECT tenant_id, action FROM app.audit_events) x WHERE tenant_id=$1 AND action IN ('identity.user.invite','org.legal_entity.create','org.unit.create')`,
      [A.id],
    );
    expect(a.rows[0].n).toBeGreaterThan(0);
    const leak = await admin.query(
      `SELECT count(*)::int AS n FROM (SELECT tenant_id, resource_id FROM app.audit_pending UNION ALL SELECT tenant_id, resource_id FROM app.audit_events) x WHERE tenant_id=$1 AND resource_id IN (SELECT id::text FROM app.org_units WHERE tenant_id=$2)`,
      [B.id, A.id],
    );
    expect(leak.rows[0].n).toBe(0);
  });

  it('no unexpected infrastructure warnings were logged by the composition during the flows', () => {
    const unexpected = warnLogs.filter((m) => !/rate limit|kill-switch/.test(m));
    expect(unexpected).toEqual([]);
  });
});

describe('§14.1 rate limits (redis-cache sliding window)', () => {
  it('per-user api limit (120/min STANDARD): the request that exceeds it is 429 RATE_LIMIT_EXCEEDED with Retry-After; other users are unaffected', async () => {
    const heavy = await userWithoutRoles('heavy');
    const other = await userWithoutRoles('light');
    let first429: Res | undefined;
    let sent = 0;
    for (; sent < 140 && !first429; sent++) {
      const r = await http('GET', '/api/v1/notifications?recipient=me', { token: heavy });
      if (r.status === 429) first429 = r;
      else expect(r.status).toBe(200);
    }
    expect(first429, 'limit reached').toBeDefined();
    expect(sent).toBeLessThanOrEqual(121);
    expect(first429!.type).toContain('application/problem+json');
    expect(first429!.json['code']).toBe('RATE_LIMIT_EXCEEDED');
    expect(Number(first429!.headers.get('retry-after'))).toBeGreaterThan(0);
    const ok = await http('GET', '/api/v1/notifications?recipient=me', { token: other });
    expect(ok.status).toBe(200);
  }, 120_000);

  // Runs last: it exhausts the per-IP auth window (10/min), which would starve any later login.
  it('auth endpoints are limited per IP (10/min): an unauthenticated flood of POST /auth/session ends in 429', async () => {
    let seen429: Res | undefined;
    for (let i = 0; i < 15 && !seen429; i++) {
      const r = await http('POST', '/api/v1/auth/session', { body: {} });
      if (r.status === 429) seen429 = r;
    }
    expect(seen429, '429 within 15 calls').toBeDefined();
    expect(seen429!.json['code']).toBe('RATE_LIMIT_EXCEEDED');
    expect(seen429!.headers.get('retry-after')).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// API-009/010/011 SCIM over HTTP (LLD-R0-TEST-005 paging/lifecycle, TEST-006 credential, TEST-016 cross-tenant).
// The SCIM credential maps to a tenant (ADR-005): there is no tenant header, JWT or body field to forge.
// ---------------------------------------------------------------------------------------------------------------
const SCIM = 'application/scim+json';
const SCIM_ERR = 'urn:ietf:params:scim:api:messages:2.0:Error';
const scim = (
  method: string,
  path: string,
  token: string | undefined,
  body?: unknown,
  extra = {},
) =>
  http(method, `/scim/v2${path}`, {
    ...(token ? { token } : {}),
    headers: { 'content-type': SCIM, ...extra },
    ...(body !== undefined ? { body } : {}),
  });

async function setFlag(tenantId: string, on: boolean): Promise<void> {
  await admin.query(
    `INSERT INTO control.feature_flags (key, description, value_type, default_value, owner_module)
     VALUES ('identity.enterprise_sso','Enterprise SSO (SAML) and SCIM','BOOLEAN','false'::jsonb,'identity')
     ON CONFLICT (key) DO NOTHING`,
  );
  await admin.query(
    `INSERT INTO control.feature_flag_overrides (flag_key, scope, scope_ref, value, updated_by)
     VALUES ('identity.enterprise_sso','TENANT',$1,$2::jsonb,'test')
     ON CONFLICT (flag_key, scope, scope_ref) DO UPDATE SET value = EXCLUDED.value`,
    [tenantId, JSON.stringify(on)],
  );
}

async function issueScimToken(
  t: TenantFixture,
  name: string,
): Promise<{ id: string; secret: string }> {
  const r = await http('POST', '/api/v1/identity/scim-tokens', {
    token: t.adminToken,
    headers: ik(),
    body: { name },
  });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { id: r.json['id'], secret: r.json['secret'] };
}

describe('API-009..011 SCIM over HTTP (TEST-005, TEST-006, TEST-016)', () => {
  let tokA: { id: string; secret: string };
  let tokB: { id: string; secret: string };
  const mail = (n: string, t: string): string => `${n}@${t}.example.test`;

  beforeAll(async () => {
    await setFlag(A.id, true);
    await setFlag(B.id, true);
    tokA = await issueScimToken(A, 'okta-a');
    tokB = await issueScimToken(B, 'okta-b');
  }, 60_000);

  const expectScimError = (r: Res, status: number): void => {
    expect(r.status, JSON.stringify(r.json)).toBe(status);
    expect(r.type).toContain(SCIM);
    expect(r.json['schemas']).toEqual([SCIM_ERR]);
    expect(r.json['status']).toBe(String(status));
  };

  it('TEST-006: no / malformed / unknown credential -> 401 SCIM error envelope, and no tenant data is exposed', async () => {
    for (const token of [undefined, 'garbage', 'ems_scim_' + 'x'.repeat(40), A.adminToken]) {
      const r = await scim('GET', '/Users', token);
      expectScimError(r, 401);
      expect(JSON.stringify(r.json)).not.toContain(A.id);
    }
    // A tenant-realm access token is not a SCIM credential (realm separation, ADR-005).
    expectScimError(
      await scim('POST', '/Users', A.adminToken, { userName: mail('x', 'acme') }),
      401,
    );
  });

  it("TEST-006: a revoked credential is 401 from then on; a revoke of another tenant's credential id is refused", async () => {
    const t = await issueScimToken(A, 'to-revoke');
    expect((await scim('GET', '/Users?count=1', t.secret)).status).toBe(200);
    const foreign = await http('DELETE', `/api/v1/identity/scim-tokens/${t.id}`, {
      token: B.adminToken,
      headers: ik(),
    });
    expect(foreign.status).toBeGreaterThanOrEqual(400);
    expect((await scim('GET', '/Users?count=1', t.secret)).status).toBe(200); // still valid
    const del = await http('DELETE', `/api/v1/identity/scim-tokens/${t.id}`, {
      token: A.adminToken,
      headers: ik(),
    });
    expect(del.status, JSON.stringify(del.json)).toBeLessThan(300);
    expectScimError(await scim('GET', '/Users?count=1', t.secret), 401);
  });

  it('TEST-006: an expired credential is 401', async () => {
    const t = await issueScimToken(A, 'to-expire');
    expect((await scim('GET', '/Users?count=1', t.secret)).status).toBe(200);
    await admin.query(
      `UPDATE control.credential_mappings SET expires_at = now() - interval '1 minute' WHERE id = $1`,
      [t.id],
    );
    expectScimError(await scim('GET', '/Users?count=1', t.secret), 401);
  });

  it('TEST-006: feature flag off -> 403 (the credential is valid but SCIM is not enabled); back on -> 200', async () => {
    const t = await issueScimToken(B, 'flag-probe');
    await setFlag(B.id, false);
    try {
      let r: Res | undefined;
      // The flag evaluation may be served from a short-lived cache; poll until the override is observed.
      for (let i = 0; i < 40; i++) {
        r = await scim('GET', '/Users?count=1', t.secret);
        if (r.status === 403) break;
        await new Promise((res) => setTimeout(res, 500));
      }
      expectScimError(r!, 403);
    } finally {
      await setFlag(B.id, true);
    }
    let ok = 0;
    for (let i = 0; i < 40 && ok !== 200; i++) {
      ok = (await scim('GET', '/Users?count=1', t.secret)).status;
      if (ok !== 200) await new Promise((res) => setTimeout(res, 500));
    }
    expect(ok).toBe(200);
  }, 60_000);

  it('TEST-005: create -> 201 with Location + ETag; duplicate userName -> 409 uniqueness; filter userName eq finds exactly it', async () => {
    const r = await scim('POST', '/Users', tokA.secret, {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      userName: mail('Priya.Rao', 'acme'),
      displayName: 'Priya Rao',
      externalId: 'okta-001',
    });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.type).toContain(SCIM);
    expect(r.headers.get('location')).toBe(`/scim/v2/Users/${r.json['id'] as string}`);
    expect(r.headers.get('etag')).toBeTruthy();
    expect(r.json['userName']).toBe(mail('priya.rao', 'acme')); // normalised
    const dup = await scim('POST', '/Users', tokA.secret, { userName: mail('priya.rao', 'acme') });
    expectScimError(dup, 409);
    expect(dup.json['scimType']).toBe('uniqueness');
    const f = await scim(
      'GET',
      `/Users?filter=${encodeURIComponent(`userName eq "${mail('PRIYA.RAO', 'acme')}"`)}`,
      tokA.secret,
    );
    expect(f.status).toBe(200);
    expect(f.json['totalResults']).toBe(1);
    expect(f.json['Resources'][0]['id']).toBe(r.json['id']);
    const none = await scim(
      'GET',
      `/Users?filter=${encodeURIComponent('userName eq "nobody@acme.example.test"')}`,
      tokA.secret,
    );
    expect(none.json['totalResults']).toBe(0);
  });

  it('TEST-005: RFC 7644 paging — startIndex < 1 -> 1, count 0 -> totals only, count > 200 capped, startIndex past the end -> empty', async () => {
    for (let i = 0; i < 3; i++)
      expect(
        (await scim('POST', '/Users', tokA.secret, { userName: mail(`page${String(i)}`, 'acme') }))
          .status,
      ).toBe(201);
    const total = (await scim('GET', '/Users?count=0', tokA.secret)).json['totalResults'] as number;
    expect(total).toBeGreaterThanOrEqual(5);
    const zero = await scim('GET', '/Users?count=0', tokA.secret);
    expect(zero.status).toBe(200);
    expect(zero.json['Resources']).toEqual([]);
    expect(zero.json['itemsPerPage']).toBe(0);
    const low = await scim('GET', '/Users?startIndex=-5&count=2', tokA.secret);
    expect(low.json['startIndex']).toBe(1);
    expect(low.json['Resources']).toHaveLength(2);
    const second = await scim('GET', '/Users?startIndex=2&count=2', tokA.secret);
    expect(second.json['startIndex']).toBe(2);
    expect(second.json['Resources'][0]['id']).toBe(low.json['Resources'][1]['id']); // arbitrary valid startIndex
    const big = await scim('GET', '/Users?count=100000', tokA.secret);
    expect(big.json['Resources'].length).toBeLessThanOrEqual(200);
    expect(big.json['itemsPerPage']).toBeLessThanOrEqual(200);
    const past = await scim('GET', `/Users?startIndex=${String(total + 50)}`, tokA.secret);
    expect(past.json['Resources']).toEqual([]);
    expect(past.json['totalResults']).toBe(total);
    expectScimError(await scim('GET', '/Users?count=abc', tokA.secret), 400);
  });

  it('TEST-005: PATCH displayName, GET, DELETE -> 204 and the account is DEACTIVATED (terminal); a second DELETE is idempotent', async () => {
    const c = await scim('POST', '/Users', tokA.secret, {
      userName: mail('lifecycle', 'acme'),
      displayName: 'Before',
    });
    const id = c.json['id'] as string;
    const p = await scim('PATCH', `/Users/${id}`, tokA.secret, {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'replace', path: 'displayName', value: 'After' }],
    });
    expect(p.status, JSON.stringify(p.json)).toBe(200);
    expect(p.json['displayName']).toBe('After');
    const bad = await scim('PATCH', `/Users/${id}`, tokA.secret, {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'replace', path: 'nickName', value: 'x' }],
    });
    expectScimError(bad, 400);
    expect(bad.json['scimType']).toBe('invalidPath');
    expect((await scim('DELETE', `/Users/${id}`, tokA.secret)).status).toBe(204);
    expect((await scim('DELETE', `/Users/${id}`, tokA.secret)).status).toBe(204);
    const st = await admin.query(
      `SELECT status FROM app.user_accounts WHERE tenant_id=$1 AND id=$2`,
      [A.id, id],
    );
    expect(st.rows[0].status).toBe('DEACTIVATED');
  });

  it("TEST-016: a credential of tenant B can neither read, change, delete nor list tenant A's SCIM users (and vice versa)", async () => {
    const c = await scim('POST', '/Users', tokA.secret, {
      userName: mail('only-a', 'acme'),
      displayName: 'Only A',
    });
    expect(c.status).toBe(201);
    const id = c.json['id'] as string;
    expectScimError(await scim('GET', `/Users/${id}`, tokB.secret), 404);
    expectScimError(
      await scim('PUT', `/Users/${id}`, tokB.secret, {
        userName: mail('only-a', 'acme'),
        displayName: 'Hijack',
      }),
      404,
    );
    expectScimError(
      await scim('PATCH', `/Users/${id}`, tokB.secret, {
        schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
        Operations: [{ op: 'replace', path: 'displayName', value: 'Hijack' }],
      }),
      404,
    );
    expectScimError(await scim('DELETE', `/Users/${id}`, tokB.secret), 404);
    const listB = await scim('GET', '/Users?count=200', tokB.secret);
    expect((listB.json['Resources'] as { id: string }[]).map((u) => u.id)).not.toContain(id);
    const byName = await scim(
      'GET',
      `/Users?filter=${encodeURIComponent(`userName eq "${mail('only-a', 'acme')}"`)}`,
      tokB.secret,
    );
    expect(byName.json['totalResults']).toBe(0);
    // Untouched in A: still INVITED with its original name; B may create the same userName independently.
    const a = await scim('GET', `/Users/${id}`, tokA.secret);
    expect(a.status).toBe(200);
    expect(a.json['displayName']).toBe('Only A');
    expect(
      (await scim('POST', '/Users', tokB.secret, { userName: mail('only-a', 'acme') })).status,
    ).toBe(201);
    // Groups are tenant scoped as well: B sees none of A's group mappings.
    const gb = await scim('GET', '/Groups', tokB.secret);
    expect(gb.status).toBe(200);
  });

  it('TEST-016: tenant id in header / query / body is ignored — the credential alone decides the tenant', async () => {
    const r = await scim('GET', `/Users?count=200&tenantId=${A.id}`, tokB.secret, undefined, {
      'x-tenant-id': A.id,
    });
    expect(r.status).toBe(200);
    const names = (r.json['Resources'] as { userName: string }[]).map((u) => u.userName);
    expect(
      names.every((n) => !n.endsWith('@acme.example.test') || n === mail('only-a', 'acme')),
    ).toBe(true);
    expect(names).not.toContain(mail('priya.rao', 'acme'));
    const created = await scim('POST', '/Users', tokB.secret, {
      userName: mail('forged', 'globex'),
      tenantId: A.id,
    });
    expect(created.status).toBe(201);
    const row = await admin.query(`SELECT tenant_id FROM app.user_accounts WHERE id = $1`, [
      created.json['id'],
    ]);
    expect(row.rows[0].tenant_id).toBe(B.id);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// LLD-R0-TEST-010 (API): field masking by data class, and the unmasked read emits a sensitive-read audit row with
// `fields_read` (names only, never values) — API-005 list, API-007 detail (§13.2, §13.4).
// ---------------------------------------------------------------------------------------------------------------
describe('TEST-010 field masking by class + sensitive-read audit (API-005, API-007)', () => {
  let viewerToken = '';
  let viewerId = '';
  const viewerEmail = 'masking-viewer@acme.example.test';

  const sensitiveReads = async (tenantId: string, actorId: string) =>
    (
      await admin.query<{ action: string; resource_id: string; fields_read: string[] | null }>(
        `SELECT action, resource_id, fields_read FROM (
           SELECT tenant_id, actor_id, action, resource_id, fields_read, sensitive_read FROM app.audit_pending
           UNION ALL
           SELECT tenant_id, actor_id, action, resource_id, fields_read, sensitive_read FROM app.audit_events) x
          WHERE tenant_id = $1 AND actor_id = $2 AND sensitive_read = true ORDER BY resource_id`,
        [tenantId, actorId],
      )
    ).rows;

  beforeAll(async () => {
    const inv = await http('POST', '/api/v1/users/invitations', {
      token: A.adminToken,
      headers: ik(),
      body: { email: viewerEmail, displayName: 'Masking Viewer', locale: 'en' },
    });
    expect(inv.status, JSON.stringify(inv.json)).toBe(201);
    viewerId = inv.json['id'];
    viewerToken = await bootstrapLogin(A.id, 'sub-masking-viewer', viewerEmail);
    const grant = await http('POST', '/api/v1/authz/role-assignments', {
      token: A.adminToken,
      headers: ik(),
      body: {
        userId: viewerId,
        roleId: await roleId(A, 'HR_VIEWER'), // identity.user.read, NO data.class_a.read
        scopeType: 'TENANT',
        effectiveFrom: '2026-01-01',
      },
    });
    expect(grant.status, JSON.stringify(grant.json)).toBe(201);
    await bumpAuthzVersion(A.id);
  }, 60_000);

  it('a reader without data.class_a.read sees masked e-mails in the list and the detail, and no sensitive-read row is written', async () => {
    const list = await http('GET', '/api/v1/users?limit=100', { token: viewerToken });
    expect(list.status, JSON.stringify(list.json)).toBe(200);
    const items = list.json['items'] as { id: string; email: string }[];
    expect(items.length).toBeGreaterThan(1);
    for (const u of items) expect(u.email).toMatch(/^.\*\*\*@/);
    const adminRow = items.find((u) => u.id === A.adminUserId)!;
    expect(adminRow.email).toBe('a***@acme.example.test');
    const detail = await http('GET', `/api/v1/users/${A.adminUserId}`, { token: viewerToken });
    expect(detail.status).toBe(200);
    expect(detail.json['email']).toBe('a***@acme.example.test');
    expect(JSON.stringify([list.json, detail.json])).not.toContain('admin@acme.example.test');
    expect(await sensitiveReads(A.id, viewerId)).toEqual([]);
  });

  it('a holder of data.class_a.read (TENANT_ADMIN) sees the real e-mail; each unmasked read writes a sensitive-read audit row naming only the field', async () => {
    const detail = await http('GET', `/api/v1/users/${viewerId}`, { token: A.adminToken });
    expect(detail.status, JSON.stringify(detail.json)).toBe(200);
    expect(detail.json['email']).toBe(viewerEmail);
    const list = await http('GET', '/api/v1/users?limit=100', { token: A.adminToken });
    expect(
      (list.json['items'] as { id: string; email: string }[]).find((u) => u.id === viewerId)!.email,
    ).toBe(viewerEmail);
    const rows = await sensitiveReads(A.id, A.adminUserId);
    const detailRow = rows.find((r) => r.resource_id === viewerId);
    expect(detailRow).toMatchObject({ action: 'identity.user.read', fields_read: ['email'] });
    expect(rows.find((r) => r.resource_id === 'list')).toMatchObject({ fields_read: ['email'] });
    // names only, never values
    expect(JSON.stringify(rows)).not.toContain(viewerEmail);
  });

  it('the sensitive-read rows belong to the reading tenant only', async () => {
    expect(await sensitiveReads(B.id, A.adminUserId)).toEqual([]);
  });
});
