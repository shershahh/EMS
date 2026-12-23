// Unit: TenantGuard status resolution with fake ports and a fake clock (R0 LLD §5.4.7, §10, §14.3;
// [BP] §2.3 rules 2 and 4). The real redis-control + platform_ro path is in tenant-guard.int.test.ts.
import { ProblemError } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import {
  LOCAL_STATUS_TTL_MS,
  STALE_READ_MAX_MS,
  TenantStatusResolver,
} from '../application/tenant-status-resolver.js';
import type { TenantStatusSnapshot } from '../domain/capability-policy.js';
import type { TenantStatusCache, TenantStatusSource } from '../ports/index.js';

const T1 = '01939c8e-7d6a-7c3e-8a5b-000000000001';
const T2 = '01939c8e-7d6a-7c3e-8a5b-000000000002';
const snap = (status: TenantStatusSnapshot['status'], v: number): TenantStatusSnapshot => ({
  status,
  statusVersion: BigInt(v),
});

function harness() {
  let now = 1_000_000;
  const state = {
    redis: new Map<string, TenantStatusSnapshot>(),
    db: new Map<string, TenantStatusSnapshot>(),
    redisDown: false,
    dbDown: false,
    redisCalls: 0,
    dbCalls: 0,
    gate: undefined as Promise<void> | undefined,
  };
  const cache: TenantStatusCache = {
    async get(id) {
      state.redisCalls++;
      if (state.gate) await state.gate;
      if (state.redisDown) throw new Error('redis-control down');
      return state.redis.get(id) ?? null;
    },
  };
  const source: TenantStatusSource = {
    async get(id) {
      state.dbCalls++;
      if (state.dbDown) throw new Error('database down');
      return state.db.get(id) ?? null;
    },
    loadCapabilityMatrix: () => Promise.reject(new Error('unused')),
  };
  const resolver = new TenantStatusResolver({ cache, source, clock: () => now, maxEntries: 3 });
  return { state, resolver, advance: (ms: number) => (now += ms) };
}

const unavailable = (p: Promise<unknown>) =>
  expect(p).rejects.toMatchObject({ code: 'TENANT_STATUS_UNAVAILABLE', status: 503 });

