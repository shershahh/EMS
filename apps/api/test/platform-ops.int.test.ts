// Platform-ops + audit routes on the SHIPPED composition (R0 LLD §7.1): API-067 GET /platform/dlq, API-068
// POST /platform/dlq/{queue}/{jobId}/replay, API-066 GET /platform/kms/telemetry, API-045 GET /audit/events, the
// per-client-IP rate limit on /api/v1/platform/*, and the `dlq.size{queue}` / `dlq.replay.count` metrics.
// Runs loadConfig -> platformSettings/tenantSettings -> composePlatform -> composeTenantApi -> createApp (the calls
// main.ts makes) on a real socket against Postgres 16 (roles + all migrations), Redis 7.4, LocalStack KMS, the local
// IdP (tenant sessions) and a local http JWKS server issuing RS256 platform tokens. Dead letters are produced by the
// real createEventWorker failure path; the replay is minted by the real EnqueueService. Real AWS / a real IdP are
// external verification. Not covered: API-046 (built concurrently).
import { createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { KMS } from '@aws-sdk/client-kms';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { ResourceMetrics } from '@opentelemetry/sdk-metrics';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Redis } from 'ioredis';
import pg from 'pg';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { drainTenantChain } from '@ems/audit';
import { PgTenantSeeder, ProvisioningService, pgControlTx } from '@ems/control-plane';
import {
  AwsKmsInventoryReader,
  ClassCAdminEmailVault,
  KmsKeyProvisioner,
  RedisKmsTelemetryStore,
  classCAlias,
  collectKmsTelemetry,
  utcMonth,
} from '@ems/crypto';
import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { PermanentJobError, createEventWorker, type EventWorker } from '@ems/eventing';
import { LocalIdentityProvider } from '@ems/identity';
import { tenantContext, uuidv7 } from '@ems/kernel';
import { createPrismaTenantTx } from '@ems/tenancy';

import { loadConfig, platformSettings, tenantSettings } from '../src/config.js';
import { composePlatform, type ComposedPlatform } from '../src/platform/compose.js';
import { connectionFromUrl } from '../src/platform/redis-connection.js';
import { composeTenantApi, type ComposedTenantApi } from '../src/platform/tenant-compose.js';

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
const ISSUER = 'https://idp.test.example/realms/platform';
const AUDIENCE = 'ems-platform-api';
const KID = 'platform-key-1';
const KEYRING = JSON.stringify({ active: 'k1', keys: { k1: randomBytes(32).toString('base64') } });
const SECRET_PAYLOAD = 'PII-SECRET-DLQ-PAYLOAD';

const harness = createHarness(); // registers the global meter provider BEFORE composePlatform creates its gauges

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
}

let postgres: StartedPostgreSqlContainer;
let redisC: StartedTestContainer;
let localstack: StartedTestContainer;
let jwksServer: Server;
let admin: pg.Pool;
let kms: KMS;
let platform: ComposedPlatform;
let tenantApi: ComposedTenantApi;
let tenantTxHandle: ReturnType<typeof createPrismaTenantTx>;
let provisioning: ProvisioningService;
let app: NestFastifyApplication;
let idp: LocalIdentityProvider;
let base = '';
let redisBase = '';
let A: TenantFixture;
let B: TenantFixture;
let auditorToken = '';
let urls: (role: string) => string;
let queueConn: ReturnType<typeof connectionFromUrl>;
const savedEnv: Record<string, string | undefined> = {};
const signingKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = (v: unknown): string => Buffer.from(JSON.stringify(v)).toString('base64url');

function mint(sub: string, claims: Record<string, unknown> = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', typ: 'JWT', kid: KID });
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
    .sign(signingKey.privateKey)
    .toString('base64url');
  return `${head}.${body}.${sig}`;
}
const op = (sub: string): string => mint(sub);

async function http(
  method: string,
  path: string,
  o: { token?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<Res> {
  const hasBody = o.body !== undefined;
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(hasBody ? { 'content-type': 'application/json' } : {}),
      ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
      ...o.headers,
    },
    ...(hasBody ? { body: JSON.stringify(o.body) } : {}),
  });
  const text = await res.text();
  return {
    status: res.status,
    type: res.headers.get('content-type') ?? '',
    headers: res.headers,
    json: text ? JSON.parse(text) : {},
  };
}
const problem = (r: Res, status: number, code?: string): void => {
  expect(r.status, JSON.stringify(r.json)).toBe(status);
  expect(r.type).toContain('application/problem+json');
  if (code) expect(r.json['code']).toBe(code);
};
const ik = (): Record<string, string> => ({ 'idempotency-key': `ik-${uuidv7()}` });

