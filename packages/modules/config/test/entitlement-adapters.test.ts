// Unit: the redis-control and platform_ro adapters against recording fakes (no Docker), plus the
// malformed-tenantId deny path through the real adapters and the I/O-in-TenantTx guard.
import {
  createTenantTx,
  tenantContext,
  uuidv7,
  type RawTxClient,
  type TxCapableClient,
} from '@ems/kernel';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';

import { EntitlementService } from '../application/entitlement-service.js';
import { PlatformRoEntitlementSource } from '../infrastructure/platform-ro-entitlement-source.js';
import {
  entitlementKey,
  RedisControlEntitlementCache,
} from '../infrastructure/redis-control-entitlement-cache.js';

const T1 = '0193e0a0-0000-7000-8000-000000000001';
const BAD_IDS = [
  '',
  'not-a-uuid',
  T1.toUpperCase(),
  `${T1}x`,
  `t:${T1}:ent`,
  `${T1}\n`,
  "' OR 1=1 --",
  `${T1}*`,
];

function fakeRedis(initial: Record<string, string> = {}) {
  const calls: Array<{ op: string; args: unknown[] }> = [];
  const data = new Map(Object.entries(initial));
  const redis = {
    get: (...args: unknown[]) => {
      calls.push({ op: 'get', args });
      return Promise.resolve(data.get(args[0] as string) ?? null);
    },
    set: (...args: unknown[]) => {
      calls.push({ op: 'set', args });
      data.set(args[0] as string, args[1] as string);
      return Promise.resolve('OK');
    },
  } as unknown as Redis;
  return { redis, calls, data };
}

function fakePool(rows: unknown[] = []) {
  const queries: Array<{ text: string; values: unknown[] | undefined }> = [];
  const pool = {
    query: (text: string, values?: unknown[]) => {
      queries.push({ text, values });
      return Promise.resolve({ rows });
    },
  } as unknown as pg.Pool;
  return { pool, queries };
}

describe('RedisControlEntitlementCache (fake redis)', () => {
  it('key is t:{tenantId}:ent', () => {
    expect(entitlementKey(T1)).toBe(`t:${T1}:ent`);
  });

  it('set writes `{64 hex}:{version}` under the key with NO ttl argument', async () => {
    const { redis, calls } = fakeRedis();
    await new RedisControlEntitlementCache(redis).set(T1, { bitmap: 0b101n, version: 9n });
    expect(calls).toEqual([{ op: 'set', args: [`t:${T1}:ent`, `${'0'.repeat(62)}05:9`] }]);
  });

  it('get returns the snapshot; null for a miss; null for a malformed value', async () => {
    const good = `${'0'.repeat(62)}05:9`;
    const { redis } = fakeRedis({ [`t:${T1}:ent`]: good });
    const cache = new RedisControlEntitlementCache(redis);
    expect(await cache.get(T1)).toEqual({ bitmap: 5n, version: 9n });
    expect(await cache.get('0193e0a0-0000-7000-8000-0000000000ff')).toBeNull();
    for (const bad of ['garbage', `${'Z'.repeat(64)}:1`, `${'0'.repeat(64)}:-3`, '']) {
      const r = fakeRedis({ [`t:${T1}:ent`]: bad });
      expect(await new RedisControlEntitlementCache(r.redis).get(T1)).toBeNull();
    }
  });

  it.each(BAD_IDS)('rejects tenant id %j before touching Redis (get and set)', async (id) => {
    const { redis, calls } = fakeRedis();
    const cache = new RedisControlEntitlementCache(redis);
    await expect(cache.get(id)).rejects.toThrow(TypeError);
    await expect(cache.set(id, { bitmap: 1n, version: 1n })).rejects.toThrow(TypeError);
    expect(calls).toEqual([]);
  });

  it('assertNoOpenTenantTx guard: get/set inside a TenantTx throw SYSTEM_IO_IN_TRANSACTION and never reach Redis', async () => {
    const { redis, calls } = fakeRedis();
    const cache = new RedisControlEntitlementCache(redis);
    const client = {
      $transaction: (fn: (tx: RawTxClient) => Promise<unknown>) =>
        fn({
          $executeRaw: () => Promise.resolve(1),
          $executeRawUnsafe: () => Promise.resolve(0),
        } as unknown as RawTxClient),
    } as unknown as TxCapableClient<RawTxClient>;
    const tenantTx = createTenantTx({ primary: client });
    const ctx = tenantContext({
      tenantId: uuidv7(),
      actor: { type: 'USER', id: 'u1' },
      source: 'JWT',
      correlationId: uuidv7(),
      requestId: uuidv7(),
    });
    await expect(tenantTx(ctx, async () => cache.get(T1))).rejects.toMatchObject({
      code: 'SYSTEM_IO_IN_TRANSACTION',
    });
    await expect(
      tenantTx(ctx, async () => cache.set(T1, { bitmap: 1n, version: 1n })),
    ).rejects.toMatchObject({ code: 'SYSTEM_IO_IN_TRANSACTION' });
    expect(calls).toEqual([]);
    // outside a TenantTx it works
    await cache.set(T1, { bitmap: 1n, version: 1n });
    expect(calls).toHaveLength(1);
  });
});

