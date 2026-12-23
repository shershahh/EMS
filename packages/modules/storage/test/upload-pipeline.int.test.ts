// Integration test (needs Docker): S10 upload pipeline services on the REAL stack — PostgreSQL 16 with the
// §6.2.1 roles and ALL migrations 0001..0018 (RUNTIME role app_rw, tenant context set per transaction, RLS
// FORCEd) and LocalStack S3 (presigned-URL signature validation ON).
//
//   LLD-R0-TEST-048  upload pipeline SO-01..SO-04 (initiate -> PUT -> complete -> scan -> promote/reject)
//   LLD-R0-TEST-049  quarantine rules: non-PROMOTED objects never downloadable, infected/mismatch rejected
//   LLD-R0-TEST-050  access (API-050/051) authorization, tenant isolation, private-download headers
//   SO-05 expiry sweep (JOB-015), SO-06 soft delete + provider delete (API-052 / JOB-025)
//   Migration 0018: ref.upload_purposes seed `org.entity_document`.
//
// Substitutes (labelled, not product code): the ObjectCipher is a reversible TEST cipher (the real ESDK
// encryption is @ems/crypto, TEST-051); the malware scanner is scripted (the real clamd adapter has its own
// suite, malware-scanner.int.test.ts); the outbox / audit / enqueuer collect calls AFTER COMMIT (their real
// implementations are kernel / audit / eventing packages). `test.*` purposes are TEST SETUP ONLY.
// NOT covered: API-048 content streaming (no service method in this package), HTTP mapping of UploadError.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AccessService,
  LifecycleService,
  MagicByteSniffer,
  S3StorageProvider,
  ScanService,
  UploadError,
  UploadService,
  quarantineObjectKey,
  type IMalwareScanner,
  type IStorageProvider,
  type MalwareVerdict,
  type ObjectAccessAuthorizer,
  type ObjectCipher,
  type StorageContext,
  type StorageTenantTx,
  type StorageTx,
  type TenantStorageRoute,
} from '../public/index.js';

const POSTGRES_IMAGE = 'postgres:16.16-alpine';
const LOCALSTACK_IMAGE =
  'localstack/localstack:4.9.2@sha256:59373b4a27dba3ec15c4db0b7455f0cb68c8a42300e2cbbe362b440f9a131697';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const CREDENTIALS = { accessKeyId: 'test', secretAccessKey: 'test' };
const BUCKETS = {
  A: 'ems-up-a',
  B: 'ems-up-b',
  PUBLIC: 'ems-up-public',
  QUARANTINE: 'ems-up-quarantine',
};
const T1 = '0193e0a0-0000-7000-8000-000000000001';
const T2 = '0193e0a0-0000-7000-8000-000000000002';
const U1 = '0193e0a0-0000-7000-8000-0000000000a1'; // T1 creator
const U2 = '0193e0a0-0000-7000-8000-0000000000a2'; // T1 other user
const U3 = '0193e0a0-0000-7000-8000-0000000000a3'; // T2 user
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const png = (n = 48) => Buffer.concat([PNG_SIG, randomBytes(n)]);
const pdf = (n = 48) => Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(n)]);
const TEST_CT = Buffer.from('TEST-CIPHER:');

interface Ctx extends StorageContext {
  readonly tenantId: string;
}
const ctxOf = (tenantId: string, actorId: string): Ctx => ({
  tenantId,
  actor: { type: 'USER', id: actorId },
  correlationId: `corr-${randomUUID()}`,
});

function txAdapter(client: pg.PoolClient, hooks: (() => void | Promise<void>)[]): StorageTx {
  const toSql = (q: TemplateStringsArray) =>
    q.reduce((acc, part, i) => (i === 0 ? part : `${acc}$${i}${part}`), '');
  return {
    $queryRaw: async <T>(q: TemplateStringsArray, ...v: unknown[]) =>
      (await client.query(toSql(q), v)).rows as T,
    $executeRaw: async (q: TemplateStringsArray, ...v: unknown[]) =>
      (await client.query(toSql(q), v)).rowCount ?? 0,
    afterCommit: (h) => void hooks.push(h),
  };
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return e instanceof UploadError ? e.code : `OTHER:${(e as Error).message}`;
  }
  return 'OK';
}

interface ObjRow {
  status: string;
  scan_status: string;
  reject_reason: string | null;
  key: string;
  quarantine_key: string | null;
  class: string;
  encryption: unknown;
  version: number;
  legal_hold: boolean;
  deleted_at: Date | null;
  sha: string | null;
}

