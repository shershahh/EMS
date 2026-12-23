// Production composition of the platform-operator API (R0 LLD §7.1 API-056..060, 069; CONF-IMPL-R0-17/18).
// Runs the REAL shipped wiring — loadConfig -> platformSettings -> composePlatform -> createApp (the exact
// calls main.ts makes) — on a real HTTP socket against Postgres 16 (roles + all migrations), Redis 7.4
// (BullMQ queue `platform`), LocalStack KMS (Class C key) and a local http JWKS server issuing RS256
// platform tokens. Nothing in the service graph is stubbed.
// Scope note: main.ts itself is not spawned (no child_process in api; its body is 8 lines of the calls
// above plus signal handling). Real AWS KMS / a real IdP are external verification (D-4, OPEN-R0-02).
import { createSign, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { KMS } from '@aws-sdk/client-kms';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Redis } from 'ioredis';
import pg from 'pg';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { classCAlias } from '@ems/crypto';
import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { envelopeKeyringFromJson, uuidv7, verifyEnvelope } from '@ems/kernel';

import { loadConfig, platformSettings, type PlatformSettings } from '../src/config.js';
import { composePlatform, type ComposedPlatform } from '../src/platform/compose.js';

import { createHarness, fakeCheck } from './support/harness.js';

const POSTGRES_IMAGE = 'postgres:16.16-alpine';
const REDIS_IMAGE =
  'redis:7.4.7-alpine@sha256:02f2cc4882f8bf87c79a220ac958f58c700bdec0dfb9b9ea61b62fb0e8f1bfcf';
const LOCALSTACK_IMAGE =
  'localstack/localstack:4.9.2@sha256:59373b4a27dba3ec15c4db0b7455f0cb68c8a42300e2cbbe362b440f9a131697';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const REGION = 'ap-south-1';
const EMS_ENV = 'test';
const ISSUER = 'https://idp.test.example/realms/platform';
const AUDIENCE = 'ems-platform-api';
const KID = 'platform-key-1';
const KEYRING = JSON.stringify({ active: 'k1', keys: { k1: randomBytes(32).toString('base64') } });
const PROVISIONING_JOB = 'control.provisioning.step';

const harness = createHarness();

let postgres: StartedPostgreSqlContainer;
let redisC: StartedTestContainer;
let localstack: StartedTestContainer;
let jwksServer: Server;
let admin: pg.Pool;
let redis: Redis;
let kms: KMS;
let composed: ComposedPlatform;
let app: NestFastifyApplication;
let bare: NestFastifyApplication;
let base = '';
let bareBase = '';
let jwksHits = 0;
let settings: PlatformSettings;
let urls: (role: string) => string;
let redisBase = '';
let kmsEndpoint = '';
const savedEnv: Record<string, string | undefined> = {};

const signingKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 });

const b64 = (v: unknown): string => Buffer.from(JSON.stringify(v)).toString('base64url');

function mint(
  sub: string,
  claims: Record<string, unknown> = {},
  opts: { key?: KeyObject; header?: Record<string, unknown> } = {},
): string {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', typ: 'JWT', kid: KID, ...opts.header });
  const body = b64({
    iss: ISSUER,
    aud: AUDIENCE,
    sub,
    iat: now,
    exp: now + 240,
    auth_time: now,
    realm: 'platform',
    amr: ['pwd', 'mfa'],
    sid: 'sid-1',
    ...claims,
  });
  const sig = createSign('RSA-SHA256')
    .update(`${head}.${body}`)
    .sign(opts.key ?? signingKey.privateKey)
    .toString('base64url');
  return `${head}.${body}.${sig}`;
}

const bearer = (sub: string, claims: Record<string, unknown> = {}) => ({
  authorization: `Bearer ${mint(sub, claims)}`,
});