describe('PlatformRoEntitlementSource (fake pool)', () => {
  it('loadEntitlements is parameterised, maps columns, and filters by tenant_id only via $1', async () => {
    const vu = new Date('2027-01-01T00:00:00Z');
    const { pool, queries } = fakePool([
      { module_code: 'CORE_HR', enabled: true, valid_until: vu, version: 3 },
      { module_code: 'LEAVE', enabled: false, valid_until: null, version: 1 },
    ]);
    const rows = await new PlatformRoEntitlementSource(pool).loadEntitlements(T1);
    expect(rows).toEqual([
      { moduleCode: 'CORE_HR', enabled: true, validUntil: vu, version: 3 },
      { moduleCode: 'LEAVE', enabled: false, validUntil: null, version: 1 },
    ]);
    expect(queries).toHaveLength(1);
    expect(queries[0]!.values).toEqual([T1]);
    expect(queries[0]!.text).toContain('WHERE tenant_id = $1');
    expect(queries[0]!.text).not.toContain(T1);
  });

  it.each(BAD_IDS)('rejects tenant id %j without querying', async (id) => {
    const { pool, queries } = fakePool();
    await expect(new PlatformRoEntitlementSource(pool).loadEntitlements(id)).rejects.toThrow(
      TypeError,
    );
    expect(queries).toEqual([]);
  });

  it('loadModules maps code/bit_index', async () => {
    const { pool } = fakePool([{ code: 'CORE_HR', bit_index: 0 }]);
    expect(await new PlatformRoEntitlementSource(pool).loadModules()).toEqual([
      { code: 'CORE_HR', bitIndex: 0 },
    ]);
  });
});

describe('malformed tenantId through the real adapters => deny (fail closed)', () => {
  it.each(BAD_IDS)('isEnabled(%j) is false even when the DB would say enabled', async (id) => {
    const redis = fakeRedis();
    // the DB would say CORE_HR is enabled for any tenant id it is asked about
    const pool = {
      query: (text: string) =>
        Promise.resolve({
          rows: text.includes('ref.modules')
            ? [{ code: 'CORE_HR', bit_index: 0 }]
            : [{ module_code: 'CORE_HR', enabled: true, valid_until: null, version: 1 }],
        }),
    } as unknown as pg.Pool;
    const service = new EntitlementService({
      cache: new RedisControlEntitlementCache(redis.redis),
      source: new PlatformRoEntitlementSource(pool),
      coreModules: new Set<string>(),
    });
    expect(await service.isEnabled(id, 'CORE_HR')).toBe(false);
    expect(redis.calls).toEqual([]);
    expect(redis.data.size).toBe(0);
  });
});
