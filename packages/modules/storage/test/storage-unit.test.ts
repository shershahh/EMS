// Unit tests (no Docker, no network): S10-C2 key layout, effective configuration, StorageRouterService
// cache / invalidation / R0 single-provider rule, and adapter argument validation that fails before
// any provider request (presign TTL ≤ 300 s, exact pinned length, 32-byte SHA-256, logical keys).
import { describe, expect, it, vi } from 'vitest';

import type { StorageConfigError, StorageError } from '../public/index.js';
import {
  effectivePrimary,
  effectiveWorm,
  finalObjectKey,
  MAX_PRESIGN_TTL_SEC,
  parseLogicalKey,
  quarantineObjectKey,
  ROUTER_CACHE_TTL_MS,
  S3StorageProvider,
  StorageKeyError,
  StorageRouterService,
  type IStorageProvider,
  type StorageProviderRecord,
  type TenantStorageRecord,
} from '../public/index.js';

const T = '0193e0a0-0000-7000-8000-000000000001';
const O = '0193e0a0-0000-7000-8000-0000000000aa';
const BUCKETS = { A: 'a', B: 'b', PUBLIC: 'p', QUARANTINE: 'q' };

const provider = (over: Partial<StorageProviderRecord> = {}): StorageProviderRecord => ({
  id: 'cf-r2-test',
  kind: 'CF_R2',
  endpoint: 'https://r2.invalid',
  region: 'ignored',
  forcePathStyle: false,
  bucketMap: BUCKETS,
  credentialsRef: 'secret/r2',
  indiaRegion: false,
  capabilities: {},
  probeStatus: 'PASS',
  wormCapable: false,
  status: 'ACTIVE',
  ...over,
});
const tenant = (over: Partial<TenantStorageRecord> = {}): TenantStorageRecord => ({
  tenantId: T,
  residencyMode: 'STANDARD',
  fallbackProvider: null,
  migrationState: 'NONE',
  endpoint: null,
  bucketMap: null,
  credentialsRef: null,
  version: 1,
  primary: provider(),
  worm: provider({ id: 's3-aps1-test', kind: 'S3', wormCapable: true, bucketMap: { WORM: 'w' } }),
  ...over,
});

describe('key layout (R0 LLD §5.4.10 / §11.3, [BP] §3.4.3; CONF-IMPL-R0-07 logical keys)', () => {
  it('final key = {class}/{tenant}/{yyyy}/{mm}/{object} (UTC), physical part = the LLD layout', () => {
    const k = finalObjectKey('A', T, O, new Date('2026-12-31T23:30:00-05:00'));
    expect(k).toBe(`A/${T}/2027/01/${O}`);
    expect(parseLogicalKey(k)).toEqual({ role: 'A', physicalKey: `${T}/2027/01/${O}` });
  });

  it('quarantine key lands at {class}/{tenant}/{object} in the QUARANTINE bucket', () => {
    expect(parseLogicalKey(quarantineObjectKey('B', T, O))).toEqual({
      role: 'QUARANTINE',
      physicalKey: `B/${T}/${O}`,
    });
  });

  it('rejects non-UUID ids, unknown classes / roles and path tricks', () => {
    expect(() => finalObjectKey('A', 'T1', O, new Date())).toThrow(StorageKeyError);
    expect(() => finalObjectKey('C' as 'A', T, O, new Date())).toThrow(StorageKeyError);
    expect(() => finalObjectKey('A', T, O.toUpperCase(), new Date())).toThrow(StorageKeyError);
    for (const bad of ['X/a', 'A', 'A/', 'A/../b', 'A//b', 'A/a b', '/A/a', 'a/x'])
      expect(() => parseLogicalKey(bad)).toThrow(StorageKeyError);
    expect(parseLogicalKey('A', { prefix: true })).toEqual({ role: 'A', physicalKey: '' });
    expect(parseLogicalKey(`A/${T}/`, { prefix: true }).physicalKey).toBe(`${T}/`);
  });
});