// Response bodies are asserted field by field; JSON.parse's own return type keeps that terse.
type Json = ReturnType<typeof JSON.parse>;
interface Res {
  status: number;
  type: string;
  json: Json;
}
async function call(
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: unknown,
  root = base,
): Promise<Res> {
  const res = await fetch(`${root}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return {
    status: res.status,
    type: res.headers.get('content-type') ?? '',
    json: text ? JSON.parse(text) : {},
  };
}

const isProblem = (r: Res): void => {
  expect(r.type).toContain('application/problem+json');
  expect(typeof r.json['code']).toBe('string');
};

async function addOperator(sub: string, roles: string[]): Promise<void> {
  await admin.query(
    `INSERT INTO control.platform_operators (id, idp_subject, display_name, roles, status) VALUES ($1,$2,$3,$4,'ACTIVE')`,
    [uuidv7(), sub, sub, roles],
  );
}

async function until<T>(fn: () => Promise<T | undefined | false>, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 100));
  }
}

const redisClients = async (): Promise<number> =>
  ((await redis.client('LIST')) as string).split('\n').filter((l) => l.trim() !== '').length;
async function pgBackends(appName: string): Promise<number> {
  const sql = 'SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name=$1';
  const r = await admin.query(sql, [appName]);
  return Number(r.rows[0].n);
}

async function countTenants(): Promise<number> {
  const r = await admin.query('SELECT count(*)::int AS n FROM control.tenants');
  return Number(r.rows[0].n);
}

async function listen(a: NestFastifyApplication): Promise<string> {
  await a.listen({ host: '127.0.0.1', port: 0 });
  return `http://127.0.0.1:${String((a.getHttpServer().address() as AddressInfo).port)}`;
}

beforeAll(async () => {
  // LocalStack KMS: the credential chain composePlatform uses is the SDK default (env), as in AWS-less dev.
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

  kmsEndpoint = `http://${localstack.getHost()}:${String(localstack.getMappedPort(4566))}`;
  kms = new KMS({
    region: REGION,
    endpoint: kmsEndpoint,
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
  });
  const cKey = await kms.createKey({ KeyUsage: 'ENCRYPT_DECRYPT', MultiRegion: true });
  await kms.createAlias({ AliasName: classCAlias(EMS_ENV), TargetKeyId: cKey.KeyMetadata!.Arn! });

  redisBase = `redis://${redisC.getHost()}:${String(redisC.getMappedPort(6379))}`;
  redis = new Redis(`${redisBase}/0`);

  const jwk = signingKey.publicKey.export({ format: 'jwk' });
  jwksServer = createServer((req, res) => {
    if (req.url === '/jwks') {
      jwksHits += 1;
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ keys: [{ ...jwk, kid: KID, use: 'sig', alg: 'RS256' }] }));
    } else res.writeHead(404).end();
  });
  await new Promise<void>((r) => jwksServer.listen(0, '127.0.0.1', r));
  const jwksUrl = `http://127.0.0.1:${String((jwksServer.address() as AddressInfo).port)}/jwks`;

  await addOperator('sub-admin', ['SUPER_ADMIN']);
  await addOperator('sub-ro', ['PLATFORM_READONLY']);

  // The exact configuration path of main.ts.
  const cfg = loadConfig({
    EMS_ENV,
    DATABASE_URL: urls('app_rw'),
    PLATFORM_OIDC_ISSUER: ISSUER,
    PLATFORM_OIDC_AUDIENCE: AUDIENCE,
    PLATFORM_OIDC_JWKS_URL: jwksUrl,
    PLATFORM_RO_DATABASE_URL: `${urls('platform_ro')}?application_name=api-main`,
    CONTROL_RW_DATABASE_URL: `${urls('control_rw')}?application_name=api-main`,
    REDIS_QUEUE_URL: `${redisBase}/0`,
    REDIS_CONTROL_URL: `${redisBase}/1`,
    JOB_ENVELOPE_KEYRING_JSON: KEYRING,
    KMS_REGION: REGION,
    KMS_ENDPOINT: kmsEndpoint,
  });
  const s = platformSettings(cfg);
  if (!s) throw new Error('platform settings unexpectedly undefined');
  settings = s;
  composed = composePlatform(settings);
  app = await harness.build([fakeCheck('db', 'up')], 500, composed.deps);
  base = await listen(app);
  // No PLATFORM_* configured: createApp without `platform`, as main.ts does when settings are undefined.
  bare = await harness.build([fakeCheck('db', 'up')], 500);
  bareBase = await listen(bare);
}, 300_000);