describe('S10 upload pipeline (PostgreSQL app_rw + LocalStack S3)', () => {
  let postgres: StartedPostgreSqlContainer;
  let localstack: StartedTestContainer;
  let appRw: pg.Pool;
  let migrator: pg.Pool;
  let admin: S3Client;
  let provider: S3StorageProvider;
  let failingDeleteProvider: IStorageProvider;

  // collaborators (record AFTER COMMIT)
  const events: {
    tenantId: string;
    eventType: string;
    aggregateId: string;
    payload: Record<string, unknown>;
  }[] = [];
  const audits: { tenantId: string; action: string; resourceId: string; reason?: string }[] = [];
  const sensitiveReads: { resourceId: string; fieldsRead: readonly string[] }[] = [];
  const jobs: Record<string, unknown>[] = [];
  const alerts: Record<string, unknown>[] = [];
  let scanImpl: (b: Uint8Array) => Promise<MalwareVerdict> = async () => ({ status: 'CLEAN' });
  let canRead: ObjectAccessAuthorizer<Ctx>['canRead'] = async () => true;
  let quotaLimit: number | null = null;
  let decryptFails = false;
  let activeProvider: () => IStorageProvider = () => provider;

  const tenantTx: StorageTenantTx<Ctx> = async (ctx, fn) => {
    const c = await appRw.connect();
    const hooks: (() => void | Promise<void>)[] = [];
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_tenant', $1, true)", [ctx.tenantId]);
      const r = await fn(txAdapter(c, hooks));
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
  const router = {
    forTenant: async () => ({ primary: activeProvider() }) as unknown as TenantStorageRoute,
  };
  const outbox = {
    append: async (
      tx: StorageTx,
      c: { tenantId: string },
      e: { aggregateId: string; eventType: string; payload: unknown },
    ) => {
      tx.afterCommit(() => {
        events.push({
          tenantId: c.tenantId,
          eventType: e.eventType,
          aggregateId: e.aggregateId,
          payload: e.payload as Record<string, unknown>,
        });
      });
      return randomUUID();
    },
  };
  const audit = {
    record: async (
      tx: StorageTx,
      c: Ctx,
      e: { action: string; resourceId: string; reason?: string },
    ) => {
      tx.afterCommit(() => {
        audits.push({
          tenantId: c.tenantId,
          action: e.action,
          resourceId: e.resourceId,
          ...(e.reason === undefined ? {} : { reason: e.reason }),
        });
      });
    },
    recordSensitiveRead: async (
      _c: Ctx,
      e: { resourceId: string; fieldsRead: readonly string[] },
    ) => {
      sensitiveReads.push({ resourceId: e.resourceId, fieldsRead: e.fieldsRead });
    },
  };
  // TEST cipher: reversible, prefix-tagged (real ESDK = @ems/crypto).
  const cipher: ObjectCipher<Ctx> = {
    encrypt: async (_c, _k, p) => Buffer.concat([TEST_CT, Buffer.from(p.map((b) => b ^ 0x5a))]),
    decrypt: async (_c, _k, ct) => {
      if (decryptFails) throw new Error('kms unavailable');
      if (!ct.subarray(0, TEST_CT.length).equals(TEST_CT)) throw new Error('bad ciphertext');
      return Buffer.from(ct.subarray(TEST_CT.length).map((b) => b ^ 0x5a));
    },
  };
  const scanner: IMalwareScanner = {
    scan: (b) => scanImpl(b as Uint8Array),
    health: async () => ({
      engineVersion: 'test',
      signatureVersion: null,
      signatureTime: null,
      signatureAgeSec: null,
      ready: true,
    }),
  };
  const upload = new UploadService<Ctx>({
    tenantTx,
    router,
    outbox,
    audit,
    quota: { limitBytes: async () => quotaLimit },
    newId: () => randomUUID(),
  });
  const scan = new ScanService<Ctx>({
    tenantTx,
    router,
    scanner,
    cipher,
    sniffer: new MagicByteSniffer(),
    outbox,
    audit,
    alerts: { infected: (a) => void alerts.push(a) },
  });
  const lifecycle = new LifecycleService<Ctx>({
    tenantTx,
    router,
    audit,
    enqueue: { enqueue: async (r) => void jobs.push(r as unknown as Record<string, unknown>) },
  });
  const access = new AccessService<Ctx>({
    tenantTx,
    router,
    cipher,
    authorizer: { canRead: (...a) => canRead(...a) },
    audit,
  });

  const row = async (tenantId: string, id: string) =>
    (
      await tenantTx(
        ctxOf(tenantId, U1),
        async (tx) =>
          tx.$queryRaw<ObjRow[]>`
          SELECT status, scan_status, reject_reason, key, quarantine_key, class, encryption, version,
                 legal_hold, deleted_at, encode(sha256, 'hex') AS sha
            FROM app.storage_objects WHERE tenant_id = app.current_tenant() AND id = ${id}::uuid`,
      )
    )[0];
  const count = async (tenantId: string, purpose?: string) =>
    Number(
      (
        await tenantTx(
          ctxOf(tenantId, U1),
          async (tx) =>
            tx.$queryRaw<{ n: string }[]>`
            SELECT count(*)::text AS n FROM app.storage_objects
             WHERE tenant_id = app.current_tenant() AND (${purpose ?? null}::text IS NULL OR purpose = ${purpose ?? null})`,
        )
      )[0]!.n,
    );
  const gone = async (key: string) => {
    try {
      await provider.headObject(key);
      return false;
    } catch (e) {
      return (e as { reason?: string }).reason === 'NOT_FOUND';
    }
  };
  const putPresigned = async (
    url: { url: string; headers: Record<string, string> },
    body: Buffer,
  ) =>
    fetch(url.url, {
      method: 'PUT',
      headers: Object.fromEntries(
        Object.entries(url.headers).filter(([h]) => h.toLowerCase() !== 'content-length'),
      ),
      body,
    });
  const initiatePublic = async (c: Ctx, body: Buffer, over: Record<string, unknown> = {}) =>
    upload.initiate(c, {
      purpose: 'test.public_logo',
      fileName: 'logo.png',
      contentType: 'image/png',
      size: body.length,
      sha256: sha(body),
      ...over,
    });
  /** Simulates API-048 (class A/B: bytes stream through the API, encrypted, written to quarantine). */
  const putEncrypted = async (
    c: Ctx,
    objectId: string,
    cls: 'A' | 'B',
    plain: Buffer,
    ct = 'application/pdf',
  ) => {
    const body = await cipher.encrypt(c, cls, plain);
    await provider.putObject(quarantineObjectKey(cls, c.tenantId, objectId), body, {
      sha256: createHash('sha256').update(body).digest(),
      contentType: ct,
      contentLength: body.length,
      metadata: { tenant: c.tenantId },
    });
  };
  /** Initiates a Class B `org.entity_document` (migration 0018 seed) and stores its bytes in quarantine. */
  const stageClassB = async (c: Ctx, plain: Buffer, stored: Buffer = plain) => {
    const r = await upload.initiate(c, {
      purpose: 'org.entity_document',
      fileName: 'gst.pdf',
      contentType: 'application/pdf',
      size: plain.length,
      sha256: sha(plain),
    });
    await putEncrypted(c, r.objectId, 'B', stored);
    return r.objectId;
  };
  /** Backdated PENDING_UPLOAD / other row, inserted as the runtime role under RLS. */
  const insertRow = async (
    c: Ctx,
    o: {
      id: string;
      status?: string;
      cls?: 'A' | 'B' | 'PUBLIC';
      ageSec?: number;
      qkey?: string | null;
      key?: string | null;
      legalHold?: boolean;
      purpose?: string;
    },
  ) =>
    tenantTx(c, async (tx) => {
      const cls = o.cls ?? 'PUBLIC';
      const status = o.status ?? 'PENDING_UPLOAD';
      await tx.$executeRaw`
        INSERT INTO app.storage_objects
          (tenant_id, id, class, purpose, provider_id, key, quarantine_key, sha256, size, content_type,
           status, scan_status, encryption, legal_hold, created_by, created_at)
        VALUES (app.current_tenant(), ${o.id}::uuid, ${cls}, ${o.purpose ?? 'test.public_logo'}, 'minio-local-1',
                ${o.key ?? null}, ${o.qkey ?? null}, decode(${'ab'.repeat(32)}, 'hex'), 10, 'image/png',
                ${status}, ${status === 'PROMOTED' ? 'VERIFIED' : 'PENDING'},
                ${cls === 'PUBLIC' ? null : '{"format":"ESDK"}'}::jsonb, ${o.legalHold ?? false}, ${c.actor.id}::uuid,
                now() - ${o.ageSec ?? 0}::int * interval '1 second')`;
    });

  beforeAll(async () => {
    [postgres, localstack] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).start(),
      new GenericContainer(LOCALSTACK_IMAGE)
        .withEnvironment({ SERVICES: 's3', S3_SKIP_SIGNATURE_VALIDATION: '0' })
        .withExposedPorts(4566)
        .withWaitStrategy(Wait.forLogMessage('Ready.'))
        .start(),
    ]);
    const endpoint = `http://${localstack.getHost()}:${localstack.getMappedPort(4566)}`;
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
    await migrateUp(url('migrator'), { target: 18 });
    appRw = new pg.Pool({ connectionString: url('app_rw'), max: 6 });
    migrator = new pg.Pool({ connectionString: url('migrator'), max: 1 });

    // TEST SETUP ONLY: two extra purposes (PUBLIC and Class A) next to the 0018 seed.
    await migrator.query(`
      INSERT INTO ref.upload_purposes (code, owner_module, data_class, max_bytes, allowed_types, required_permission, retention_record_type) VALUES
        ('test.public_logo', 'org', 'PUBLIC', 1048576, ARRAY['image/png'], 'org.entity.write', 'statutory_returns'),
        ('test.class_a', 'org', 'A', 1048576, ARRAY['application/pdf'], 'org.entity.write', 'statutory_returns')`);
    for (const [t, u] of [
      [T1, U1],
      [T1, U2],
      [T2, U3],
    ] as const)
      await tenantTx(ctxOf(t, u), async (tx) => {
        await tx.$executeRaw`INSERT INTO app.user_accounts (tenant_id, id, login_email_bidx, bidx_key_version, source)
          VALUES (${t}::uuid, ${u}::uuid, ${randomBytes(32)}, 1, 'INVITE')`;
      });

    admin = new S3Client({
      endpoint,
      region: 'ap-south-1',
      forcePathStyle: true,
      credentials: CREDENTIALS,
    });
    for (const b of Object.values(BUCKETS))
      await admin.send(
        new CreateBucketCommand({
          Bucket: b,
          CreateBucketConfiguration: { LocationConstraint: 'ap-south-1' },
        }),
      );
    provider = new S3StorageProvider({
      id: 'minio-local-1',
      kind: 'MINIO',
      endpoint,
      region: 'ap-south-1',
      forcePathStyle: true,
      bucketMap: BUCKETS,
      credentials: CREDENTIALS,
    });
    failingDeleteProvider = new Proxy(provider, {
      get: (t, p, r) =>
        p === 'deleteObject'
          ? async () => Promise.reject(new Error('provider 500'))
          : Reflect.get(t, p, r),
    });
  });
  afterAll(async () => {
    provider?.destroy();
    admin?.destroy();
    await appRw?.end();
    await migrator?.end();
    await Promise.all([postgres?.stop(), localstack?.stop()]);
  });

  describe('migration 0018 seed (ref.upload_purposes)', () => {
    it('seeds exactly org.entity_document with the delegated-decision values; platform.selftest is not seeded', async () => {
      const r = await migrator.query(
        `SELECT code, owner_module, data_class, max_bytes::text, allowed_types, required_permission, retention_record_type
           FROM ref.upload_purposes WHERE code NOT LIKE 'test.%' ORDER BY code`,
      );
      expect(r.rows).toEqual([
        {
          code: 'org.entity_document',
          owner_module: 'org',
          data_class: 'B',
          max_bytes: '10485760',
          allowed_types: ['application/pdf', 'image/png', 'image/jpeg'],
          required_permission: 'org.entity.write',
          retention_record_type: 'statutory_returns',
        },
      ]);
    });
    it('is idempotent (ON CONFLICT DO NOTHING) and the runtime role can read but not write it', async () => {
      const sql = readFileSync(
        new URL('../../../db/migrations/0018_upload_purposes_seed.sql', import.meta.url),
        'utf8',
      );
      await migrator.query(sql);
      expect(
        (
          await migrator.query(
            `SELECT count(*)::int AS n FROM ref.upload_purposes WHERE code = 'org.entity_document'`,
          )
        ).rows[0].n,
      ).toBe(1);
      const c = await appRw.connect();
      try {
        expect(
          (await c.query(`SELECT 1 FROM ref.upload_purposes WHERE code = 'org.entity_document'`))
            .rowCount,
        ).toBe(1);
        await expect(
          c.query(
            `UPDATE ref.upload_purposes SET max_bytes = 1 WHERE code = 'org.entity_document'`,
          ),
        ).rejects.toThrow(/permission denied/);
      } finally {
        c.release();
      }
    });
  });

  describe('SO-01 initiate (API-047)', () => {
    it('PUBLIC: inserts a PENDING_UPLOAD row (no encryption, quarantine key set, key NULL) and returns a presigned PUT within 300 s', async () => {
      const body = png();
      const c = ctxOf(T1, U1);
      const r = await initiatePublic(c, body);
      expect(r.upload.method).toBe('PUT');
      expect(r.upload.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(300_000);
      const db = await row(T1, r.objectId);
      expect(db).toMatchObject({
        status: 'PENDING_UPLOAD',
        scan_status: 'PENDING',
        class: 'PUBLIC',
        encryption: null,
        key: null,
        quarantine_key: `QUARANTINE/PUBLIC/${T1}/${r.objectId}`,
        sha: sha(body),
      });
      expect(audits).toContainEqual({
        tenantId: T1,
        action: 'storage.object.initiated',
        resourceId: r.objectId,
      });
    });
    it('Class B (0018 seed): records encryption {"format":"ESDK"} and points the client at the API stream, no provider URL', async () => {
      const plain = pdf();
      const r = await upload.initiate(ctxOf(T1, U1), {
        purpose: 'org.entity_document',
        fileName: 'gst.pdf',
        contentType: 'application/pdf',
        size: plain.length,
        sha256: sha(plain).toUpperCase(),
      });
      expect(r.upload.url).toBe(`/api/v1/files/uploads/${r.objectId}/content`);
      expect(r.upload.headers).toEqual({});
      const db = await row(T1, r.objectId);
      expect(db).toMatchObject({ class: 'B', encryption: { format: 'ESDK' }, sha: sha(plain) });
    });
    it('rejects every invalid request and writes nothing', async () => {
      const before = await count(T1);
      const c = ctxOf(T1, U1);
      const b = png();
      expect(await code(initiatePublic(c, b, { purpose: 'nope.purpose' }))).toBe(
        'VALIDATION_FAILED',
      );
      expect(await code(initiatePublic(c, b, { contentType: 'application/pdf' }))).toBe(
        'VALIDATION_FAILED',
      );
      expect(await code(initiatePublic(c, b, { size: 1048577 }))).toBe('VALIDATION_FAILED');
      expect(await code(initiatePublic(c, b, { sha256: 'xyz' }))).toBe('VALIDATION_FAILED');
      expect(await code(initiatePublic(c, b, { fileName: '../etc/passwd' }))).toBe(
        'VALIDATION_FAILED',
      );
      expect(await count(T1)).toBe(before);
    });
    it('storage_gb quota: exactly-at-limit passes, over-limit -> QUOTA_EXCEEDED (code storage_gb); other tenants usage is not counted', async () => {
      const c = ctxOf(T2, U3);
      const used = Number(
        (
          await tenantTx(
            c,
            async (tx) => tx.$queryRaw<{ u: string }[]>`
          SELECT coalesce(sum(size),0)::text AS u FROM app.storage_objects
           WHERE tenant_id = app.current_tenant() AND status IN ('PENDING_UPLOAD','QUARANTINED','PROMOTED')`,
          )
        )[0]!.u,
      );
      const b = png(40);
      quotaLimit = used + b.length;
      try {
        const ok = await initiatePublic(c, b);
        expect(ok.objectId).toBeTruthy();
        const err = await initiatePublic(c, png(40)).catch((e: UploadError) => e);
        expect(err).toBeInstanceOf(UploadError);
        expect((err as UploadError).code).toBe('QUOTA_EXCEEDED');
        expect((err as UploadError).params).toEqual({ code: 'storage_gb' });
      } finally {
        quotaLimit = null;
      }
      // unlimited again
      expect((await initiatePublic(c, png(40))).objectId).toBeTruthy();
    });
  });

  describe('SO-02 complete (API-049) + SO-03 scan/promote (JOB-010), PUBLIC end to end', () => {
    it('presigned PUT -> complete -> scan promotes into the final key; quarantine object deleted; EVT-019/020 emitted once each', async () => {
      const body = png();
      const c = ctxOf(T1, U1);
      const r = await initiatePublic(c, body);

      // not uploaded yet
      expect(await code(upload.complete(c, r.objectId))).toBe('STORAGE_UPLOAD_INCOMPLETE');
      expect((await row(T1, r.objectId))!.status).toBe('PENDING_UPLOAD');

      expect((await putPresigned(r.upload, body)).status).toBe(200);
      const dto = await upload.complete(c, r.objectId);
      expect(dto).toMatchObject({
        id: r.objectId,
        status: 'QUARANTINED',
        scanStatus: 'PENDING',
        class: 'PUBLIC',
        size: body.length,
      });
      expect(JSON.stringify(dto)).not.toContain('QUARANTINE/');
      const uploaded = events.filter(
        (e) => e.aggregateId === r.objectId && e.eventType === 'storage.document.uploaded',
      );
      expect(uploaded).toHaveLength(1);
      expect(uploaded[0]!.payload).toMatchObject({
        tenantId: T1,
        objectId: r.objectId,
        sha256: sha(body),
        size: body.length,
        contentType: 'image/png',
        classification: 'public',
        ownerPersonId: U1, // no person yet: falls back to the account id
        source: 'api',
      });

      // complete is idempotent: current state, no second event
      expect((await upload.complete(c, r.objectId)).status).toBe('QUARANTINED');
      expect(
        events.filter(
          (e) => e.aggregateId === r.objectId && e.eventType === 'storage.document.uploaded',
        ),
      ).toHaveLength(1);

      // download before promotion is refused
      expect(await code(access.download(c, r.objectId))).toBe('STORAGE_OBJECT_NOT_READY');

      expect(await scan.scan(c, r.objectId)).toBe('PROMOTED');
      const db = await row(T1, r.objectId);
      expect(db).toMatchObject({ status: 'PROMOTED', scan_status: 'VERIFIED' });
      expect(db!.key).toMatch(new RegExp(`^PUBLIC/${T1}/\\d{4}/\\d{2}/${r.objectId}$`));
      expect(await gone(`QUARANTINE/PUBLIC/${T1}/${r.objectId}`)).toBe(true);
      expect((await provider.headObject(db!.key)).size).toBe(body.length);
      const verified = events.filter(
        (e) => e.aggregateId === r.objectId && e.eventType === 'storage.document.verified',
      );
      expect(verified).toHaveLength(1);
      expect(verified[0]!.payload).toEqual({
        objectId: r.objectId,
        purpose: 'test.public_logo',
        ownerRefType: 'storage_object',
        ownerRefId: r.objectId,
      });

      // scan replay is a no-op (status predicate): no second event, row unchanged
      const v = db!.version;
      expect(await scan.scan(c, r.objectId)).toBe('NOOP');
      expect((await row(T1, r.objectId))!.version).toBe(v);
      expect(
        events.filter(
          (e) => e.aggregateId === r.objectId && e.eventType === 'storage.document.verified',
        ),
      ).toHaveLength(1);

      // PUBLIC download: presigned redirect, bytes retrievable; metadata
      const d = await access.download(c, r.objectId);
      if (d.kind !== 'redirect') throw new Error('expected redirect');
      expect(Buffer.from(await (await fetch(d.url)).arrayBuffer()).equals(body)).toBe(true);
      expect(new URL(d.url).searchParams.get('X-Amz-Expires')).toBe('300');
      expect((await access.metadata(c, r.objectId)).status).toBe('PROMOTED');
    });
    it('complete: only the creator may complete; another user and another tenant get NOT_FOUND_OBJECT (no existence oracle)', async () => {
      const body = png();
      const r = await initiatePublic(ctxOf(T1, U1), body);
      await putPresigned(r.upload, body);
      expect(await code(upload.complete(ctxOf(T1, U2), r.objectId))).toBe('NOT_FOUND_OBJECT');
      expect(await code(upload.complete(ctxOf(T2, U3), r.objectId))).toBe('NOT_FOUND_OBJECT');
      expect(await code(upload.complete(ctxOf(T1, U1), randomUUID()))).toBe('NOT_FOUND_OBJECT');
      expect((await row(T1, r.objectId))!.status).toBe('PENDING_UPLOAD');
    });
    it('complete: stored size different from declared (PUBLIC) -> STORAGE_UPLOAD_INCOMPLETE, row unchanged', async () => {
      const body = png(60);
      const c = ctxOf(T1, U1);
      const r = await initiatePublic(c, body);
      const short = body.subarray(0, body.length - 10);
      await provider.putObject(quarantineObjectKey('PUBLIC', T1, r.objectId), short, {
        sha256: createHash('sha256').update(short).digest(),
        contentType: 'image/png',
        contentLength: short.length,
        metadata: {},
      });
      expect(await code(upload.complete(c, r.objectId))).toBe('STORAGE_UPLOAD_INCOMPLETE');
      expect((await row(T1, r.objectId))!.status).toBe('PENDING_UPLOAD');
    });
    it('concurrent complete calls emit exactly one EVT-019 (idempotent under a race)', async () => {
      const body = png();
      const c = ctxOf(T1, U1);
      const r = await initiatePublic(c, body);
      await putPresigned(r.upload, body);
      const res = await Promise.all([
        upload.complete(c, r.objectId),
        upload.complete(c, r.objectId),
        upload.complete(c, r.objectId),
      ]);
      expect(res.every((d) => d.status === 'QUARANTINED')).toBe(true);
      expect(
        events.filter(
          (e) => e.aggregateId === r.objectId && e.eventType === 'storage.document.uploaded',
        ),
      ).toHaveLength(1);
      expect(
        audits.filter(
          (a) => a.resourceId === r.objectId && a.action === 'storage.object.completed',
        ),
      ).toHaveLength(1);
    });
  });

  describe('Class A/B pipeline (encrypted at rest) and access (API-050/051)', () => {
    it('Class B: complete accepts ciphertext >= declared size; scan decrypts, verifies, promotes; download decrypts with private headers and an audited sensitive read', async () => {
      const plain = pdf(200);
      const c = ctxOf(T1, U1);
      const id = await stageClassB(c, plain);
      // at rest in quarantine the bytes are ciphertext, not plaintext
      const atRest = await provider.getObject(quarantineObjectKey('B', T1, id));
      const chunks: Buffer[] = [];
      for await (const ch of atRest) chunks.push(Buffer.from(ch as Uint8Array));
      expect(Buffer.concat(chunks).includes(plain)).toBe(false);

      expect((await upload.complete(c, id)).status).toBe('QUARANTINED');
      expect(
        events.find((e) => e.aggregateId === id && e.eventType === 'storage.document.uploaded')!
          .payload.classification,
      ).toBe('B');
      expect(await scan.scan(c, id)).toBe('PROMOTED');
      const db = await row(T1, id);
      expect(db!.key).toMatch(new RegExp(`^B/${T1}/`));

      const d = await access.download(c, id);
      if (d.kind !== 'stream') throw new Error('expected stream');
      expect(d.headers['Cache-Control']).toBe('private, no-store');
      expect(d.headers['Content-Disposition']).toBe('attachment');
      expect(d.length).toBe(plain.length);
      const out: Buffer[] = [];
      for await (const ch of d.body) out.push(Buffer.from(ch as Uint8Array));
      expect(Buffer.concat(out).equals(plain)).toBe(true);
      expect(sensitiveReads).toContainEqual({ resourceId: id, fieldsRead: ['content'] });

      const part = await access.download(c, id, { start: 2, end: 5 });
      if (part.kind !== 'stream') throw new Error('expected stream');
      expect(part.range).toEqual({ start: 2, end: 5, total: plain.length });
      expect(
        await code(access.download(c, id, { start: plain.length, end: plain.length + 3 })),
      ).toBe('VALIDATION_FAILED');
    });
    it('Class A (SO-01..03): promoted object lands in the A bucket', async () => {
      const plain = pdf();
      const c = ctxOf(T1, U1);
      const r = await upload.initiate(c, {
        purpose: 'test.class_a',
        fileName: 'a.pdf',
        contentType: 'application/pdf',
        size: plain.length,
        sha256: sha(plain),
      });
      await putEncrypted(c, r.objectId, 'A', plain);
      await upload.complete(c, r.objectId);
      expect(await scan.scan(c, r.objectId)).toBe('PROMOTED');
      expect((await row(T1, r.objectId))!.key).toMatch(new RegExp(`^A/${T1}/`));
    });
    it('tenant isolation: a tenant cannot read metadata, download, complete, scan or delete another tenants object', async () => {
      const id = await stageClassB(ctxOf(T1, U1), pdf());
      await upload.complete(ctxOf(T1, U1), id);
      await scan.scan(ctxOf(T1, U1), id);
      const other = ctxOf(T2, U3);
      expect(await code(access.metadata(other, id))).toBe('NOT_FOUND_OBJECT');
      expect(await code(access.download(other, id))).toBe('NOT_FOUND_OBJECT');
      expect(await code(scan.scan(other, id))).toBe('NOT_FOUND_OBJECT');
      expect(await code(lifecycle.requestDelete(other, id, { canDeleteAny: true }))).toBe(
        'NOT_FOUND_OBJECT',
      );
      expect(await code(lifecycle.deleteProviderObject(other, id))).toBe('OK'); // not visible -> NOOP
      expect(await lifecycle.deleteProviderObject(other, id)).toBe('NOOP');
      expect((await row(T1, id))!.status).toBe('PROMOTED');
    });
    it('authorization hook: denial and a throwing hook -> AUTHZ_FORBIDDEN for metadata and download (fail closed)', async () => {
      const c = ctxOf(T1, U1);
      const id = await stageClassB(c, pdf());
      await upload.complete(c, id);
      await scan.scan(c, id);
      const reads = sensitiveReads.length;
      const saved = canRead;
      try {
        canRead = async () => false;
        expect(await code(access.metadata(ctxOf(T1, U2), id))).toBe('AUTHZ_FORBIDDEN');
        expect(await code(access.download(ctxOf(T1, U2), id))).toBe('AUTHZ_FORBIDDEN');
        canRead = async () => Promise.reject(new Error('authz down'));
        expect(await code(access.download(c, id))).toBe('AUTHZ_FORBIDDEN');
        expect(sensitiveReads.length).toBe(reads); // no bytes released, nothing audited as read
        canRead = async (cx, t) =>
          cx.actor.id === t.createdBy &&
          t.requiredPermission === 'org.entity.write' &&
          t.objectClass === 'B';
        expect((await access.metadata(c, id)).id).toBe(id);
        expect(await code(access.metadata(ctxOf(T1, U2), id))).toBe('AUTHZ_FORBIDDEN');
      } finally {
        canRead = saved;
      }
    });
  });

  describe('SO-04 reject paths and fail-closed scanning (TEST-049)', () => {
    it('INFECTED: REJECTED + scan_status INFECTED, alert raised, quarantine object and key dropped, never downloadable', async () => {
      const c = ctxOf(T1, U1);
      const id = await stageClassB(c, pdf());
      await upload.complete(c, id);
      scanImpl = async () => ({ status: 'INFECTED', signature: 'Eicar-Test-Signature' });
      try {
        expect(await scan.scan(c, id)).toBe('REJECTED');
      } finally {
        scanImpl = async () => ({ status: 'CLEAN' });
      }
      expect(await row(T1, id)).toMatchObject({
        status: 'REJECTED',
        scan_status: 'INFECTED',
        reject_reason: 'INFECTED',
        quarantine_key: null,
        key: null,
      });
      expect(alerts).toContainEqual({
        tenantId: T1,
        objectId: id,
        purpose: 'org.entity_document',
        signature: 'Eicar-Test-Signature',
      });
      expect(
        events.find((e) => e.aggregateId === id && e.eventType === 'storage.document.rejected')!
          .payload,
      ).toEqual({
        objectId: id,
        purpose: 'org.entity_document',
        reason: 'INFECTED',
      });
      expect(audits).toContainEqual({
        tenantId: T1,
        action: 'storage.object.rejected',
        resourceId: id,
        reason: 'INFECTED',
      });
      expect(await gone(quarantineObjectKey('B', T1, id))).toBe(true);
      const err = await access.download(c, id).catch((e: UploadError) => e);
      expect((err as UploadError).code).toBe('STORAGE_OBJECT_REJECTED');
      expect((err as UploadError).params).toEqual({ reason: 'INFECTED' });
      // replay of the job on a REJECTED row is a no-op
      expect(await scan.scan(c, id)).toBe('NOOP');
    });
    it('malware check runs before SHA / type checks (an infected file with a wrong hash is INFECTED)', async () => {
      const c = ctxOf(T1, U1);
      const plain = pdf();
      const id = await stageClassB(c, plain, pdf());
      await upload.complete(c, id);
      scanImpl = async () => ({ status: 'INFECTED', signature: 'X' });
      try {
        expect(await scan.scan(c, id)).toBe('REJECTED');
      } finally {
        scanImpl = async () => ({ status: 'CLEAN' });
      }
      expect((await row(T1, id))!.reject_reason).toBe('INFECTED');
    });
    it('SHA mismatch (same length, different bytes) -> REJECTED / scan_status REJECTED / SHA_MISMATCH, no alert', async () => {
      const c = ctxOf(T1, U1);
      const declared = pdf(64);
      const actual = Buffer.concat([
        declared.subarray(0, declared.length - 1),
        Buffer.from([declared.at(-1)! ^ 0xff]),
      ]);
      const id = await stageClassB(c, declared, actual);
      await upload.complete(c, id);
      const nAlerts = alerts.length;
      expect(await scan.scan(c, id)).toBe('REJECTED');
      expect(await row(T1, id)).toMatchObject({
        status: 'REJECTED',
        scan_status: 'REJECTED',
        reject_reason: 'SHA_MISMATCH',
        quarantine_key: null,
      });
      expect(alerts.length).toBe(nAlerts);
      expect(await gone(quarantineObjectKey('B', T1, id))).toBe(true);
    });
    it('length mismatch (declared smaller than uploaded plaintext) -> SHA_MISMATCH', async () => {
      const c = ctxOf(T1, U1);
      const declared = pdf(32);
      const longer = Buffer.concat([declared, Buffer.from('extra')]);
      const id = await stageClassB(c, declared, longer);
      await upload.complete(c, id);
      expect(await scan.scan(c, id)).toBe('REJECTED');
      expect((await row(T1, id))!.reject_reason).toBe('SHA_MISMATCH');
    });
    it('TYPE mismatch (hash matches but bytes are not the declared PDF) -> TYPE_MISMATCH', async () => {
      const c = ctxOf(T1, U1);
      const exe = Buffer.concat([Buffer.from('MZ'), randomBytes(64)]);
      const id = await stageClassB(c, exe);
      await upload.complete(c, id);
      expect(await scan.scan(c, id)).toBe('REJECTED');
      expect(await row(T1, id)).toMatchObject({
        status: 'REJECTED',
        reject_reason: 'TYPE_MISMATCH',
        scan_status: 'REJECTED',
      });
    });
    it('scanner outage / decrypt failure: the job throws, the object stays QUARANTINED with its quarantine object, never auto-promoted; a retry then promotes', async () => {
      const c = ctxOf(T1, U1);
      const id = await stageClassB(c, pdf());
      await upload.complete(c, id);
      scanImpl = async () => Promise.reject(new Error('clamd unavailable'));
      try {
        await expect(scan.scan(c, id)).rejects.toThrow('clamd unavailable');
      } finally {
        scanImpl = async () => ({ status: 'CLEAN' });
      }
      expect(await row(T1, id)).toMatchObject({
        status: 'QUARANTINED',
        scan_status: 'PENDING',
        key: null,
      });
      expect(await gone(quarantineObjectKey('B', T1, id))).toBe(false);
      decryptFails = true;
      try {
        await expect(scan.scan(c, id)).rejects.toThrow('kms unavailable');
      } finally {
        decryptFails = false;
      }
      expect((await row(T1, id))!.status).toBe('QUARANTINED');
      expect(await scan.scan(c, id)).toBe('PROMOTED');
    });
    it('retry recovery: quarantine already moved but the DB update was lost -> scan completes the promotion; moved + no final object -> INCOMPLETE', async () => {
      const c = ctxOf(T1, U1);
      const id = await stageClassB(c, pdf());
      await upload.complete(c, id);
      const q = quarantineObjectKey('B', T1, id);
      const createdAt = new Date(
        (
          await tenantTx(
            c,
            async (tx) =>
              tx.$queryRaw<
                { t: string }[]
              >`SELECT created_at::text AS t FROM app.storage_objects WHERE tenant_id = app.current_tenant() AND id = ${id}::uuid`,
          )
        )[0]!.t,
      );
      const fin = `B/${T1}/${String(createdAt.getUTCFullYear()).padStart(4, '0')}/${String(createdAt.getUTCMonth() + 1).padStart(2, '0')}/${id}`;
      await provider.copyObject(q, fin);
      await provider.deleteObject(q);
      expect(await scan.scan(c, id)).toBe('PROMOTED');
      expect((await row(T1, id))!.key).toBe(fin);

      const lost = await stageClassB(c, pdf());
      await upload.complete(c, lost);
      await provider.deleteObject(quarantineObjectKey('B', T1, lost));
      expect(await code(scan.scan(c, lost))).toBe('STORAGE_UPLOAD_INCOMPLETE');
      expect((await row(T1, lost))!.status).toBe('QUARANTINED');
    });
    it('scan of a PENDING_UPLOAD object is a no-op (it is not quarantined yet)', async () => {
      const c = ctxOf(T1, U1);
      const r = await initiatePublic(c, png());
      expect(await scan.scan(c, r.objectId)).toBe('NOOP');
      expect((await row(T1, r.objectId))!.status).toBe('PENDING_UPLOAD');
    });
    it('PUBLIC with a type mismatch: only PNG bytes pass as image/png', async () => {
      const c = ctxOf(T1, U1);
      const fake = pdf(32); // declared image/png
      const r = await initiatePublic(c, fake);
      expect((await putPresigned(r.upload, fake)).status).toBe(200);
      await upload.complete(c, r.objectId);
      expect(await scan.scan(c, r.objectId)).toBe('REJECTED');
      expect((await row(T1, r.objectId))!.reject_reason).toBe('TYPE_MISMATCH');
    });
  });

  describe('SO-05 expiry sweep (JOB-015) and SO-06 delete (API-052 / JOB-025)', () => {
    it('expires only PENDING_UPLOAD rows older than ttl + 1 h of THIS tenant and deletes the partial object', async () => {
      const c = ctxOf(T1, U1);
      const old = randomUUID();
      const young = randomUUID();
      const edge = randomUUID();
      const promotedOld = randomUUID();
      const otherTenantOld = randomUUID();
      const qOld = quarantineObjectKey('PUBLIC', T1, old);
      await provider.putObject(qOld, Buffer.from('partial'), {
        sha256: createHash('sha256').update('partial').digest(),
        contentType: 'image/png',
        contentLength: 7,
        metadata: {},
      });
      await insertRow(c, { id: old, ageSec: 3600 + 300 + 60, qkey: qOld });
      await insertRow(c, {
        id: young,
        ageSec: 600,
        qkey: quarantineObjectKey('PUBLIC', T1, young),
      });
      await insertRow(c, { id: edge, ageSec: 3600 + 300 - 120, qkey: null }); // inside the window
      await insertRow(c, {
        id: promotedOld,
        status: 'PROMOTED',
        key: `PUBLIC/${T1}/2025/01/${promotedOld}`,
        ageSec: 86400,
      });
      await insertRow(ctxOf(T2, U3), { id: otherTenantOld, ageSec: 100000 });

      const res = await lifecycle.expireBatch(c);
      expect(res).toEqual({ expired: 1, deleteFailures: 0 });
      expect((await row(T1, old))!.status).toBe('EXPIRED');
      expect((await row(T1, young))!.status).toBe('PENDING_UPLOAD');
      expect((await row(T1, edge))!.status).toBe('PENDING_UPLOAD');
      expect((await row(T1, promotedOld))!.status).toBe('PROMOTED');
      expect((await row(T2, otherTenantOld))!.status).toBe('PENDING_UPLOAD');
      expect(await gone(qOld)).toBe(true);
      // an EXPIRED upload cannot be completed
      expect(await code(upload.complete(c, old))).toBe('CONFLICT_STATE');
      // sweeping again is a no-op; the other tenant is only swept in its own context
      expect(await lifecycle.expireBatch(c)).toEqual({ expired: 0, deleteFailures: 0 });
      expect((await lifecycle.expireBatch(ctxOf(T2, U3))).expired).toBeGreaterThanOrEqual(1);
      expect((await row(T2, otherTenantOld))!.status).toBe('EXPIRED');
    });
    it('honours the batch limit: at most `limit` rows per call, oldest first (SO-05 batch)', async () => {
      const c = ctxOf(T1, U1);
      // Only this test's rows are old enough in T1 at this point (earlier sweeps drained the rest).
      expect((await lifecycle.expireBatch(c, 1000)).expired).toBeGreaterThanOrEqual(0);
      const ids = [randomUUID(), randomUUID(), randomUUID()];
      for (const [i, id] of ids.entries())
        await insertRow(c, {
          id,
          ageSec: 20000 - i * 100,
          qkey: quarantineObjectKey('PUBLIC', T1, id),
        });
      const first = await lifecycle.expireBatch(c, 2);
      expect(first.expired).toBe(2);
      expect((await row(T1, ids[0]!))!.status).toBe('EXPIRED');
      expect((await row(T1, ids[1]!))!.status).toBe('EXPIRED');
      expect((await row(T1, ids[2]!))!.status).toBe('PENDING_UPLOAD');
      expect((await lifecycle.expireBatch(c, 2)).expired).toBe(1);
    });
    it('provider delete failures are counted, not thrown, and do not un-expire the row; NOT_FOUND is not a failure', async () => {
      const c = ctxOf(T1, U1);
      const withObj = randomUUID();
      const missing = randomUUID();
      const q = quarantineObjectKey('PUBLIC', T1, withObj);
      await provider.putObject(q, Buffer.from('p'), {
        sha256: createHash('sha256').update('p').digest(),
        contentType: 'image/png',
        contentLength: 1,
        metadata: {},
      });
      await insertRow(c, { id: withObj, ageSec: 30000, qkey: q });
      activeProvider = () => failingDeleteProvider;
      try {
        expect(await lifecycle.expireBatch(c, 10)).toEqual({ expired: 1, deleteFailures: 1 });
      } finally {
        activeProvider = () => provider;
      }
      expect((await row(T1, withObj))!.status).toBe('EXPIRED');
      await insertRow(c, {
        id: missing,
        ageSec: 30000,
        qkey: quarantineObjectKey('PUBLIC', T1, missing),
      });
      expect(await lifecycle.expireBatch(c, 10)).toEqual({ expired: 1, deleteFailures: 0 });
    });
    it('delete: owner or holder of storage.object.delete only; soft delete + audit + JOB-025 enqueue with a deduplicating job id', async () => {
      const c = ctxOf(T1, U1);
      const id = await stageClassB(c, pdf());
      await upload.complete(c, id);
      await scan.scan(c, id);
      const key = (await row(T1, id))!.key as string;

      expect(await code(lifecycle.requestDelete(ctxOf(T1, U2), id, { canDeleteAny: false }))).toBe(
        'AUTHZ_FORBIDDEN',
      );
      expect((await row(T1, id))!.status).toBe('PROMOTED');
      expect(
        jobs.filter((j) => (j as { jobId?: string }).jobId === `storage-delete__${id}`),
      ).toHaveLength(0);

      await lifecycle.requestDelete(ctxOf(T1, U2), id, { canDeleteAny: true }); // admin with the permission
      const db = await row(T1, id);
      expect(db).toMatchObject({ status: 'DELETED' });
      expect(db!.deleted_at).toBeTruthy();
      expect(
        audits.filter((a) => a.resourceId === id && a.action === 'storage.object.deleted'),
      ).toHaveLength(1);
      expect(jobs.at(-1)).toEqual({
        queue: 'documents',
        jobName: 'storage.object.delete_provider',
        tenantId: T1,
        jobId: `storage-delete__${id}`,
        payload: { tenantId: T1, objectId: id },
        actorId: U2,
        attempts: 4,
      });
      // repeat: no second audit, re-enqueue with the same job id
      await lifecycle.requestDelete(c, id, { canDeleteAny: false });
      expect(
        audits.filter((a) => a.resourceId === id && a.action === 'storage.object.deleted'),
      ).toHaveLength(1);
      expect(
        jobs.filter((j) => (j as { jobId?: string }).jobId === `storage-delete__${id}`),
      ).toHaveLength(2);

      // a deleted object is not downloadable
      expect(await code(access.download(c, id))).toBe('NOT_FOUND_OBJECT');
      // JOB-025: provider object deleted; idempotent on replay
      expect(await gone(key)).toBe(false);
      expect(await lifecycle.deleteProviderObject(c, id)).toBe('DELETED');
      expect(await gone(key)).toBe(true);
      expect(await lifecycle.deleteProviderObject(c, id)).toBe('DELETED');
    });
    it('delete state rules: unknown -> NOT_FOUND_OBJECT; QUARANTINED / PENDING -> CONFLICT_STATE; legal hold -> CONFLICT_STATE and the provider object stays; JOB-025 never touches a non-DELETED row', async () => {
      const c = ctxOf(T1, U1);
      expect(await code(lifecycle.requestDelete(c, randomUUID(), { canDeleteAny: true }))).toBe(
        'NOT_FOUND_OBJECT',
      );
      const pending = (await initiatePublic(c, png())).objectId;
      expect(await code(lifecycle.requestDelete(c, pending, { canDeleteAny: true }))).toBe(
        'CONFLICT_STATE',
      );

      const held = randomUUID();
      const heldKey = `PUBLIC/${T1}/2026/12/${held}`;
      await provider.putObject(heldKey, Buffer.from('held'), {
        sha256: createHash('sha256').update('held').digest(),
        contentType: 'image/png',
        contentLength: 4,
        metadata: {},
      });
      await insertRow(c, { id: held, status: 'PROMOTED', key: heldKey, legalHold: true });
      const n = jobs.length;
      expect(await code(lifecycle.requestDelete(c, held, { canDeleteAny: true }))).toBe(
        'CONFLICT_STATE',
      );
      expect(jobs.length).toBe(n);
      expect((await row(T1, held))!.status).toBe('PROMOTED');
      expect(await lifecycle.deleteProviderObject(c, held)).toBe('NOOP');
      expect(await gone(heldKey)).toBe(false);
      expect(await lifecycle.deleteProviderObject(c, pending)).toBe('NOOP');
      expect(await lifecycle.deleteProviderObject(c, randomUUID())).toBe('NOOP');
    });
    it('the DB refuses DELETED + legal hold (CHECK) even bypassing the service', async () => {
      const c = ctxOf(T1, U1);
      const id = randomUUID();
      await insertRow(c, {
        id,
        status: 'PROMOTED',
        key: `PUBLIC/${T1}/2026/12/${id}`,
        legalHold: true,
      });
      await expect(
        tenantTx(
          c,
          async (tx) =>
            tx.$executeRaw`UPDATE app.storage_objects SET status = 'DELETED' WHERE tenant_id = app.current_tenant() AND id = ${id}::uuid`,
        ),
      ).rejects.toThrow(/check constraint/i);
    });
  });
});