async function addOperator(sub: string, roles: string[]): Promise<string> {
  const id = uuidv7();
  await admin.query(
    `INSERT INTO control.platform_operators (id, idp_subject, display_name, roles, status) VALUES ($1,$2,$3,$4,'ACTIVE')`,
    [id, sub, sub, roles],
  );
  return id;
}

async function until<T>(fn: () => Promise<T | undefined | false>, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 100));
  }
}

const sysCtx = (tenantId: string) =>
  tenantContext({
    tenantId,
    actor: { type: 'SYSTEM', id: 'system:test-bootstrap' },
    source: 'SCHEDULER',
    correlationId: uuidv7(),
    requestId: uuidv7(),
  });

async function bootstrapLogin(tenantId: string, sub: string, email: string): Promise<string> {
  const verifier = randomBytes(32).toString('base64url');
  const code = idp.issueCode(
    { sub, tid: tenantId, orgId: `org_${tenantId}`, email, amr: ['pwd', 'mfa'] },
    { codeChallenge: LocalIdentityProvider.challengeOf(verifier), redirectUri: REDIRECT },
  );
  const r = await tenantApi.deps.identity.sessions.createSession(
    { code, codeVerifier: verifier, redirectUri: REDIRECT },
    { sourceChannel: 'API' },
    uuidv7(),
  );
  return r.accessToken;
}

async function provisionTenant(slug: string): Promise<TenantFixture> {
  const start = await provisioning.start({
    slug,
    legalName: `${slug} Pvt Ltd`,
    adminEmail: `owner@${slug}.example.test`,
    verifiedEntity: { type: 'DOMAIN', ref: `${slug}.example.test` },
  });
  const done = await provisioning.advance(start.tenantId);
  expect(done.step, done.lastError ?? '').toBe('COMPLETE');
  const id = start.tenantId;
  const opId = await addOperator(`op-${slug}`, ['SUPER_ADMIN']);
  const ver = await admin.query('SELECT status_version FROM control.tenants WHERE id=$1', [id]);
  await platform.deps.lifecycle.requestTransition({
    tenantId: id,
    target: 'ACTIVE',
    reason: 'activate the integration-test tenant',
    expectedStatusVersion: ver.rows[0].status_version,
    actor: { type: 'PLATFORM_OPERATOR', id: opId },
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
  const role = await admin.query<{ id: string }>(
    `SELECT id FROM app.roles WHERE tenant_id=$1 AND code='TENANT_ADMIN'`,
    [id],
  );
  const email = `admin@${slug}.example.test`;
  await tenantApi.deps.identity.users.invite(
    sysCtx(id),
    {
      email,
      displayName: `Admin ${slug}`,
      locale: 'en',
      roleAssignments: [{ roleId: role.rows[0]!.id, scopeType: 'TENANT' }],
    },
    { sourceChannel: 'API' },
  );
  return { id, adminToken: await bootstrapLogin(id, `sub-admin-${slug}`, email) };
}

/** Collects the in-memory metric reader and returns the data points of one metric. */
async function metricPoints(
  name: string,
): Promise<{ attributes: Record<string, unknown>; value: number }[]> {
  const { resourceMetrics } = await harness.reader.collect();
  return (resourceMetrics as ResourceMetrics).scopeMetrics
    .flatMap((s) => s.metrics)
    .filter((m) => m.descriptor.name === name)
    .flatMap((m) =>
      (m.dataPoints as { attributes: Record<string, unknown>; value: unknown }[]).map((p) => ({
        attributes: p.attributes,
        value: Number(p.value),
      })),
    );
}

/** Runs a real worker whose processor fails permanently so every job lands in `{queue}.dlq`. */
async function seedDeadLetters(queue: string, ids: string[], tenantId: string): Promise<void> {
  let n = 0;
  const w: EventWorker = createEventWorker({
    queue,
    connection: queueConn,
    onDeadLetter: () => void (n += 1),
    processor: () => Promise.reject(new PermanentJobError('handler exploded')),
  });
  try {
    for (const id of ids) {
      await platform.shared.enqueue.enqueue({
        queue,
        jobName: 'notify.send',
        tenantId,
        jobId: id,
        payload: { secret: SECRET_PAYLOAD, id },
        actorId: 'system:test',
        attempts: 1,
      });
      const target = ids.indexOf(id) + 1;
      await until(() => Promise.resolve(n >= target));
      await new Promise((r) => setTimeout(r, 5));
    }
  } finally {
    await w.close();
  }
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

  redisBase = `redis://${redisC.getHost()}:${String(redisC.getMappedPort(6379))}`;
  queueConn = connectionFromUrl(`${redisBase}/0`);

  const jwk = signingKey.publicKey.export({ format: 'jwk' });
  jwksServer = createServer((req, res) => {
    if (req.url === '/jwks')
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ keys: [{ ...jwk, kid: KID, use: 'sig', alg: 'RS256' }] }));
    else res.writeHead(404).end();
  });
  await new Promise<void>((r) => jwksServer.listen(0, '127.0.0.1', r));
  const jwksUrl = `http://127.0.0.1:${String((jwksServer.address() as AddressInfo).port)}/jwks`;

  await addOperator('sub-admin', ['SUPER_ADMIN']);
  await addOperator('sub-sre', ['PLATFORM_SRE']);
  await addOperator('sub-ro', ['PLATFORM_READONLY']);

  const cfg = loadConfig({
    EMS_ENV,
    DATABASE_URL: urls('app_rw'),
    PLATFORM_OIDC_ISSUER: ISSUER,
    PLATFORM_OIDC_AUDIENCE: AUDIENCE,
    PLATFORM_OIDC_JWKS_URL: jwksUrl,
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
  platform = composePlatform(ps);
  const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };
  tenantApi = composeTenantApi(ts, platform.shared, platform.deps, { logger: quiet });
  idp = (tenantApi.deps.identity.sessions as unknown as { d: { idp: LocalIdentityProvider } }).d
    .idp;
  tenantTxHandle = createPrismaTenantTx({ connectionString: urls('app_rw') });
  provisioning = new ProvisioningService({
    tx: pgControlTx(platform.shared.controlRw),
    keys: new KmsKeyProvisioner(kms, EMS_ENV),
    secrets: platform.shared.secrets,
    seeder: new PgTenantSeeder(tenantTxHandle.tenantTx as never),
    idp: {
      ensureOrganization: () => Promise.resolve(),
      inviteFirstAdmin: () => Promise.resolve(),
    },
    vault: new ClassCAdminEmailVault(platform.shared.crypto),
  });
  app = await harness.build([fakeCheck('db', 'up')], 500, platform.deps, tenantApi.deps);
  await app.listen({ host: '127.0.0.1', port: 0 });
  base = `http://127.0.0.1:${String((app.getHttpServer().address() as AddressInfo).port)}`;

  A = await provisionTenant('acme');
  B = await provisionTenant('globex');
}, 600_000);

