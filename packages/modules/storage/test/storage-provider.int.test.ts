// Integration test (needs Docker): S10-C2 storage adapter, router and capability probe on the REAL stack —
// LocalStack S3 (R0 LLD §14.5 `local`; presigned-URL signature validation ON) and PostgreSQL 16 with
// the §6.2.1 roles and migrations 0001..0011 (control.storage_providers / tenant_storage_configs written
// as control_rw, read as platform_ro).
//
// LLD-R0-TEST-047 storage adapter conformance + capability probe incl. Object Lock deny-delete — here
// on LocalStack S3 only (mechanism). The "pass on CF-R2, S3 ap-south-1, MinIO" runs need provider
// accounts / credentials (D-3, D-4) and stay OPEN. Presign rules (part of TEST-050): TTL ≤ 300 s,
// content type / length / SHA-256 pinned by the signature.
// NOT covered: upload pipeline (TEST-048/049), Cache-Control / cross-tenant 404 on API-051 (TEST-050
// API part), probe persistence + platform audit (PA-1).
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';

import {
  CreateBucketCommand,
  PutBucketLifecycleConfigurationCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  finalObjectKey,
  PlatformRoStorageConfigSource,
  quarantineObjectKey,
  runCapabilityProbe,
  S3StorageProvider,
  s3ProviderFactory,
  StorageRouterService,
  type StorageError,
} from '../public/index.js';

const POSTGRES_IMAGE = 'postgres:16.16-alpine';
// LocalStack 4.9.2 (community image), pinned by digest — the same image as the S05-C1 crypto suite.
const LOCALSTACK_IMAGE =
  'localstack/localstack:4.9.2@sha256:59373b4a27dba3ec15c4db0b7455f0cb68c8a42300e2cbbe362b440f9a131697';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const CREDENTIALS = { accessKeyId: 'test', secretAccessKey: 'test' };
const T1 = '0193e0a0-0000-7000-8000-000000000001';
const T2 = '0193e0a0-0000-7000-8000-000000000002';
const BUCKETS = {
  A: 'ems-test-a',
  B: 'ems-test-b',
  PUBLIC: 'ems-test-public',
  QUARANTINE: 'ems-test-quarantine',
  WORM: 'ems-test-worm',
};
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest();

async function readAll(r: Readable): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const c of r) parts.push(Buffer.from(c as Uint8Array));
  return Buffer.concat(parts);
}
async function reason(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as StorageError).reason ?? String(e);
  }
  return 'OK';
}

