// Integration test (needs Docker): JOB-008 `audit.export.tenant` end to end on the production worker
// composition against REAL PostgreSQL 16, Redis 7.4 and LocalStack (S3 with Object Lock + KMS):
//   S05 adapters (AUDIT-B hasher, KEK-B IP cipher) → S04 AuditFacade/chainer → JOB-008 (EnqueueService →
//   `exports` queue → signed-envelope check → KEK-B encrypt → WORM bucket with Object Lock retention →
//   audit_exports ledger). Then the export is read back from S3, decrypted and re-verified by the
//   independent chain verifier. NOT covered: real AWS KMS / S3 / Cloudflare R2 (D-4, OPEN-R0-03).
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import {
  DeleteObjectCommand,
  GetObjectCommand,
  CreateBucketCommand,
  GetObjectRetentionCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { KMS } from '@aws-sdk/client-kms';
import { AuditFacade, verifyChain, type ChainLink, type TenantAuditRow } from '@ems/audit';
import {
  AuditBStateHasher,
  CryptoService,
  KekBClientIpCipher,
  KekBExportCipher,
  KmsClassCKeyResolver,
  PlatformRoTenantKeySource,
  PlatformRoWrappedKeySource,
  TenantSecretKeys,
  classCAlias,
  kmsClientProvider,
} from '@ems/crypto';
import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { PROVISIONING_STEP_JOB, enqueueProvisioning } from '../src/jobs/provisioning-jobs.js';
import { buildCryptoWiring } from '../src/crypto-wiring.js';
import type { ProvisioningService } from '@ems/control-plane';
import { pgControlTx } from '@ems/control-plane';
import { BullMqPublisher } from '@ems/eventing';
import { EnqueueService, envelopeKeyringFromJson, uuidv7, type TenantContext } from '@ems/kernel';
import { S3StorageProvider } from '@ems/storage';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startWorker, type RunningWorker } from '../src/compose.js';
import { loadConfig } from '../src/config.js';
import {
  AUDIT_EXPORT_JOB,
  EXPORT_QUEUE,
  exportSchedulerTick,
  istDateAndHour,
  wormStoreFromProvider,
} from '../src/jobs/export-jobs.js';
import { connectionFromUrl } from '../src/redis-connection.js';

const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const REDIS_IMAGE =
  'redis:7.4.7-alpine@sha256:02f2cc4882f8bf87c79a220ac958f58c700bdec0dfb9b9ea61b62fb0e8f1bfcf';
const LOCALSTACK_IMAGE =
  'localstack/localstack:4.9.2@sha256:59373b4a27dba3ec15c4db0b7455f0cb68c8a42300e2cbbe362b440f9a131697';
const KEYRING = JSON.stringify({ active: 'k1', keys: { k1: randomBytes(32).toString('base64') } });
const REGION = 'ap-south-1';
const CREDS = { accessKeyId: 'test', secretAccessKey: 'test' };
const WORM_BUCKET = 'ems-test-worm';

async function until<T>(fn: () => Promise<T | undefined | false>, ms = 40_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 150));
  }
}