afterAll(async () => {
  await app?.close();
  await tenantApi?.close();
  await platform?.close();
  await tenantTxHandle?.close();
  kms?.destroy();
  await new Promise<void>((r) => (jwksServer ? jwksServer.close(() => r()) : r()));
  await admin?.end();
  await Promise.all([postgres?.stop(), redisC?.stop(), localstack?.stop()]);
  await harness.telemetry.shutdown();
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

// ---------------------------------------------------------------------------------------------------------------
describe('API-067 GET /api/v1/platform/dlq and the dlq.size{queue} gauge', () => {
  const DLQ = '/api/v1/platform/dlq';
  beforeAll(async () => {
    await seedDeadLetters('notifications', ['dl-1', 'dl-2', 'dl-3'], A.id);
  }, 60_000);

  it('401 without a token, 401 for an unknown operator, 403 for PLATFORM_READONLY; SUPER_ADMIN and PLATFORM_SRE read', async () => {
    problem(await http('GET', DLQ), 401);
    problem(await http('GET', DLQ, { token: op('sub-ghost') }), 401);
    problem(await http('GET', DLQ, { token: op('sub-ro') }), 403, 'AUTHZ_FORBIDDEN');
    expect((await http('GET', DLQ, { token: op('sub-admin') })).status).toBe(200);
    expect((await http('GET', DLQ, { token: op('sub-sre') })).status).toBe(200);
  });

  it('lists the real dead letters oldest-first, metadata only: no payload, no idempotency keys, DlqItemDto field set', async () => {
    const r = await http('GET', `${DLQ}?queue=notifications`, { token: op('sub-sre') });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json['items'].map((i: { jobId: string }) => i.jobId)).toEqual([
      'dl-1',
      'dl-2',
      'dl-3',
    ]);
    expect(r.json['nextCursor']).toBeNull();
    expect(JSON.stringify(r.json)).not.toContain(SECRET_PAYLOAD);
    expect(Object.keys(r.json['items'][0]).sort()).toEqual(
      ['ageSeconds', 'errorClass', 'jobId', 'jobName', 'queue', 'replayCount', 'tenantId'].sort(),
    );
    expect(r.json['items'][0]).toMatchObject({
      queue: 'notifications',
      jobName: 'notify.send',
      tenantId: A.id,
      errorClass: 'PERMANENT',
      replayCount: 0,
    });
  });

  it('pages with an opaque cursor; all queues are listed when `queue` is omitted; bad input is 422/404', async () => {
    const p1 = await http('GET', `${DLQ}?queue=notifications&limit=2`, { token: op('sub-sre') });
    expect(p1.json['items']).toHaveLength(2);
    expect(typeof p1.json['nextCursor']).toBe('string');
    const p2 = await http(
      'GET',
      `${DLQ}?queue=notifications&limit=2&cursor=${encodeURIComponent(p1.json['nextCursor'])}`,
      { token: op('sub-sre') },
    );
    expect(p2.json['items'].map((i: { jobId: string }) => i.jobId)).toEqual(['dl-3']);
    expect(p2.json['nextCursor']).toBeNull();

    const all = await http('GET', DLQ, { token: op('sub-sre') });
    expect(all.json['items'].map((i: { queue: string }) => i.queue)).toEqual([
      'notifications',
      'notifications',
      'notifications',
    ]);
    problem(await http('GET', `${DLQ}?queue=Bad%20Queue`, { token: op('sub-sre') }), 422);
    problem(
      await http('GET', `${DLQ}?queue=nope`, { token: op('sub-sre') }),
      404,
      'NOT_FOUND_RESOURCE',
    );
    problem(await http('GET', `${DLQ}?limit=abc`, { token: op('sub-sre') }), 422);
    problem(await http('GET', `${DLQ}?cursor=garbage!!`, { token: op('sub-sre') }), 422);
  });

  it('registerDlqSizeGauge observes dlq.size{queue} from the real Redis (all states, every configured queue)', async () => {
    const pts = await until(async () => {
      const p = await metricPoints('dlq.size');
      return p.length >= 4 ? p : undefined;
    });
    const by = Object.fromEntries(pts.map((p) => [String(p.attributes['queue']), p.value]));
    expect(by).toEqual({ platform: 0, notifications: 3, documents: 0, exports: 0 });
    // it follows the store: one more dead letter -> 4
    await seedDeadLetters('notifications', ['dl-4'], A.id);
    const after = await metricPoints('dlq.size');
    expect(after.find((p) => p.attributes['queue'] === 'notifications')?.value).toBe(4);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('API-068 POST /api/v1/platform/dlq/{queue}/{jobId}/replay', () => {
  const url = (job: string, queue = 'notifications') =>
    `/api/v1/platform/dlq/${queue}/${job}/replay`;
  let sreId = '';
  let redisQ: Redis;
  beforeAll(async () => {
    sreId = (
      await admin.query<{ id: string }>(
        `SELECT id FROM control.platform_operators WHERE idp_subject='sub-sre'`,
      )
    ).rows[0]!.id;
    redisQ = new Redis(`${redisBase}/0`);
  });
  afterAll(() => redisQ?.disconnect());
  const replay = (job: string, key: string | undefined, body: unknown, who = 'sub-sre') =>
    http('POST', url(job), {
      token: op(who),
      ...(key ? { headers: { 'idempotency-key': key } } : {}),
      body,
    });
  const auditRows = async () =>
    (
      await admin.query(
        `SELECT actor_type, actor_id, target_tenant_id::text AS tenant, resource_type, resource_id, detail,
                host(source_ip) AS ip, correlation_id
           FROM control.platform_audit_events WHERE action='platform.dlq.replay' ORDER BY seq`,
      )
    ).rows;

  it('authentication/authorization: 401 without a token, 403 for SUPER_ADMIN and PLATFORM_READONLY (PLATFORM_SRE only)', async () => {
    const body = { reason: 'because' };
    problem(
      await http('POST', url('dl-1'), { headers: { 'idempotency-key': 'key-12345678' }, body }),
      401,
    );
    problem(await replay('dl-1', 'key-12345678', body, 'sub-admin'), 403, 'AUTHZ_FORBIDDEN');
    problem(await replay('dl-1', 'key-12345678', body, 'sub-ro'), 403, 'AUTHZ_FORBIDDEN');
    expect(await redisQ.exists('bull:notifications:dl-1__replay1')).toBe(0);
    expect(await auditRows()).toEqual([]);
  });

  it('validation: missing / malformed Idempotency-Key and bad bodies are 422; unknown queue/job are 404; nothing is enqueued', async () => {
    problem(await replay('dl-1', undefined, { reason: 'x' }), 422, 'VALIDATION_FAILED');
    problem(await replay('dl-1', 'short', { reason: 'x' }), 422, 'VALIDATION_FAILED');
    problem(await replay('dl-1', 'key-12345678', {}), 422, 'VALIDATION_FAILED');
    problem(await replay('dl-1', 'key-12345678', { reason: '   ' }), 422, 'VALIDATION_FAILED');
    problem(await replay('dl-1', 'key-12345678', { reason: 'x'.repeat(501) }), 422);
    problem(
      await replay('dl-1', 'key-12345678', { reason: 'x', extra: 1 }),
      422,
      'VALIDATION_UNKNOWN_FIELD',
    );
    problem(
      await http('POST', url('dl-1', 'nope'), {
        token: op('sub-sre'),
        headers: { 'idempotency-key': 'key-12345678' },
        body: { reason: 'x' },
      }),
      404,
    );
    problem(await replay('ghost', 'key-12345678', { reason: 'x' }), 404, 'NOT_FOUND_RESOURCE');
    expect(await redisQ.keys('bull:notifications:*__replay*')).toEqual([]);
    expect(await auditRows()).toEqual([]);
  });

  it('202: re-enqueues a signed job for the dead letter tenant in the source queue, audits to the platform chain, counts the metric', async () => {
    const r = await replay('dl-1', 'replay-key-0001', { reason: 'downstream fixed (INC-7)' });
    expect(r.status, JSON.stringify(r.json)).toBe(202);
    expect(r.json).toEqual({
      queue: 'notifications',
      jobId: 'dl-1',
      replayJobId: 'dl-1__replay1',
      replayCount: 1,
    });
    const raw = await redisQ.hgetall('bull:notifications:dl-1__replay1');
    expect(raw['name']).toBe('notify.send');
    const data = JSON.parse(raw['data']!) as {
      payload: { secret: string };
      envelope: { tenantId: string; actorId: string };
    };
    expect(data.payload.secret).toBe(SECRET_PAYLOAD);
    expect(data.envelope.tenantId).toBe(A.id);
    expect(data.envelope.actorId).toBe(sreId);

    const rows = await auditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_type: 'PLATFORM_OPERATOR',
      actor_id: sreId,
      tenant: A.id,
      resource_type: 'dlq_job',
      resource_id: 'notifications/dl-1',
      detail: {
        queue: 'notifications',
        jobId: 'dl-1',
        replayJobId: 'dl-1__replay1',
        replayCount: 1,
        reason: 'downstream fixed (INC-7)',
        force: false,
      },
    });
    expect(rows[0].ip).not.toBeNull();
    expect(JSON.stringify(rows[0])).not.toContain(SECRET_PAYLOAD);

    const pts = await metricPoints('dlq.replay.count');
    expect(pts.find((p) => p.attributes['queue'] === 'notifications')?.value).toBe(1);

    // the list now shows the replay count, never the key
    const l = await http('GET', '/api/v1/platform/dlq?queue=notifications', {
      token: op('sub-sre'),
    });
    expect(l.json['items'][0]).toMatchObject({ jobId: 'dl-1', replayCount: 1 });
    expect(JSON.stringify(l.json)).not.toContain('replay-key-0001');
  });

  it('idempotent per Idempotency-Key: the same key answers the same 202, enqueues once, audits once, counts once', async () => {
    const again = await replay('dl-1', 'replay-key-0001', { reason: 'downstream fixed (INC-7)' });
    expect(again.status).toBe(202);
    expect(again.json).toEqual({
      queue: 'notifications',
      jobId: 'dl-1',
      replayJobId: 'dl-1__replay1',
      replayCount: 1,
    });
    expect(await redisQ.keys('bull:notifications:dl-1__replay*')).toHaveLength(1);
    expect(await auditRows()).toHaveLength(1);
    const pts = await metricPoints('dlq.replay.count');
    expect(pts.find((p) => p.attributes['queue'] === 'notifications')?.value).toBe(1);
  });

  it('distinct keys count as distinct replays (…__replay2, …__replay3); the 4th is 409 CONFLICT_STATE', async () => {
    const r2 = await replay('dl-1', 'replay-key-0002', { reason: 'second try', force: false });
    const r3 = await replay('dl-1', 'replay-key-0003', { reason: 'third try' });
    expect([r2.json['replayJobId'], r3.json['replayJobId']]).toEqual([
      'dl-1__replay2',
      'dl-1__replay3',
    ]);
    problem(await replay('dl-1', 'replay-key-0004', { reason: 'too many' }), 409, 'CONFLICT_STATE');
    expect(await redisQ.exists('bull:notifications:dl-1__replay4')).toBe(0);
    expect(await auditRows()).toHaveLength(3);
    // a duplicate key still answers after the cap
    expect((await replay('dl-1', 'replay-key-0002', { reason: 'second try' })).status).toBe(202);
  });

  it('force: true is recorded in the audit row', async () => {
    const r = await replay('dl-2', 'replay-key-force1', {
      reason: 'operator override',
      force: true,
    });
    expect(r.status).toBe(202);
    const rows = await auditRows();
    expect(rows.at(-1)?.detail).toMatchObject({ jobId: 'dl-2', force: true });
  });

  it('if the platform audit cannot be written the failure is surfaced (no silent success)', async () => {
    // control_rw loses INSERT on the events table for a moment; the replay job was already enqueued by then,
    // but the request must not answer 2xx without its audit row.
    await admin.query('REVOKE INSERT ON control.platform_audit_events FROM control_rw');
    try {
      const r = await replay('dl-3', 'replay-key-noaudit', { reason: 'audit down' });
      expect(r.status).toBeGreaterThanOrEqual(500);
    } finally {
      await admin.query('GRANT INSERT ON control.platform_audit_events TO control_rw');
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('API-066 GET /api/v1/platform/kms/telemetry', () => {
  const T = '/api/v1/platform/kms/telemetry';
  const month = utcMonth(new Date());

  it('401 / 401 unknown operator; no snapshot yet is 404 NOT_FOUND_RESOURCE', async () => {
    problem(await http('GET', T), 401);
    problem(await http('GET', T, { token: op('sub-ghost') }), 401);
    problem(await http('GET', T, { token: op('sub-ro') }), 404, 'NOT_FOUND_RESOURCE');
  });

  it('after JOB-019 ran against LocalStack KMS: every operator role reads the real inventory (class/env/region) and request counters', async () => {
    const store = new RedisKmsTelemetryStore(platform.shared.redisControl);
    const inv = new AwsKmsInventoryReader(new Map([[REGION, kms]]));
    const direct = await inv.inventory();
    await collectKmsTelemetry({
      inventory: inv,
      store,
      drainTally: () => ({ requests: 40, throttled: 3 }),
    });
    for (const who of ['sub-admin', 'sub-sre', 'sub-ro']) {
      const r = await http('GET', T, { token: op(who) });
      expect(r.status, `${who} ${JSON.stringify(r.json)}`).toBe(200);
      expect(r.json['month']).toBe(month);
      expect(r.json['keys']['total']).toBe(direct.total);
      expect(r.json['keys']['byRegion']).toEqual({ [REGION]: direct.total });
      // two provisioned tenants: KEK-A + KEK-B each, and the platform Class C key
      expect(r.json['keys']['byClass']).toMatchObject({ A: 2, B: 2, C: 1 });
      expect(r.json['keys']['byEnv']).toEqual({ [EMS_ENV]: 5 });
      expect(r.json['requests']['total']).toBeGreaterThanOrEqual(40);
      expect(r.json['requests']['throttled']).toBeGreaterThanOrEqual(3);
      // no prices / no quota configured: nothing is invented
      expect(r.json['cost']).toMatchObject({ status: 'PRICE_NOT_CONFIGURED', estimate: null });
      expect(r.json['quota']).toEqual({ keyLimit: null, keyUsed: direct.total, keyUseRatio: null });
    }
  });

  it('?month=: explicit month selects it; malformed is 422; a month without data is 404', async () => {
    expect((await http('GET', `${T}?month=${month}`, { token: op('sub-ro') })).status).toBe(200);
    problem(
      await http('GET', `${T}?month=2026-13`, { token: op('sub-ro') }),
      422,
      'VALIDATION_FAILED',
    );
    problem(await http('GET', `${T}?month=2026-1`, { token: op('sub-ro') }), 422);
    problem(await http('GET', `${T}?month=2001-01`, { token: op('sub-ro') }), 404);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('API-045 GET /api/v1/audit/events', () => {
  const E = '/api/v1/audit/events';
  let allSeqsA: number[] = [];

  beforeAll(async () => {
    // 14 audited mutations by A's admin through the real pipeline (client IP is captured, KEK-B encrypted)
    for (let i = 0; i < 14; i++) {
      const r = await http('POST', '/api/v1/users/invitations', {
        token: A.adminToken,
        headers: ik(),
        body: {
          email: `hire${String(i)}@acme.example.test`,
          displayName: `Hire ${String(i)}`,
          locale: 'en',
        },
      });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
    }
    await http('POST', '/api/v1/users/invitations', {
      token: B.adminToken,
      headers: ik(),
      body: { email: 'only-b@globex.example.test', displayName: 'Only B', locale: 'en' },
    });
    // an AUDITOR (holds audit.event.read AND audit.event.read_ip; TENANT_ADMIN holds only read)
    const roles = await http('GET', '/api/v1/authz/roles?limit=100', { token: A.adminToken });
    const auditorRole = (roles.json['items'] as { id: string; code: string }[]).find(
      (x) => x.code === 'AUDITOR',
    )!;
    await tenantApi.deps.identity.users.invite(
      sysCtx(A.id),
      {
        email: 'auditor@acme.example.test',
        displayName: 'Audrey Auditor',
        locale: 'en',
        roleAssignments: [{ roleId: auditorRole.id, scopeType: 'TENANT' }],
      },
      { sourceChannel: 'API' },
    );
    auditorToken = await bootstrapLogin(A.id, 'sub-auditor', 'auditor@acme.example.test');
    for (const t of [A.id, B.id])
      await drainTenantChain({ tenantTx: tenantTxHandle.tenantTx as never }, t, 50);
    const seqs = await admin.query<{ seq: string }>(
      'SELECT seq::text FROM app.audit_events WHERE tenant_id=$1 ORDER BY seq::bigint',
      [A.id],
    );
    allSeqsA = seqs.rows.map((r) => Number(r.seq));
  }, 120_000);

  it('401 without a token; a tenant user without audit.event.read is 403', async () => {
    problem(await http('GET', E), 401);
    const inv = await http('POST', '/api/v1/users/invitations', {
      token: A.adminToken,
      headers: ik(),
      body: { email: 'plain@acme.example.test', displayName: 'Plain', locale: 'en' },
    });
    expect(inv.status).toBe(201);
    const plain = await bootstrapLogin(A.id, 'sub-plain', 'plain@acme.example.test');
    problem(await http('GET', E, { token: plain }), 403);
  });

  it('chain has at least 14 audited events for A (precondition of the paging tests)', () => {
    expect(allSeqsA.length).toBeGreaterThanOrEqual(14);
  });

  it('TENANT_ADMIN (no read_ip): client IPs are masked; hashes are hex; the read is a sensitive-read audit row', async () => {
    const r = await http('GET', `${E}?limit=200`, { token: A.adminToken });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const items = r.json['items'] as {
      seq: number;
      action: string;
      clientIp: string | null;
      hash: string;
      prevHash: string;
    }[];
    expect(items.length).toBe(allSeqsA.length);
    const withIp = items.filter((i) => i.clientIp !== null);
    expect(withIp.length).toBeGreaterThanOrEqual(14);
    expect(withIp.every((i) => i.clientIp === '***')).toBe(true);
    expect(
      items.every((i) => /^[0-9a-f]{64}$/.test(i.hash) && /^[0-9a-f]{64}$/.test(i.prevHash)),
    ).toBe(true);
    expect(JSON.stringify(r.json)).not.toContain('127.0.0.1');

    await drainTenantChain({ tenantTx: tenantTxHandle.tenantTx as never }, A.id);
    const sr = await admin.query(
      `SELECT fields_read, resource_id FROM app.audit_events
        WHERE tenant_id=$1 AND action='audit.event.read' AND sensitive_read ORDER BY seq::bigint DESC LIMIT 1`,
      [A.id],
    );
    expect(sr.rows[0]).toMatchObject({ resource_id: 'search', fields_read: ['audit_events'] });
  });

  it('AUDITOR (audit.event.read_ip): the same events carry the DECRYPTED client IP (KekBClientIpCipher.decrypt), not the mask', async () => {
    const admin200 = await http('GET', `${E}?limit=14`, { token: A.adminToken });
    const r = await http('GET', `${E}?limit=14`, { token: auditorToken });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const items = r.json['items'] as { seq: number; hash: string; clientIp: string | null }[];
    const withIp = items.filter((i) => i.clientIp !== null);
    expect(withIp.length).toBeGreaterThan(0);
    for (const i of withIp) expect(i.clientIp).toMatch(/^(::ffff:)?127\.0\.0\.1$|^::1$/);
    // same rows, same hashes as the masked view
    expect(items.map((i) => i.hash)).toEqual(
      (admin200.json['items'] as { hash: string }[]).map((i) => i.hash),
    );
    // the stored value is ciphertext, never the plaintext IP
    const enc = await admin.query<{ b: Buffer }>(
      `SELECT client_ip_enc AS b FROM app.audit_events WHERE tenant_id=$1 AND client_ip_enc IS NOT NULL LIMIT 1`,
      [A.id],
    );
    expect(enc.rows[0]!.b.includes(Buffer.from('127.0.0.1'))).toBe(false);

    await drainTenantChain({ tenantTx: tenantTxHandle.tenantTx as never }, A.id);
    const sr = await admin.query(
      `SELECT fields_read, actor_id FROM app.audit_events
        WHERE tenant_id=$1 AND action='audit.event.read' AND sensitive_read ORDER BY seq::bigint DESC LIMIT 1`,
      [A.id],
    );
    expect(sr.rows[0]!.fields_read).toEqual(['audit_events', 'client_ip']);
  });

  it('tenant isolation: B sees only its own events; none of A are visible and the cursor cannot cross tenants', async () => {
    const rb = await http('GET', `${E}?limit=200`, { token: B.adminToken });
    expect(rb.status).toBe(200);
    const bRows = await admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM app.audit_events WHERE tenant_id=$1 AND at >= now() - interval '92 days'`,
      [B.id],
    );
    expect(rb.json['items']).toHaveLength(bRows.rows[0]!.n);
    const ra = await http('GET', `${E}?limit=200`, { token: A.adminToken });
    const aHashes = new Set((ra.json['items'] as { hash: string }[]).map((i) => i.hash));
    for (const i of rb.json['items'] as { hash: string }[]) expect(aHashes.has(i.hash)).toBe(false);
    expect(JSON.stringify(rb.json)).not.toContain('hire0@acme');
  });

  it('filters: resourceType/actorId narrow the result; from/to and limit are validated (422)', async () => {
    const inv = await http('GET', `${E}?action=x&resourceType=user_account&limit=200`, {
      token: A.adminToken,
    });
    expect(inv.status).toBe(200);
    expect(
      (inv.json['items'] as { resource: { type: string } }[]).every(
        (i) => i.resource.type === 'user_account',
      ),
    ).toBe(true);
    const none = await http('GET', `${E}?actorId=nobody&limit=200`, { token: A.adminToken });
    expect(none.json['items']).toEqual([]);
    problem(await http('GET', `${E}?limit=0`, { token: A.adminToken }), 422);
    problem(await http('GET', `${E}?limit=abc`, { token: A.adminToken }), 422);
    problem(await http('GET', `${E}?from=garbage`, { token: A.adminToken }), 422);
    const now = new Date();
    problem(
      await http(
        'GET',
        `${E}?from=${new Date(now.getTime() - 100 * 86_400_000).toISOString()}&to=${now.toISOString()}`,
        { token: A.adminToken },
      ),
      422,
    );
    problem(
      await http(
        'GET',
        `${E}?from=${now.toISOString()}&to=${new Date(now.getTime() - 1000).toISOString()}`,
        {
          token: A.adminToken,
        },
      ),
      422,
    );
    problem(await http('GET', `${E}?cursor=!!!`, { token: A.adminToken }), 422);
  });

  it('keyset paging returns every event exactly once in ascending numeric seq order (limit 3)', async () => {
    // Regression for the `seq::text AS seq ... ORDER BY seq` defect (fixed: ORDER BY seq::bigint): '10' used to sort before '2'.
    const seen: number[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 40; page++) {
      const r: Res = await http(
        'GET',
        `${E}?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        { token: A.adminToken },
      );
      expect(r.status).toBe(200);
      seen.push(...(r.json['items'] as { seq: number }[]).map((i) => i.seq));
      cursor = r.json['nextCursor'] as string | null;
      if (!cursor) break;
    }
    // Each search is itself audited (sensitive read, LLD §5.4.5), so rows appended while paging may follow the
    // seeded ones: the seeded rows must come first, exactly once and in numeric order, then a contiguous tail.
    expect(seen.slice(0, allSeqsA.length)).toEqual(allSeqsA);
    const tail = seen.slice(allSeqsA.length);
    tail.forEach((n, i) => expect(n).toBe(allSeqsA.length + i + 1));
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe('rate limiting of /api/v1/platform/* (per client IP, "user" scope, STANDARD 120/min)', () => {
  it('the 121st platform request within a minute is 429 RATE_LIMIT_EXCEEDED (even unauthenticated); /healthz is exempt', async () => {
    const cache = new Redis(`${redisBase}/2`);
    try {
      const stale = await cache.keys('rl:*');
      if (stale.length > 0) await cache.del(...stale); // earlier tests of this file share the same client IP

      const statuses: number[] = [];
      for (let i = 0; i < 120; i++)
        statuses.push(
          (
            await http('GET', '/api/v1/platform/dlq?queue=platform&limit=1', {
              token: op('sub-sre'),
            })
          ).status,
        );
      expect(statuses.filter((s) => s === 429)).toEqual([]);
      expect(statuses.every((s) => s === 200)).toBe(true);
      const keys = await cache.keys('rl:user:ip:*');
      expect(keys).toHaveLength(1);

      const limited = await http('GET', '/api/v1/platform/dlq?queue=platform&limit=1', {
        token: op('sub-sre'),
      });
      problem(limited, 429, 'RATE_LIMIT_EXCEEDED');
      expect(Number(limited.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
      expect(limited.headers.get('ratelimit-policy')).toBe('"user";q=120;w=60');
      // the limit sits in front of authentication: an anonymous request from the same IP is limited too
      problem(await http('GET', '/api/v1/platform/kms/telemetry'), 429, 'RATE_LIMIT_EXCEEDED');
      problem(
        await http('POST', '/api/v1/platform/dlq/notifications/dl-1/replay', { body: {} }),
        429,
      );
      expect((await http('GET', '/healthz')).status).toBe(200);
      const m = await metricPoints('rate_limited_total');
      expect(m.some((p) => p.attributes['scope'] === 'user' && p.value >= 1)).toBe(true);
    } finally {
      const left = await cache.keys('rl:*');
      if (left.length > 0) await cache.del(...left);
      cache.disconnect();
    }
  });
});