describe('TenantStatusResolver', () => {
  it('reads redis-control first and caches locally for < 2 s', async () => {
    const h = harness();
    h.state.redis.set(T1, snap('ACTIVE', 1));
    expect(await h.resolver.resolve(T1, 'write')).toEqual({
      snapshot: snap('ACTIVE', 1),
      origin: 'redis',
    });
    h.state.redis.set(T1, snap('RESTRICTED', 2));
    h.advance(LOCAL_STATUS_TTL_MS - 1);
    expect((await h.resolver.resolve(T1, 'write')).origin).toBe('local');
    h.advance(1);
    expect(await h.resolver.resolve(T1, 'write')).toEqual({
      snapshot: snap('RESTRICTED', 2),
      origin: 'redis',
    });
    expect(h.state.dbCalls).toBe(0);
  });

  it('falls through to the database on a redis-control miss or outage', async () => {
    const h = harness();
    h.state.db.set(T1, snap('PAST_DUE', 3));
    expect(await h.resolver.resolve(T1, 'write')).toEqual({
      snapshot: snap('PAST_DUE', 3),
      origin: 'database',
    });
    h.state.redisDown = true;
    h.advance(LOCAL_STATUS_TTL_MS);
    expect((await h.resolver.resolve(T1, 'write')).origin).toBe('database');
  });

  it('returns null for an unknown tenant and does not cache it', async () => {
    const h = harness();
    expect(await h.resolver.resolve(T1, 'read')).toEqual({ snapshot: null, origin: 'database' });
    h.state.db.set(T1, snap('ACTIVE', 1));
    expect((await h.resolver.resolve(T1, 'read')).snapshot).toEqual(snap('ACTIVE', 1));
  });

  it('kill-switch eviction drops the local entry immediately', async () => {
    const h = harness();
    h.state.redis.set(T1, snap('ACTIVE', 1));
    await h.resolver.resolve(T1, 'write');
    h.state.redis.set(T1, snap('SECURITY_LOCK', 2));
    h.resolver.evict(T1);
    expect(await h.resolver.resolve(T1, 'write')).toEqual({
      snapshot: snap('SECURITY_LOCK', 2),
      origin: 'redis',
    });
  });

  it('status undeterminable: writes fail closed with 503, reads use a ≤ 30 s old copy', async () => {
    const h = harness();
    h.state.redis.set(T1, snap('ACTIVE', 1));
    await h.resolver.resolve(T1, 'read');
    h.state.redisDown = true;
    h.state.dbDown = true;
    h.advance(LOCAL_STATUS_TTL_MS);
    await unavailable(h.resolver.resolve(T1, 'write'));
    expect(await h.resolver.resolve(T1, 'read')).toEqual({
      snapshot: snap('ACTIVE', 1),
      origin: 'stale-local',
    });
    h.advance(STALE_READ_MAX_MS - LOCAL_STATUS_TTL_MS); // exactly 30 s old
    expect((await h.resolver.resolve(T1, 'read')).origin).toBe('stale-local');
    h.advance(1);
    await unavailable(h.resolver.resolve(T1, 'read'));
  });

  it('never serves an evicted status stale', async () => {
    const h = harness();
    h.state.redis.set(T1, snap('ACTIVE', 1));
    await h.resolver.resolve(T1, 'read');
    h.resolver.evict(T1);
    h.state.redisDown = true;
    h.state.dbDown = true;
    await unavailable(h.resolver.resolve(T1, 'read'));
  });

  it('a tenant with no prior status gets 503 for reads too when undeterminable', async () => {
    const h = harness();
    h.state.redisDown = true;
    h.state.dbDown = true;
    await unavailable(h.resolver.resolve(T1, 'read'));
  });

  it('the 503 carries no driver detail', async () => {
    const h = harness();
    h.state.redisDown = true;
    h.state.dbDown = true;
    const err = await h.resolver.resolve(T1, 'write').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProblemError);
    expect((err as ProblemError).detail).not.toMatch(/redis|database/i);
  });

  it('single-flight: concurrent lookups for one tenant share one fetch', async () => {
    const h = harness();
    h.state.redis.set(T1, snap('ACTIVE', 1));
    let open!: () => void;
    h.state.gate = new Promise((r) => (open = r));
    const all = Promise.all(Array.from({ length: 50 }, () => h.resolver.resolve(T1, 'write')));
    open();
    const results = await all;
    expect(results.every((r) => r.snapshot?.status === 'ACTIVE')).toBe(true);
    expect(h.state.redisCalls).toBe(1);
  });

  it('a value fetched before an eviction is not cached', async () => {
    const h = harness();
    h.state.redis.set(T1, snap('ACTIVE', 1));
    let open!: () => void;
    h.state.gate = new Promise((r) => (open = r));
    const first = h.resolver.resolve(T1, 'write');
    h.resolver.evict(T1); // status change announced while a lookup is in flight
    h.state.gate = undefined;
    open();
    await first;
    // The in-flight result was not cached: the next call fetches again instead of answering locally.
    expect((await h.resolver.resolve(T1, 'write')).origin).toBe('redis');
    expect(h.state.redisCalls).toBe(2);
  });

  it('tenants are isolated: one tenant’s status never answers for another', async () => {
    const h = harness();
    h.state.redis.set(T1, snap('ACTIVE', 1));
    h.state.redis.set(T2, snap('SECURITY_LOCK', 5));
    expect((await h.resolver.resolve(T1, 'write')).snapshot?.status).toBe('ACTIVE');
    expect((await h.resolver.resolve(T2, 'write')).snapshot?.status).toBe('SECURITY_LOCK');
    h.resolver.evict(T2);
    expect((await h.resolver.resolve(T1, 'write')).origin).toBe('local');
  });

  it('bounds the local cache (oldest entry dropped first)', async () => {
    const h = harness();
    const ids = [1, 2, 3, 4].map((n) => `01939c8e-7d6a-7c3e-8a5b-00000000001${n}`);
    for (const id of ids) {
      h.state.redis.set(id, snap('ACTIVE', 1));
      await h.resolver.resolve(id, 'read');
    }
    const before = h.state.redisCalls;
    expect((await h.resolver.resolve(ids[0]!, 'read')).origin).toBe('redis');
    expect((await h.resolver.resolve(ids[3]!, 'read')).origin).toBe('local');
    expect(h.state.redisCalls).toBe(before + 1);
  });
});