describe('effective configuration (DB-017 overrides; CONF-R0-08 single provider)', () => {
  it('tenant overrides replace provider endpoint / bucket_map / credentials_ref; NULL keeps the provider value', () => {
    expect(effectivePrimary(tenant())).toMatchObject({
      providerId: 'cf-r2-test',
      endpoint: 'https://r2.invalid',
      bucketMap: BUCKETS,
      credentialsRef: 'secret/r2',
    });
    expect(
      effectivePrimary(
        tenant({
          endpoint: 'https://x.invalid',
          bucketMap: { A: 'ta' },
          credentialsRef: 'secret/t',
        }),
      ),
    ).toMatchObject({
      endpoint: 'https://x.invalid',
      bucketMap: { A: 'ta' },
      credentialsRef: 'secret/t',
    });
  });

  it('fails closed on a disabled provider, a fallback / migration state, or a WORM target that never passed the probe', () => {
    const reason = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as StorageConfigError).reason;
      }
      return 'OK';
    };
    expect(
      reason(() => effectivePrimary(tenant({ primary: provider({ status: 'DISABLED' }) }))),
    ).toBe('PROVIDER_DISABLED');
    expect(reason(() => effectivePrimary(tenant({ fallbackProvider: 'minio-x' })))).toBe(
      'NOT_R0_SINGLE_PROVIDER',
    );
    expect(reason(() => effectivePrimary(tenant({ migrationState: 'COPYING' })))).toBe(
      'NOT_R0_SINGLE_PROVIDER',
    );
    expect(reason(() => effectiveWorm(tenant({ worm: provider({ wormCapable: false }) })))).toBe(
      'NOT_WORM_CAPABLE',
    );
    expect(reason(() => effectiveWorm(tenant()))).toBe('OK');
  });
});

describe('StorageRouterService.forTenant (cache 30 s, invalidation, fallback null)', () => {
  function setup(rec: TenantStorageRecord | null = tenant()) {
    let clock = 0;
    const source = { forTenant: vi.fn(async () => rec) };
    const credentials = {
      resolve: vi.fn(async (ref: string) => ({ accessKeyId: ref, secretAccessKey: 's' })),
    };
    const factory = vi.fn(
      (cfg: { providerId: string }) => ({ id: cfg.providerId }) as IStorageProvider,
    );
    const router = new StorageRouterService(source, credentials, factory, { now: () => clock });
    return { router, source, credentials, factory, tick: (ms: number) => (clock += ms) };
  }

  it('returns the primary adapter, fallback null, and caches the config for 30 s', async () => {
    const s = setup();
    const r1 = await s.router.forTenant(T);
    expect(r1.primary.id).toBe('cf-r2-test');
    expect(r1.fallback).toBeNull();
    expect(r1.residencyMode).toBe('STANDARD');
    s.tick(ROUTER_CACHE_TTL_MS - 1);
    expect(await s.router.forTenant(T)).toBe(r1);
    expect(s.source.forTenant).toHaveBeenCalledTimes(1);
    s.tick(1);
    await s.router.forTenant(T);
    expect(s.source.forTenant).toHaveBeenCalledTimes(2);
    // The adapter for an unchanged effective configuration is reused.
    expect(s.factory).toHaveBeenCalledTimes(1);
    expect(s.credentials.resolve).toHaveBeenCalledWith('secret/r2');
  });

  it('invalidate() drops the cached route at once', async () => {
    const s = setup();
    await s.router.forTenant(T);
    s.router.invalidate(T);
    await s.router.forTenant(T);
    expect(s.source.forTenant).toHaveBeenCalledTimes(2);
  });

  it('unprovisioned tenant → NOT_PROVISIONED, and the failure is not cached', async () => {
    const s = setup(null);
    await expect(s.router.forTenant(T)).rejects.toMatchObject({ reason: 'NOT_PROVISIONED' });
    await expect(s.router.forTenant(T)).rejects.toMatchObject({ reason: 'NOT_PROVISIONED' });
    expect(s.source.forTenant).toHaveBeenCalledTimes(2);
    expect(() => s.router.forTenant('not-a-uuid')).toThrow(TypeError);
  });

  it('WORM target resolves lazily; a non-WORM-capable target does not block the primary', async () => {
    const ok = await setup().router.forTenant(T);
    expect((await ok.worm()).id).toBe('s3-aps1-test');
    const blocked = await setup(
      tenant({ worm: provider({ id: 's3-aps1-x', wormCapable: false }) }),
    ).router.forTenant(T);
    expect(blocked.primary.id).toBe('cf-r2-test');
    await expect(blocked.worm()).rejects.toMatchObject({ reason: 'NOT_WORM_CAPABLE' });
  });
});