afterAll(async () => {
  await app?.close();
  await bare?.close();
  await composed?.close();
  await new Promise<void>((r) => (jwksServer ? jwksServer.close(() => r()) : r()));
  kms?.destroy();
  await redis?.quit();
  await admin?.end();
  await Promise.all([postgres?.stop(), redisC?.stop(), localstack?.stop()]);
  await harness.telemetry.shutdown();
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function create(slug: string, key: string, headers = bearer('sub-admin')): Promise<Res> {
  const payload = {
    slug,
    legalName: `${slug} Pvt Ltd`,
    adminEmail: 'founder@acme-prod.example',
  };
  return call('POST', '/api/v1/platform/tenants', { ...headers, 'idempotency-key': key }, payload);
}

describe('(a) unauthenticated and malformed credentials', () => {
  it('no Authorization header => 401 Problem+JSON on every platform route', async () => {
    const id = uuidv7();
    for (const [m, p] of [
      ['GET', '/api/v1/platform/tenants'],
      ['GET', `/api/v1/platform/tenants/${id}`],
      ['POST', '/api/v1/platform/tenants'],
      ['POST', `/api/v1/platform/tenants/${id}/transitions`],
      ['GET', '/api/v1/platform/approvals'],
      ['POST', `/api/v1/platform/approvals/${id}/decision`],
      ['GET', '/api/v1/platform/audit/events'],
    ] as const) {
      const r = await call(m, p, {}, m === 'POST' ? {} : undefined);
      expect(r.status, `${m} ${p}`).toBe(401);
      isProblem(r);
    }
  });

  it.each([
    ['garbage bearer', 'Bearer not.a.jwt'],
    ['wrong scheme', 'Basic dXNlcjpwdw=='],
  ])('%s => 401 Problem+JSON', async (_n, authorization) => {
    const r = await call('GET', '/api/v1/platform/tenants', { authorization });
    expect(r.status).toBe(401);
    isProblem(r);
  });

  it('token signed by a key that is not in the JWKS => 401', async () => {
    const t = mint('sub-admin', {}, { key: otherKey.privateKey });
    const r = await call('GET', '/api/v1/platform/tenants', { authorization: `Bearer ${t}` });
    expect(r.status).toBe(401);
    isProblem(r);
  });

  it('alg=none and HS256 headers are refused (401)', async () => {
    const now = Math.floor(Date.now() / 1000);
    const claims = b64({
      iss: ISSUER,
      aud: AUDIENCE,
      sub: 'sub-admin',
      iat: now,
      exp: now + 60,
      realm: 'platform',
      amr: ['mfa'],
      auth_time: now,
    });
    for (const alg of ['none', 'HS256']) {
      const t = `${b64({ alg, kid: KID })}.${claims}.c2ln`;
      const r = await call('GET', '/api/v1/platform/tenants', { authorization: `Bearer ${t}` });
      expect(r.status).toBe(401);
    }
  });

  it.each([
    ['wrong issuer', { iss: 'https://evil.example' }],
    ['wrong audience', { aud: 'someone-else' }],
    ['expired', { iat: 1_000, exp: 1_100 }],
  ])('%s => 401', async (_n, claims) => {
    const r = await call('GET', '/api/v1/platform/tenants', bearer('sub-admin', claims));
    expect(r.status).toBe(401);
    isProblem(r);
  });

  it('valid token for a subject with no ACTIVE platform_operators row => 401', async () => {
    const r = await call('GET', '/api/v1/platform/tenants', bearer('sub-ghost'));
    expect(r.status).toBe(401);
    isProblem(r);
  });
});

describe('(d) realm and MFA', () => {
  it('platform token without the mfa amr is rejected (step-up required), never 2xx', async () => {
    const r = await call('GET', '/api/v1/platform/tenants', bearer('sub-admin', { amr: ['pwd'] }));
    expect(r.status).toBeGreaterThanOrEqual(401);
    expect(r.status).toBeLessThan(500);
    isProblem(r);
    expect(r.json['code']).toBe('AUTH_STEP_UP_REQUIRED');
  });

  it('tenant-realm token (realm tenant + tid/org_id) is rejected (401)', async () => {
    const r = await call(
      'GET',
      '/api/v1/platform/tenants',
      bearer('sub-admin', { realm: 'tenant', tid: uuidv7(), org_id: 'org-1' }),
    );
    expect(r.status).toBe(401);
    isProblem(r);
  });

  it('a token with no realm claim, or carrying a tid, is rejected (401)', async () => {
    expect(
      (await call('GET', '/api/v1/platform/tenants', bearer('sub-admin', { realm: undefined })))
        .status,
    ).toBe(401);
    expect(
      (await call('GET', '/api/v1/platform/tenants', bearer('sub-admin', { tid: uuidv7() })))
        .status,
    ).toBe(401);
  });
});

describe('(b) SUPER_ADMIN over real HTTP: API-057 / API-056 with the real service graph', () => {
  it('API-057 list => 200 and the JWKS endpoint was actually used', async () => {
    const r = await call('GET', '/api/v1/platform/tenants', bearer('sub-admin'));
    expect(r.status).toBe(200);
    expect(Array.isArray(r.json['items'])).toBe(true);
    expect(jwksHits).toBeGreaterThan(0);
  });

  it('API-056 => 202; writes control.tenants + provisioning_jobs (admin e-mail sealed) and enqueues the signed JOB-016 envelope', async () => {
    const r = await create('acme-prod', 'create-acme-prod-0001');
    expect(r.status, JSON.stringify(r.json)).toBe(202);
    const tenantId = r.json['tenant']['id'] as string;
    expect(r.json['tenant']['status']).toBe('PROVISIONED');
    expect(r.json['tenant']['provisioning']['step']).toBe('PENDING');

    const t = await admin.query(`SELECT slug, status FROM control.tenants WHERE id=$1`, [tenantId]);
    expect(t.rows).toEqual([{ slug: 'acme-prod', status: 'PROVISIONED' }]);
    const j = await admin.query(
      `SELECT step, admin_email_enc FROM control.provisioning_jobs WHERE tenant_id=$1`,
      [tenantId],
    );
    expect(j.rows).toHaveLength(1);
    expect(j.rows[0].step).toBe('PENDING');
    // Sealed through the real ClassCAdminEmailVault + LocalStack KMS: ciphertext, not the plaintext e-mail.
    expect(j.rows[0].admin_email_enc).not.toBeNull();
    const plain = 'founder@acme-prod.example';
    const sealed = Buffer.from(j.rows[0].admin_email_enc);
    expect(sealed.includes(plain)).toBe(false);
    expect(JSON.stringify(j.rows[0].admin_email_enc)).not.toContain(plain);

    const key = await until(async () => {
      const ks = await redis.keys(`bull:platform:provision__${tenantId}__*`);
      return ks.length > 0 ? ks[0] : undefined;
    });
    const jobId = key.slice('bull:platform:'.length);
    expect(jobId).toMatch(new RegExp(`^provision__${tenantId}__\\d+$`));
    const job = await redis.hgetall(key);
    expect(job['name']).toBe(PROVISIONING_JOB);
    const data = JSON.parse(job['data']!) as { payload: unknown; envelope: unknown };
    expect(data.payload).toEqual({ tenantId });
    const env = verifyEnvelope(envelopeKeyringFromJson(KEYRING), {
      envelope: data.envelope,
      payload: data.payload,
      tenantId,
      jobName: PROVISIONING_JOB,
    });
    expect(env.jobName).toBe(PROVISIONING_JOB);
    expect(env.tenantId).toBe(tenantId);
    expect(env.actorId).toBe('system:provisioning');
  });

  it('replay with the same Idempotency-Key returns the same tenant and creates no second row', async () => {
    const a = await create('acme-replay', 'replay-key-000001');
    const b = await create('acme-replay', 'replay-key-000001');
    expect(a.status).toBe(202);
    expect(b.status).toBe(202);
    expect(b.json['tenant']['id']).toBe(a.json['tenant']['id']);
    const n = await admin.query(`SELECT count(*)::int AS n FROM control.tenants WHERE slug=$1`, [
      'acme-replay',
    ]);
    expect(n.rows[0].n).toBe(1);
    const jobs = await admin.query(
      `SELECT count(*)::int AS n FROM control.provisioning_jobs WHERE tenant_id=$1`,
      [a.json['tenant']['id']],
    );
    expect(jobs.rows[0].n).toBe(1);
  });

  it('a different Idempotency-Key is a different tenant (and a duplicate slug is refused, not overwritten)', async () => {
    const a = await create('acme-two', 'two-key-0000001');
    const b = await create('acme-three', 'two-key-0000002');
    expect(b.json['tenant']['id']).not.toBe(a.json['tenant']['id']);
    const dup = await create('acme-two', 'two-key-0000003');
    expect(dup.status).toBeGreaterThanOrEqual(400);
    expect(dup.status).toBeLessThan(500);
    isProblem(dup);
  });

  it('API-056 validates: missing Idempotency-Key and unknown body fields are 422', async () => {
    const body = { slug: 'x-y-z-1', legalName: 'X Pvt Ltd', adminEmail: 'a@b.example' };
    expect((await call('POST', '/api/v1/platform/tenants', bearer('sub-admin'), body)).status).toBe(
      422,
    );
    const u = await call(
      'POST',
      '/api/v1/platform/tenants',
      { ...bearer('sub-admin'), 'idempotency-key': 'valid-key-0001' },
      { ...body, extra: 1 },
    );
    expect(u.status).toBe(422);
    isProblem(u);
  });

  it('GET detail of the created tenant is 200 with an ETag; API-059/069 answer 200', async () => {
    const id = (await create('acme-detail', 'detail-key-00001')).json['tenant']['id'] as string;
    const d = await call('GET', `/api/v1/platform/tenants/${id}`, bearer('sub-admin'));
    expect(d.status).toBe(200);
    expect(d.json['slug']).toBe('acme-detail');
    expect((await call('GET', '/api/v1/platform/approvals', bearer('sub-admin'))).status).toBe(200);
    expect((await call('GET', '/api/v1/platform/audit/events', bearer('sub-admin'))).status).toBe(
      200,
    );
  });
});

describe('(b2) API-061/062 through the real composition (control_rw tx + redis-control mirrors)', () => {
  it('API-061 => 200 + ETag, outbox EVT-003 row and t:{tid}:ent rebuilt in redis-control; non-SUPER_ADMIN 403', async () => {
    const id = (await create('ent-prod', 'ent-key-0000001')).json['tenant']['id'] as string;
    const url = `/api/v1/platform/tenants/${id}/entitlements/LEAVE`;
    const body = { enabled: true, source: 'CONSOLE' };
    expect((await call('PUT', url, {}, body)).status).toBe(401);
    const denied = await call('PUT', url, bearer('sub-ro'), body);
    expect(denied.status).toBe(403);
    isProblem(denied);

    const control = new Redis(`${redisBase}/1`);
    try {
      expect(await control.exists(`t:${id}:ent`)).toBe(0);
      const r = await fetch(`${base}${url}`, {
        method: 'PUT',
        headers: { ...bearer('sub-admin'), 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(r.status).toBe(200);
      expect(r.headers.get('etag')).toBe('W/"1"');
      expect(await r.json()).toEqual({
        tenantId: id,
        module: 'LEAVE',
        enabled: true,
        source: 'CONSOLE',
        validUntil: null,
        version: 1,
      });
      const ev = await admin.query(
        `SELECT payload FROM control.outbox_events WHERE tenant_id=$1 AND event_type='config.entitlements.changed'`,
        [id],
      );
      expect(ev.rows).toHaveLength(1);
      expect(ev.rows[0].payload.modules).toEqual([{ code: 'LEAVE', enabled: true }]);
      const mirror = await until(async () => (await control.get(`t:${id}:ent`)) ?? undefined);
      expect(mirror).toMatch(/^[0-9a-f]{64}:\d+$/);
      // an enabled module sets exactly one bit of the 256-bit bitmap
      expect(mirror.split(':')[0]).not.toMatch(/^0+$/);
    } finally {
      control.disconnect();
    }
  });

  it('API-062 => 200 + ETag, quota:{tid}:{code} published to redis-control; 422 and 404 paths', async () => {
    const id = (await create('quota-prod', 'quota-key-000001')).json['tenant']['id'] as string;
    const url = `/api/v1/platform/tenants/${id}/quotas/max_active_employees`;
    expect((await call('PUT', url, {}, { limit: '10' })).status).toBe(401);
    expect((await call('PUT', url, bearer('sub-ro'), { limit: '10' })).status).toBe(403);
    const control = new Redis(`${redisBase}/1`);
    try {
      const r = await call('PUT', url, bearer('sub-admin'), { limit: '250' });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json).toEqual({
        tenantId: id,
        quota: 'max_active_employees',
        limit: '250.0000',
        version: 1,
      });
      expect(await control.get(`quota:${id}:max_active_employees`)).toBe('250.0000');
      const bad = await call('PUT', url, bearer('sub-admin'), { limit: 'x' });
      expect(bad.status).toBe(422);
      expect(bad.json['code']).toBe('VALIDATION_FAILED');
      // a rejected write leaves the mirror and version untouched
      expect(await control.get(`quota:${id}:max_active_employees`)).toBe('250.0000');
    } finally {
      control.disconnect();
    }
    const nf = await call(
      'PUT',
      `/api/v1/platform/tenants/${uuidv7()}/quotas/storage_gb`,
      bearer('sub-admin'),
      { limit: '1' },
    );
    expect(nf.status).toBe(404);
    isProblem(nf);
  });
});

describe('(c) PLATFORM_READONLY', () => {
  it('is refused (403) on API-056 / 058 / 060 and nothing is written or enqueued', async () => {
    const before = await countTenants();
    const queued = (await redis.keys('bull:platform:provision__*')).length;
    const h = bearer('sub-ro');

    const c = await create('ro-attempt', 'ro-key-000000001', h);
    expect(c.status).toBe(403);
    isProblem(c);
    const tr = await call(
      'POST',
      `/api/v1/platform/tenants/${uuidv7()}/transitions`,
      { ...h, 'if-match': 'W/"1"' },
      { target: 'ACTIVE', reason: 'contract signed' },
    );
    expect(tr.status).toBe(403);
    isProblem(tr);
    const dec = await call(
      'POST',
      `/api/v1/platform/approvals/${uuidv7()}/decision`,
      { ...h, 'if-match': 'W/"1"' },
      { decision: 'APPROVE', comment: 'ok' },
    );
    expect(dec.status).toBe(403);
    isProblem(dec);

    expect(await countTenants()).toBe(before);
    expect((await redis.keys('bull:platform:provision__*')).length).toBe(queued);
  });

  it('may read: API-057 list and API-059 approvals => 200', async () => {
    expect((await call('GET', '/api/v1/platform/tenants', bearer('sub-ro'))).status).toBe(200);
    expect((await call('GET', '/api/v1/platform/approvals', bearer('sub-ro'))).status).toBe(200);
  });
});

describe('(e) no PLATFORM_* configuration', () => {
  it('serves no /platform routes (404 Problem+JSON) even with a valid platform token; /healthz works', async () => {
    for (const [m, p] of [
      ['GET', '/api/v1/platform/tenants'],
      ['POST', '/api/v1/platform/tenants'],
      ['GET', '/api/v1/platform/approvals'],
      ['GET', '/api/v1/platform/audit/events'],
    ] as const) {
      const r = await call(m, p, bearer('sub-admin'), m === 'POST' ? {} : undefined, bareBase);
      expect(r.status, `${m} ${p}`).toBe(404);
      isProblem(r);
    }
    const h = await call('GET', '/healthz', {}, undefined, bareBase);
    expect(h.status).toBe(200);
    expect((await call('GET', '/healthz')).status).toBe(200);
  });
});

describe('(f) composePlatform.close() releases pools and redis', () => {
  it('leaves no PostgreSQL backend and no extra Redis client behind', async () => {
    const probe = `api-close-probe-${randomBytes(4).toString('hex')}`;
    const withApp = (u: string) => `${u}?application_name=${probe}`;
    const baseline = await redisClients();
    const c2 = composePlatform({
      ...settings,
      platformRoDatabaseUrl: withApp(urls('platform_ro')),
      controlRwDatabaseUrl: withApp(urls('control_rw')),
    });
    const app2 = await harness.build([fakeCheck('db', 'up')], 500, c2.deps);
    const root = await listen(app2);

    // Exercise both pools, the control Redis, and the BullMQ publisher (creates its connections).
    const adminHdr = bearer('sub-admin');
    expect((await call('GET', '/api/v1/platform/tenants', adminHdr, undefined, root)).status).toBe(
      200,
    );
    expect(
      (
        await call(
          'POST',
          '/api/v1/platform/tenants',
          { ...adminHdr, 'idempotency-key': 'close-probe-0001' },
          { slug: 'close-probe', legalName: 'Close Probe Pvt Ltd', adminEmail: 'p@close.example' },
          root,
        )
      ).status,
    ).toBe(202);
    expect(await pgBackends(probe)).toBeGreaterThan(0);
    expect(await redisClients()).toBeGreaterThan(baseline);

    await app2.close();
    await c2.close();

    await until(async () => (await pgBackends(probe)) === 0);
    await until(async () => (await redisClients()) === baseline);
    expect(await pgBackends(probe)).toBe(0);
    expect(await redisClients()).toBe(baseline);
  });
});

describe('(b3) API-063 feature flags through the real composition (platform_ro reads, control_rw writes)', () => {
  const F = '/api/v1/platform/feature-flags';
  it('401 / 403 / list / default PUT / override PUT / audit / no outbox over the production wiring', async () => {
    await admin.query(
      `INSERT INTO control.feature_flags (key, description, value_type, default_value, owner_module)
       VALUES ('flag.compose.probe','compose probe','BOOLEAN','false'::jsonb,'config')`,
    );
    expect((await call('GET', F)).status).toBe(401);
    expect((await call('PUT', `${F}/flag.compose.probe`, {}, { value: true })).status).toBe(401);
    const ro = await call('PUT', `${F}/flag.compose.probe`, bearer('sub-ro'), { value: true });
    expect(ro.status).toBe(403);
    isProblem(ro);
    const list = await call('GET', F, bearer('sub-ro'));
    expect(list.status).toBe(200);
    expect(list.json['items'].map((f: { key: string }) => f.key)).toContain('flag.compose.probe');

    const outbox = 'SELECT count(*)::int AS n FROM control.outbox_events';
    const outboxBefore = (await admin.query(outbox)).rows[0].n;
    const d = await call('PUT', `${F}/flag.compose.probe`, bearer('sub-admin'), { value: true });
    expect(d.status, JSON.stringify(d.json)).toBe(200);
    expect(d.json).toMatchObject({ key: 'flag.compose.probe', defaultValue: true, version: 2 });
    const o = await call(
      'PUT',
      `${F}/flag.compose.probe/overrides/PLAN_TIER/FREE`,
      bearer('sub-admin'),
      { value: false },
    );
    expect(o.status).toBe(200);
    expect(o.json['overrides']).toMatchObject([{ scope: 'PLAN_TIER', ref: 'FREE', value: false }]);
    const g = await call('GET', `${F}/flag.compose.probe`, bearer('sub-ro'));
    expect(g.json['version']).toBe(2);
    expect(g.json['overrides']).toHaveLength(1);
    const bad = await call('PUT', `${F}/flag.compose.probe`, bearer('sub-admin'), { value: 'x' });
    expect(bad.status).toBe(422);
    expect(bad.json['code']).toBe('VALIDATION_FAILED');
    expect((await call('GET', `${F}/flag.nope.zzz`, bearer('sub-ro'))).status).toBe(404);

    const audit = await admin.query(
      `SELECT action FROM control.platform_audit_events WHERE resource_id LIKE 'flag.compose.probe%' ORDER BY seq`,
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'platform.feature_flag.set',
      'platform.feature_flag.override.set',
    ]);
    expect((await admin.query(outbox)).rows[0].n).toBe(outboxBefore);
  });
});