describe('S10-C2 storage adapter, router and capability probe (LocalStack S3 + PostgreSQL)', () => {
  let postgres: StartedPostgreSqlContainer;
  let localstack: StartedTestContainer;
  let endpoint: string;
  let platformRo: pg.Pool;
  let controlRw: pg.Pool;
  let admin: S3Client;
  let provider: S3StorageProvider;

  const newProvider = (bucketMap: Record<string, string> = BUCKETS, id = 'minio-local-1') =>
    new S3StorageProvider({
      id,
      kind: 'MINIO',
      endpoint,
      region: 'ap-south-1',
      forcePathStyle: true,
      bucketMap,
      credentials: CREDENTIALS,
    });
  const body = Buffer.from('hello storage');
  const put = (p: S3StorageProvider, key: string, b: Buffer = body, declared = sha(b)) =>
    p.putObject(key, b, {
      sha256: declared,
      contentType: 'application/pdf',
      contentLength: b.length,
      metadata: { tenant: T1 },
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
    endpoint = `http://${localstack.getHost()}:${localstack.getMappedPort(4566)}`;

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
    await migrateUp(url('migrator'), { target: 11 });
    platformRo = new pg.Pool({ connectionString: url('platform_ro'), max: 2 });
    controlRw = new pg.Pool({ connectionString: url('control_rw'), max: 2 });

    admin = new S3Client({
      endpoint,
      region: 'ap-south-1',
      forcePathStyle: true,
      credentials: CREDENTIALS,
    });
    for (const [role, b] of Object.entries(BUCKETS))
      await admin.send(
        new CreateBucketCommand({
          Bucket: b,
          CreateBucketConfiguration: { LocationConstraint: 'ap-south-1' },
          ObjectLockEnabledForBucket: role === 'WORM' ? true : undefined,
        }),
      );
    await admin.send(
      new CreateBucketCommand({
        Bucket: 'ems-test-nolock',
        CreateBucketConfiguration: { LocationConstraint: 'ap-south-1' },
      }),
    );
    // §5.4.10 [LLD-DECISION]: quarantine bucket lifecycle expiry 7 days.
    await admin.send(
      new PutBucketLifecycleConfigurationCommand({
        Bucket: BUCKETS.QUARANTINE,
        LifecycleConfiguration: {
          Rules: [
            { ID: 'expire-7d', Status: 'Enabled', Filter: { Prefix: '' }, Expiration: { Days: 7 } },
          ],
        },
      }),
    );
    provider = newProvider();
  });

  afterAll(async () => {
    provider?.destroy();
    admin?.destroy();
    await platformRo?.end();
    await controlRw?.end();
    await Promise.all([postgres?.stop(), localstack?.stop()]);
  });

  describe('LLD-R0-TEST-047 adapter conformance (IStorageProvider, [BP] §3.4.2)', () => {
    const obj = randomUUID();
    const qKey = quarantineObjectKey('A', T1, obj);
    const fKey = finalObjectKey('A', T1, obj, new Date('2026-12-10T00:00:00Z'));

    it('put → head → get (full and byte range) in the quarantine bucket; metadata round-trips', async () => {
      const r = await put(provider, qKey);
      expect(r).toEqual({
        key: qKey,
        size: body.length,
        sha256: sha(body).toString('hex'),
        versionId: null,
      });
      expect(await provider.headObject(qKey)).toMatchObject({
        key: qKey,
        size: body.length,
        contentType: 'application/pdf',
        metadata: { tenant: T1 },
      });
      expect((await readAll(await provider.getObject(qKey))).equals(body)).toBe(true);
      expect((await readAll(await provider.getObject(qKey, { start: 0, end: 4 }))).toString()).toBe(
        'hello',
      );
    });

    it('the logical key selects the bucket: quarantine object lives at {class}/{tenant}/{object}', async () => {
      const { physicalKey, bucket } = provider.locate(qKey);
      expect(bucket).toBe(BUCKETS.QUARANTINE);
      expect(physicalKey).toBe(`A/${T1}/${obj}`);
    });

    it('objects are write-once: a second put or a copy onto an existing key is ALREADY_EXISTS', async () => {
      expect(await reason(put(provider, qKey, Buffer.from('other content')))).toBe(
        'ALREADY_EXISTS',
      );
      expect((await readAll(await provider.getObject(qKey))).equals(body)).toBe(true);
    });

    it('a body that does not match the declared SHA-256 is refused by the provider', async () => {
      const k = quarantineObjectKey('A', T1, randomUUID());
      expect(await reason(put(provider, k, body, sha(Buffer.from('different'))))).toBe(
        'PROVIDER_ERROR',
      );
      expect(await reason(provider.headObject(k))).toBe('NOT_FOUND');
    });

    it('copyObject promotes quarantine → class bucket at {tenant}/{yyyy}/{mm}/{object}; then quarantine delete', async () => {
      await provider.copyObject(qKey, fKey);
      expect(provider.locate(fKey)).toMatchObject({
        bucket: BUCKETS.A,
        physicalKey: `${T1}/2026/12/${obj}`,
      });
      expect((await readAll(await provider.getObject(fKey))).equals(body)).toBe(true);
      expect(await reason(provider.copyObject(qKey, fKey))).toBe('ALREADY_EXISTS');
      await provider.deleteObject(qKey);
      expect(await reason(provider.headObject(qKey))).toBe('NOT_FOUND');
      expect(await reason(provider.getObject(qKey))).toBe('NOT_FOUND');
    });

    it('listPrefix pages with an opaque cursor and returns logical keys', async () => {
      const prefix = `B/${T2}/2026/12/`;
      const keys: string[] = [];
      for (let i = 0; i < 3; i++) {
        const k = finalObjectKey('B', T2, randomUUID(), new Date('2026-12-01T00:00:00Z'));
        await put(provider, k);
        keys.push(k);
      }
      const page = await provider.listPrefix(prefix);
      expect(page.items.map((x) => x.key).sort()).toEqual(keys.sort());
      expect(page.nextCursor).toBeNull();
      expect((await provider.listPrefix(`B/${T1}/`)).items).toEqual([]);
    });

    it('a streamed body is uploaded with multipart and keeps its exact size', async () => {
      const k = quarantineObjectKey('B', T1, randomUUID());
      const big = Buffer.alloc(9 * 1024 * 1024, 3);
      const r = await provider.putObject(k, Readable.from([big]), {
        sha256: sha(big),
        contentType: 'application/octet-stream',
        contentLength: big.length,
        metadata: {},
      });
      expect(r.size).toBe(big.length);
      expect((await provider.headObject(k)).size).toBe(big.length);
      expect(
        await reason(
          provider.putObject(k, Readable.from([big]), {
            sha256: sha(big),
            contentType: 'application/octet-stream',
            contentLength: big.length,
            metadata: {},
          }),
        ),
      ).toBe('ALREADY_EXISTS');
    });
  });

  describe('presigned URLs (R0 LLD §11.3; TEST-050 presign part)', () => {
    it('PUT works only with the pinned content type and SHA-256; GET returns the bytes', async () => {
      const key = `PUBLIC/${T1}/2026/12/${randomUUID()}`;
      const logo = Buffer.from('png-bytes');
      const url = await provider.presignPut(key, {
        ttlSec: 300,
        contentLengthRange: [logo.length, logo.length],
        contentType: 'image/png',
        sha256: sha(logo),
      });
      expect(url.method).toBe('PUT');
      expect(url.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(300_000);
      expect(new URL(url.url).searchParams.get('X-Amz-Expires')).toBe('300');
      const signed = new URL(url.url).searchParams.get('X-Amz-SignedHeaders') ?? '';
      expect(signed.split(';')).toEqual(
        expect.arrayContaining(['content-type', 'content-length', 'x-amz-checksum-sha256']),
      );
      const headers = Object.fromEntries(
        Object.entries(url.headers).filter(([h]) => h !== 'content-length'),
      );

      const wrongType = await fetch(url.url, {
        method: 'PUT',
        headers: { ...headers, 'content-type': 'text/html' },
        body: logo,
      });
      expect(wrongType.ok).toBe(false);
      const wrongBody = await fetch(url.url, {
        method: 'PUT',
        headers,
        body: Buffer.from('png-bytez'),
      });
      expect(wrongBody.ok).toBe(false);
      const ok = await fetch(url.url, { method: 'PUT', headers, body: logo });
      expect(ok.status).toBe(200);

      const get = await provider.presignGet(key, {
        ttlSec: 60,
        responseDisposition: 'attachment; filename="logo.png"',
      });
      const res = await fetch(get.url);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-disposition')).toBe('attachment; filename="logo.png"');
      expect(Buffer.from(await res.arrayBuffer()).equals(logo)).toBe(true);
    });
  });

  describe('capability probe (R0 LLD §5.4.10, [BP] §3.4.7)', () => {
    it('PASS with Object Lock deny-delete on a WORM bucket → worm_capable', async () => {
      const r = await runCapabilityProbe(provider, BUCKETS);
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
      expect(r.status).toBe('PASS');
      expect(r.wormCapable).toBe(true);
      expect(r.capabilities).toEqual({
        objectLock: true,
        versioning: true,
        lifecycle: true,
        multipart: true,
        presign: true,
        eventNotifications: false,
      });
      expect(r.checks.find((c) => c.name === 'wormDenyDelete:WORM')).toEqual({
        name: 'wormDenyDelete:WORM',
        ok: true,
        detail: 'delete of the locked version refused',
      });
      // Probe objects are removed from every non-WORM bucket.
      for (const role of ['A', 'B', 'PUBLIC', 'QUARANTINE'])
        expect((await provider.listPrefix(`${role}/_probe/${r.runId}/`, null)).items).toEqual([]);
    });

    it('FAIL when the WORM target has no Object Lock → never worm_capable', async () => {
      const p = newProvider({ ...BUCKETS, WORM: 'ems-test-nolock' }, 's3-aps1-nolock');
      try {
        const r = await runCapabilityProbe(p, { ...BUCKETS, WORM: 'ems-test-nolock' });
        expect(r.status).toBe('FAIL');
        expect(r.wormCapable).toBe(false);
        expect(r.capabilities.objectLock).toBe(false);
        expect(r.checks.filter((c) => !c.ok).map((c) => c.name)).toEqual(
          expect.arrayContaining(['versioning:WORM', 'objectLock:WORM']),
        );
      } finally {
        p.destroy();
      }
    });

    it('FAIL when a mapped bucket does not exist (round trip fails)', async () => {
      const p = newProvider({ A: 'ems-test-missing' }, 'cf-r2-broken');
      try {
        const r = await runCapabilityProbe(p, { A: 'ems-test-missing' });
        expect(r.status).toBe('FAIL');
        expect(r.checks.find((c) => c.name === 'roundtrip:A')?.ok).toBe(false);
      } finally {
        p.destroy();
      }
    });
  });

  describe('StorageRouterService on control tables read as platform_ro', () => {
    it('routes a tenant to its primary adapter with the tenant overrides; fallback null; WORM gated by worm_capable', async () => {
      const providerSql = (id: string, kind: string, worm: boolean) =>
        controlRw.query(
          `INSERT INTO control.storage_providers (id, kind, endpoint, region, force_path_style, bucket_map,
             credentials_ref, india_region, probe_status, worm_capable)
           VALUES ($1, $2, $3, 'ap-south-1', true, $4, $5, true, 'PASS', $6)`,
          [id, kind, endpoint, JSON.stringify(BUCKETS), `secret/storage/${id}`, worm],
        );
      await providerSql('minio-local-1', 'MINIO', false);
      await providerSql('s3-aps1-local', 'S3', true);
      for (const [id, slug] of [
        [T1, 'tenant-one'],
        [T2, 'tenant-two'],
      ] as const)
        await controlRw.query(
          `INSERT INTO control.tenants (id, slug, legal_name) VALUES ($1,$2,$2)`,
          [id, slug],
        );
      await controlRw.query(
        `INSERT INTO control.tenant_storage_configs (tenant_id, primary_provider, worm_provider, bucket_map)
         VALUES ($1, 'minio-local-1', 's3-aps1-local', $2),
                ($3, 'minio-local-1', 'minio-local-1', NULL)`,
        [T1, JSON.stringify({ ...BUCKETS, A: BUCKETS.B }), T2],
      );

      const resolved: string[] = [];
      const router = new StorageRouterService(
        new PlatformRoStorageConfigSource(platformRo),
        { resolve: async (ref) => (resolved.push(ref), CREDENTIALS) },
        s3ProviderFactory,
      );
      const r1 = await router.forTenant(T1);
      expect(r1).toMatchObject({
        tenantId: T1,
        residencyMode: 'STANDARD',
        configVersion: 1,
        fallback: null,
      });
      expect(r1.primary.id).toBe('minio-local-1');
      // T1's bucket_map override sends class A to the B bucket.
      expect((r1.primary as S3StorageProvider).locate(`A/${T1}/x`).bucket).toBe(BUCKETS.B);
      expect((await r1.worm()).id).toBe('s3-aps1-local');
      const r2 = await router.forTenant(T2);
      expect((r2.primary as S3StorageProvider).locate(`A/${T2}/x`).bucket).toBe(BUCKETS.A);
      await expect(r2.worm()).rejects.toMatchObject({ reason: 'NOT_WORM_CAPABLE' });
      expect(resolved).toEqual(
        expect.arrayContaining(['secret/storage/minio-local-1', 'secret/storage/s3-aps1-local']),
      );
      // End to end through the routed adapter.
      const k = finalObjectKey('PUBLIC', T2, randomUUID(), new Date());
      await r2.primary.putObject(k, body, {
        sha256: sha(body),
        contentType: 'text/plain',
        contentLength: body.length,
        metadata: {},
      });
      expect((await r2.primary.headObject(k)).size).toBe(body.length);

      await expect(router.forTenant('0193e0a0-0000-7000-8000-0000000000ff')).rejects.toMatchObject({
        reason: 'NOT_PROVISIONED',
      });
      // A disabled primary provider fails closed after invalidation.
      await controlRw.query(
        `UPDATE control.storage_providers SET status = 'DISABLED' WHERE id = 'minio-local-1'`,
      );
      router.invalidate(T2);
      await expect(router.forTenant(T2)).rejects.toMatchObject({ reason: 'PROVIDER_DISABLED' });
    });

    it('platform_ro cannot write the storage config (read-only path)', async () => {
      expect(
        await reason(platformRo.query(`UPDATE control.storage_providers SET status = 'ACTIVE'`)),
      ).not.toBe('OK');
    });
  });
});