describe('JOB-008 audit export on the worker composition (PG + Redis + LocalStack KMS/S3 Object Lock)', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisC: StartedTestContainer;
  let localstack: StartedTestContainer;
  let appRw: pg.Pool;
  let controlRw: pg.Pool;
  let platformRo: pg.Pool;
  let admin: pg.Pool;
  let s3: S3Client;
  let worker: RunningWorker;
  let publisher: BullMqPublisher;
  let enqueue: EnqueueService;
  let crypto: CryptoService;
  let exportCipher: KekBExportCipher;
  let facade: AuditFacade;
  const logs: string[] = [];
  const idpCalls: string[] = [];
  let provisioning: ProvisioningService;

  const toSql = (q: TemplateStringsArray) =>
    q.reduce((acc, part, i) => (i === 0 ? part : `${acc}$${i}${part}`), '');
  const tenantTx = async <T>(ctx: TenantContext, fn: (tx: never) => Promise<T>): Promise<T> => {
    const c = await appRw.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_tenant', $1, true)", [ctx.tenantId]);
      const tx = {
        $queryRaw: async <R>(q: TemplateStringsArray, ...v: unknown[]) =>
          (await c.query(toSql(q), v)).rows as R,
        $executeRaw: async (q: TemplateStringsArray, ...v: unknown[]) =>
          (await c.query(toSql(q), v)).rowCount ?? 0,
      };
      const r = await fn(tx as never);
      await c.query('COMMIT');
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

  async function provisionedTenant(): Promise<string> {
    const id = uuidv7();
    await controlRw.query(
      `INSERT INTO control.tenants (id, slug, legal_name, status, verified_entity_type, verified_entity_ref)
       VALUES ($1,$2,'Fixture Pvt Ltd','ACTIVE','DOMAIN',$3)`,
      [id, `t-${id.slice(-12)}`, `${id}.example.test`],
    );
    const kms = new KMS({
      region: REGION,
      endpoint: endpointOf(localstack),
      credentials: CREDS,
    });
    const arns: Record<string, string> = {};
    for (const c of ['a', 'b'] as const) {
      const k = await kms.createKey({ KeyUsage: 'ENCRYPT_DECRYPT', MultiRegion: true });
      arns[c] = k.KeyMetadata!.Arn!;
      await controlRw.query(
        `INSERT INTO control.tenant_keys (tenant_id, purpose, key_version, kms_key_arn) VALUES ($1,$2,1,$3)`,
        [id, c === 'a' ? 'KEK_A' : 'KEK_B', arns[c]],
      );
    }
    kms.destroy();
    const secrets = new TenantSecretKeys({
      crypto,
      source: new PlatformRoWrappedKeySource(platformRo),
    });
    await controlRw.query(
      `INSERT INTO control.tenant_keys (tenant_id, purpose, key_version, kms_key_arn, wrapped_material) VALUES ($1,'AUDIT_B',1,$2,$3)`,
      [id, arns.b, await secrets.wrapNewSecret(id, 'AUDIT_B')],
    );
    return id;
  }
  const endpointOf = (c: StartedTestContainer) =>
    `http://${c.getHost()}:${String(c.getMappedPort(4566))}`;

  async function stage(t: string, n: number): Promise<void> {
    for (let i = 0; i < n; i++)
      await tenantTx(ctxFor(t), (tx) =>
        facade.record(tx, ctxFor(t), {
          action: 'org.unit.move',
          resourceType: 'unit',
          resourceId: `unit-${String(i)}`,
          before: { parent: 'a', n: i },
          after: { parent: 'b', n: i },
          sourceChannel: 'API',
          clientIp: '198.51.100.23',
          userAgent: 'vitest',
        }),
      );
  }
  const chained = (t: string, n: number) =>
    until(async () => {
      const { rows } = await admin.query<{ last_seq: string }>(
        'SELECT last_seq::text FROM app.audit_chain_heads WHERE tenant_id=$1',
        [t],
      );
      return Number(rows[0]?.last_seq ?? 0) >= n ? true : undefined;
    });
  const runExport = (t: string) =>
    enqueue.enqueue({
      queue: EXPORT_QUEUE,
      jobName: AUDIT_EXPORT_JOB,
      tenantId: t,
      jobId: `export__${t}__${uuidv7()}`,
      payload: { tenantId: t },
      actorId: 'test',
    });
  const ledger = async (t: string) =>
    (
      await admin.query<{ from_seq: string; to_seq: string; object_key: string; head: string }>(
        `SELECT from_seq::text, to_seq::text, object_key, encode(head_hash,'hex') head
           FROM app.audit_exports WHERE tenant_id=$1 ORDER BY from_seq`,
        [t],
      )
    ).rows;
  const getObject = async (key: string): Promise<Buffer> => {
    const out = await s3.send(
      new GetObjectCommand({ Bucket: WORM_BUCKET, Key: key.replace(/^WORM\//, '') }),
    );
    return Buffer.from(await out.Body!.transformToByteArray());
  };

  beforeAll(async () => {
    // The worker's KMS client uses the default AWS credential chain (IAM role in AWS); LocalStack needs any.
    process.env.AWS_ACCESS_KEY_ID = 'test';
    process.env.AWS_SECRET_ACCESS_KEY = 'test';
    [postgres, redisC, localstack] = await Promise.all([
      new PostgreSqlContainer('postgres:16.16-alpine').withStartupTimeout(120_000).start(),
      new GenericContainer(REDIS_IMAGE).withExposedPorts(6379).start(),
      new GenericContainer(LOCALSTACK_IMAGE)
        .withEnvironment({ SERVICES: 'kms,s3' })
        .withExposedPorts(4566)
        .withWaitStrategy(Wait.forLogMessage('Ready.'))
        .start(),
    ]);
    const passwords = Object.fromEntries(ROLES.map((r) => [r, randomBytes(18).toString('hex')]));
    const su = new pg.Client({ connectionString: postgres.getConnectionUri() });
    await su.connect();
    try {
      await su.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
      for (const r of ROLES) await su.query(`ALTER ROLE ${r} PASSWORD '${passwords[r]}'`);
    } finally {
      await su.end();
    }
    const url = (role: string) =>
      `postgresql://${role}:${passwords[role]}@${postgres.getHost()}:${postgres.getPort()}/${postgres.getDatabase()}`;
    await migrateUp(url('migrator'));
    appRw = new pg.Pool({ connectionString: url('app_rw'), max: 6 });
    controlRw = new pg.Pool({ connectionString: url('control_rw'), max: 4 });
    platformRo = new pg.Pool({ connectionString: url('platform_ro'), max: 3 });
    admin = new pg.Pool({ connectionString: postgres.getConnectionUri(), max: 2 });
    const endpoint = endpointOf(localstack);
    s3 = new S3Client({
      region: REGION,
      endpoint,
      credentials: CREDS,
      forcePathStyle: true,
    });
    await s3.send(
      new CreateBucketCommand({
        Bucket: WORM_BUCKET,
        CreateBucketConfiguration: { LocationConstraint: REGION },
        ObjectLockEnabledForBucket: true,
      }),
    );
    const kms = new KMS({ region: REGION, endpoint, credentials: CREDS });
    const cKey = await kms.createKey({ KeyUsage: 'ENCRYPT_DECRYPT', MultiRegion: true });
    await kms.createAlias({ AliasName: classCAlias('test'), TargetKeyId: cKey.KeyMetadata!.Arn! });
    kms.destroy();
    const provider = kmsClientProvider({ region: REGION, endpoint, credentials: CREDS });
    crypto = new CryptoService({
      keys: new PlatformRoTenantKeySource(platformRo),
      classC: new KmsClassCKeyResolver(provider(REGION), 'test'),
      kms: provider,
    });
    exportCipher = new KekBExportCipher(crypto);
    const secrets = new TenantSecretKeys({
      crypto,
      source: new PlatformRoWrappedKeySource(platformRo),
    });
    facade = new AuditFacade({
      stateHasher: new AuditBStateHasher(secrets),
      ipCipher: new KekBClientIpCipher(crypto),
      tenantTx: tenantTx as never,
    });
    const wormProvider = new S3StorageProvider({
      id: 'localstack-worm',
      kind: 'S3',
      endpoint,
      region: REGION,
      forcePathStyle: true,
      bucketMap: { WORM: WORM_BUCKET },
      credentials: CREDS,
      capabilities: { objectLock: true },
    });
    const redisBase = `redis://${redisC.getHost()}:${String(redisC.getMappedPort(6379))}`;
    const config = loadConfig({
      DATABASE_URL: url('app_rw'),
      PLATFORM_RO_DATABASE_URL: url('platform_ro'),
      CONTROL_RW_DATABASE_URL: url('control_rw'),
      REDIS_QUEUE_URL: `${redisBase}/0`,
      REDIS_CONTROL_URL: `${redisBase}/1`,
      JOB_ENVELOPE_KEYRING_JSON: KEYRING,
      WORKER_ID: 'worker-export',
      EMS_ENV: 'test',
      KMS_ENDPOINT: endpoint,
    });
    worker = await startWorker(config, {
      identityProvisioning: {
        ensureOrganization: (t) => {
          idpCalls.push(`org:${t.slug}`);
          return Promise.resolve();
        },
        inviteFirstAdmin: (t) => {
          idpCalls.push(`invite:${t.email}`);
          return Promise.resolve();
        },
      },
      logger: {
        info: () => undefined,
        warn: () => undefined,
        error: (o, m) => {
          // JOB-016 `control.reconcile` (first tick 5 s after start, then every 60 s) correctly reports the
          // fixture tenants of this file (inserted without routing/storage config and without a saga row) as
          // orphans. Its tick time depends on host speed, so it must not reach the assertions below; the
          // reconcile behaviour itself is covered by control-reconcile.int.test.ts. Every other error still
          // fails `expect(logs).toEqual([])`.
          if (m === 'tenants without routing or storage config') return;
          logs.push(`${m} ${JSON.stringify(o)}`);
        },
      },
      intervals: {
        auditScheduler: 300,
        relayScheduler: 500,
        controlRelay: 500,
        exportScheduler: 3_600_000,
      },
      auditExport: {
        cipher: exportCipher,
        storeFor: () => Promise.resolve(wormStoreFromProvider(wormProvider)),
        wormMode: 'COMPLIANCE',
      },
    });
    provisioning = buildCryptoWiring(config, platformRo).provisioning({
      tx: pgControlTx(controlRw),
      tenantTx: tenantTx as never,
      idp: {
        ensureOrganization: () => Promise.resolve(),
        inviteFirstAdmin: () => Promise.resolve(),
      },
    });
    await controlRw.query(
      `INSERT INTO control.storage_providers (id, kind, endpoint, region, force_path_style, bucket_map, credentials_ref, india_region, probe_status, worm_capable)
       VALUES ('s3-aps1-main','S3',$1,$2,true,'{}','ref/x',true,'PASS',true)`,
      [endpoint, REGION],
    );
    publisher = new BullMqPublisher(connectionFromUrl(`${redisBase}/0`));
    enqueue = new EnqueueService({ port: publisher, keyring: envelopeKeyringFromJson(KEYRING) });
  }, 300_000);

  afterAll(async () => {
    await worker?.stop();
    await publisher?.close();
    s3?.destroy();
    await Promise.all([appRw?.end(), controlRw?.end(), platformRo?.end(), admin?.end()]);
    await Promise.all([postgres?.stop(), redisC?.stop(), localstack?.stop()]);
  });

  it('scheduler tick: nothing before 02:00 IST, one signed job per tenant per IST day after it', async () => {
    const calls: { jobId: string; queue: string }[] = [];
    const fake = { enqueue: (r: { jobId: string; queue: string }) => void calls.push(r) } as never;
    const tenants = { listActiveTenantIds: () => Promise.resolve(['t1']) };
    // 2026-12-15T20:00Z = 01:30 IST (Dec 16) -> too early; 2026-12-15T21:00Z = 02:30 IST (Dec 16)
    expect(istDateAndHour(Date.parse('2026-12-15T20:00:00Z'))).toEqual({
      date: '2026-12-16',
      hour: 1,
    });
    await exportSchedulerTick({
      tenants,
      enqueue: fake,
      now: () => Date.parse('2026-12-15T20:00:00Z'),
    });
    expect(calls).toEqual([]);
    await exportSchedulerTick({
      tenants,
      enqueue: fake,
      now: () => Date.parse('2026-12-15T21:00:00Z'),
    });
    await exportSchedulerTick({
      tenants,
      enqueue: fake,
      now: () => Date.parse('2026-12-15T22:30:00Z'),
    });
    expect(calls.map((c) => [c.queue, c.jobId])).toEqual([
      ['exports', 'export__t1__2026-12-16'],
      ['exports', 'export__t1__2026-12-16'],
    ]);
  });

  it('exports the chain to the WORM bucket: encrypted under KEK-B, Object Lock COMPLIANCE, verifiable from the file; ledger + head advance', async () => {
    const t = await provisionedTenant();
    await stage(t, 9);
    await chained(t, 9);
    await runExport(t);
    const rows = await until(async () => {
      const r = await ledger(t);
      return r.length ? r : undefined;
    });
    expect(rows).toHaveLength(1);
    expect([rows[0]!.from_seq, rows[0]!.to_seq]).toEqual(['1', '9']);

    const cipherText = await getObject(rows[0]!.object_key);
    expect(cipherText[0]).toBe(0x02); // ESDK message
    expect(cipherText.includes(Buffer.from('org.unit.move'))).toBe(false); // not plaintext at rest
    const plain = await exportCipher.decrypt(t, cipherText);
    const links = plain
      .toString()
      .trim()
      .split('\n')
      .map((l) => {
        const { prev_hash, hash, ...row } = JSON.parse(l);
        return { row, prev_hash, hash } as ChainLink<TenantAuditRow>;
      });
    expect(links).toHaveLength(9);
    const v = verifyChain(links);
    expect(v.ok).toBe(true);
    expect(v.headHash).toBe(rows[0]!.head);
    // Rows carry AUDIT-B keyed hashes and a KEK-B encrypted IP, never values (CONF-R0-12).
    expect(links[0]!.row.before_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(links[0]!.row.client_ip_enc).toMatch(/^[0-9a-f]+$/);
    expect(plain.includes(Buffer.from('198.51.100.23'))).toBe(false);

    const manifest = JSON.parse(
      (await getObject(rows[0]!.object_key.replace('.ndjson.enc', '.manifest.json'))).toString(),
    );
    expect(manifest).toMatchObject({
      tenant_id: t,
      from_seq: 1,
      to_seq: 9,
      rows: 9,
      head_hash: v.headHash,
    });

    const key = rows[0]!.object_key.replace(/^WORM\//, '');
    const ret = await s3.send(new GetObjectRetentionCommand({ Bucket: WORM_BUCKET, Key: key }));
    expect(ret.Retention?.Mode).toBe('COMPLIANCE');
    expect(ret.Retention!.RetainUntilDate!.getUTCFullYear()).toBe(new Date().getUTCFullYear() + 8);
    // WORM: even the bucket owner cannot delete the version while the retention runs.
    const head = await s3.send(new GetObjectCommand({ Bucket: WORM_BUCKET, Key: key }));
    await expect(
      s3.send(
        new DeleteObjectCommand({ Bucket: WORM_BUCKET, Key: key, VersionId: head.VersionId! }),
      ),
    ).rejects.toThrow();
    expect(logs).toEqual([]);
  });

  it('a re-run after more rows exports only the new range and chains from the previous export head', async () => {
    const t = await provisionedTenant();
    await stage(t, 3);
    await chained(t, 3);
    await runExport(t);
    await until(async () => ((await ledger(t)).length === 1 ? true : undefined));
    await runExport(t); // nothing pending: no new ledger row
    await stage(t, 2);
    await chained(t, 5);
    await runExport(t);
    const rows = await until(async () => {
      const r = await ledger(t);
      return r.length === 2 ? r : undefined;
    });
    expect(rows.map((r) => [r.from_seq, r.to_seq])).toEqual([
      ['1', '3'],
      ['4', '5'],
    ]);
    const m2 = JSON.parse(
      (await getObject(rows[1]!.object_key.replace('.ndjson.enc', '.manifest.json'))).toString(),
    );
    expect(m2.prev_hash).toBe(rows[0]!.head);
  });

  it('JOB-016: a signed provisioning job is consumed by the worker and the saga reaches COMPLETE on real KMS (IdP = recording fake)', async () => {
    const start = await provisioning.start({
      slug: 'worker-prov',
      legalName: 'Worker Prov Pvt Ltd',
      adminEmail: 'boss@worker-prov.example',
    });
    await enqueueProvisioning(enqueue, start.tenantId);
    const row = await until(async () => {
      const { rows } = await admin.query<{ step: string }>(
        'SELECT step FROM control.provisioning_jobs WHERE tenant_id=$1',
        [start.tenantId],
      );
      return rows[0]?.step === 'COMPLETE' ? rows[0] : undefined;
    }, 60_000);
    expect(row.step).toBe('COMPLETE');
    expect(idpCalls).toEqual(['org:worker-prov', 'invite:boss@worker-prov.example']);
    const keys = await admin.query('SELECT 1 FROM control.tenant_keys WHERE tenant_id=$1', [
      start.tenantId,
    ]);
    expect(keys.rowCount).toBe(5);
    expect(PROVISIONING_STEP_JOB).toBe('control.provisioning.step');
    expect(logs).toEqual([]);
  });
});