describe('S3StorageProvider argument validation (no request is sent)', () => {
  const p = new S3StorageProvider({
    id: 'cf-r2-test',
    kind: 'CF_R2',
    endpoint: 'http://127.0.0.1:9',
    region: 'x',
    forcePathStyle: true,
    bucketMap: BUCKETS,
    credentials: { accessKeyId: 'a', secretAccessKey: 'b' },
  });
  const sha = new Uint8Array(32);
  const reason = async (f: () => Promise<unknown>) => {
    try {
      await f();
    } catch (e) {
      return (e as StorageError).reason;
    }
    return 'OK';
  };

  it('pins the [BP] §3.4.2 SDK configuration (region auto for CF-R2, checksums WHEN_REQUIRED)', async () => {
    expect(await p.client.config.region()).toBe('auto');
    expect(p.client.config.forcePathStyle).toBe(true);
    expect(p.client.config.requestChecksumCalculation).toBeDefined();
    expect(await p.client.config.requestChecksumCalculation()).toBe('WHEN_REQUIRED');
    expect(await p.client.config.responseChecksumValidation()).toBe('WHEN_REQUIRED');
    expect(p.capabilities()).toEqual({
      objectLock: false,
      versioning: false,
      lifecycle: false,
      multipart: false,
      presign: false,
      eventNotifications: false,
    });
  });

  it('presign TTL must be 1..300 s and the length exact; SHA-256 must be 32 bytes', async () => {
    const put = (o: Partial<Parameters<typeof p.presignPut>[1]>) =>
      p.presignPut(`A/${T}/x`, {
        ttlSec: 60,
        contentLengthRange: [10, 10],
        contentType: 'application/pdf',
        sha256: sha,
        ...o,
      });
    expect(await reason(() => put({ ttlSec: MAX_PRESIGN_TTL_SEC + 1 }))).toBe('INVALID_ARGUMENT');
    expect(await reason(() => put({ ttlSec: 0 }))).toBe('INVALID_ARGUMENT');
    expect(await reason(() => put({ contentLengthRange: [1, 10] }))).toBe('INVALID_ARGUMENT');
    expect(await reason(() => put({ sha256: new Uint8Array(31) }))).toBe('INVALID_ARGUMENT');
    expect(
      await reason(() =>
        p.presignGet(`A/${T}/x`, { ttlSec: 301, responseDisposition: 'attachment' }),
      ),
    ).toBe('INVALID_ARGUMENT');
    expect(await reason(() => put({}))).toBe('OK');
  });

  it('unknown roles, unmapped buckets and bad keys are refused before any request', async () => {
    expect(await reason(() => p.headObject('X/a'))).toBe('INVALID_ARGUMENT');
    expect(await reason(() => p.headObject('WORM/a'))).toBe('NO_BUCKET');
    expect(await reason(() => p.deleteObject('A/../b'))).toBe('INVALID_ARGUMENT');
    expect(
      await reason(() =>
        p.putObject(`A/${T}/x`, new Uint8Array(3), {
          sha256: sha,
          contentType: 't',
          contentLength: 4,
          metadata: {},
        }),
      ),
    ).toBe('INVALID_ARGUMENT');
  });
});
