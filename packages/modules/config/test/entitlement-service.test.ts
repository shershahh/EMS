// Unit: EntitlementService over fake ports (R0 LLD §5.4.8, §10, TEST-038 bitmap-rebuild + fail-closed halves;
// BLOCKERS OWNER-DECISION E1 version sum, E2 core-module split (default empty), E3 expiry).
import { describe, expect, it } from 'vitest';

import {
  formatEntitlementValue,
  type EntitlementRow,
  type EntitlementSnapshot,
  type ModuleBit,
} from '../domain/entitlement-bitmap.js';
import { EntitlementService } from '../application/entitlement-service.js';
import type { EntitlementCache, EntitlementSource } from '../ports/index.js';

const NOW = new Date('2026-12-17T10:00:00.000Z');
const T1 = '0193e0a0-0000-7000-8000-000000000001';
const T2 = '0193e0a0-0000-7000-8000-000000000002';
const MODULES: readonly ModuleBit[] = [
  { code: 'CORE_HR', bitIndex: 0 },
  { code: 'LEAVE', bitIndex: 1 },
  { code: 'PAYROLL_INDIA', bitIndex: 3 },
];
const row = (moduleCode: string, over: Partial<EntitlementRow> = {}): EntitlementRow => ({
  moduleCode,
  enabled: true,
  validUntil: null,
  version: 1,
  ...over,
});

interface Deferred<T> {
  promise: Promise<T>;
  resolve(v: T): void;
  reject(e: unknown): void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

class FakeCache implements EntitlementCache {
  readonly store = new Map<string, EntitlementSnapshot>();
  gets = 0;
  sets: Array<[string, EntitlementSnapshot]> = [];
  getError: Error | undefined;
  setError: Error | undefined;
  getGate: Promise<void> | undefined;

  async get(tenantId: string): Promise<EntitlementSnapshot | null> {
    this.gets++;
    if (this.getGate) await this.getGate;
    if (this.getError) throw this.getError;
    return this.store.get(tenantId) ?? null;
  }
  async set(tenantId: string, snapshot: EntitlementSnapshot): Promise<void> {
    if (this.setError) throw this.setError;
    this.sets.push([tenantId, snapshot]);
    this.store.set(tenantId, snapshot);
  }
}

class FakeSource implements EntitlementSource {
  modulesCalls = 0;
  entitlementCalls: string[] = [];
  modules: readonly ModuleBit[] = MODULES;
  rows = new Map<string, readonly EntitlementRow[]>();
  modulesError: Error | undefined;
  entitlementsError: Error | undefined;
  modulesGate: Promise<void> | undefined;
  entitlementsGate: Promise<void> | undefined;

  async loadModules(): Promise<readonly ModuleBit[]> {
    this.modulesCalls++;
    if (this.modulesGate) await this.modulesGate;
    if (this.modulesError) throw this.modulesError;
    return this.modules;
  }
  async loadEntitlements(tenantId: string): Promise<readonly EntitlementRow[]> {
    this.entitlementCalls.push(tenantId);
    if (this.entitlementsGate) await this.entitlementsGate;
    if (this.entitlementsError) throw this.entitlementsError;
    return this.rows.get(tenantId) ?? [];
  }
}

function setup(opts: { coreModules?: ReadonlySet<string> } = {}) {
  const cache = new FakeCache();
  const source = new FakeSource();
  const service = new EntitlementService({ cache, source, now: () => NOW, ...opts });
  return { cache, source, service };
}

describe('cache hit', () => {
  it('answers from the cached bitmap without loading the tenant rows or rebuilding', async () => {
    const { cache, source, service } = setup();
    cache.store.set(T1, { bitmap: 0b1001n, version: 4n }); // bits 0 and 3
    expect(await service.isEnabled(T1, 'CORE_HR')).toBe(true);
    expect(await service.isEnabled(T1, 'LEAVE')).toBe(false);
    expect(await service.isEnabled(T1, 'PAYROLL_INDIA')).toBe(true);
    expect(source.entitlementCalls).toEqual([]);
    expect(cache.sets).toEqual([]);
    expect(source.modulesCalls).toBe(1); // catalogue loaded once, reused
  });

  it('a cache hit is authoritative even if the DB rows disagree (rebuild is event-driven)', async () => {
    const { cache, source, service } = setup();
    cache.store.set(T1, { bitmap: 0n, version: 1n });
    source.rows.set(T1, [row('CORE_HR')]);
    expect(await service.isEnabled(T1, 'CORE_HR')).toBe(false);
    expect(source.entitlementCalls).toEqual([]);
  });
});

describe('miss => rebuild', () => {
  it('rebuilds from the source, writes the cache, and answers', async () => {
    const { cache, source, service } = setup();
    source.rows.set(T1, [row('CORE_HR', { version: 2 }), row('LEAVE', { enabled: false })]);
    expect(await service.isEnabled(T1, 'CORE_HR')).toBe(true);
    expect(await service.isEnabled(T1, 'LEAVE')).toBe(false);
    expect(cache.sets).toHaveLength(1);
    expect(cache.sets[0]![1]).toEqual({ bitmap: 1n, version: 3n }); // E1: 2 + 1 (disabled row counts)
    expect(source.entitlementCalls).toHaveLength(1); // second call was a cache hit
  });

  it('tenant with no rows => everything denied; unknown module always denied', async () => {
    const { service } = setup();
    expect(await service.isEnabled(T1, 'CORE_HR')).toBe(false);
    expect(await service.isEnabled(T1, 'NOT_A_MODULE')).toBe(false);
  });

  it('a malformed cached value is a miss: the adapter returns null and the service rebuilds', async () => {
    const { cache, source, service } = setup();
    source.rows.set(T1, [row('LEAVE')]);
    cache.get = () => Promise.resolve(null); // what RedisControlEntitlementCache returns for malformed
    expect(await service.isEnabled(T1, 'LEAVE')).toBe(true);
    expect(source.entitlementCalls).toEqual([T1]);
  });

  it('two tenants are isolated', async () => {
    const { source, service } = setup();
    source.rows.set(T1, [row('CORE_HR')]);
    source.rows.set(T2, [row('LEAVE')]);
    expect(await service.isEnabled(T1, 'CORE_HR')).toBe(true);
    expect(await service.isEnabled(T1, 'LEAVE')).toBe(false);
    expect(await service.isEnabled(T2, 'CORE_HR')).toBe(false);
    expect(await service.isEnabled(T2, 'LEAVE')).toBe(true);
    expect(source.entitlementCalls.sort()).toEqual([T1, T2]);
  });

  it('E3: a row with valid_until <= now is disabled at rebuild', async () => {
    const { source, service } = setup();
    source.rows.set(T1, [
      row('CORE_HR', { validUntil: NOW }),
      row('LEAVE', { validUntil: new Date(NOW.getTime() + 1) }),
    ]);
    expect(await service.isEnabled(T1, 'CORE_HR')).toBe(false);
    expect(await service.isEnabled(T1, 'LEAVE')).toBe(true);
  });
});

describe('single-flight rebuild', () => {
  it('N concurrent isEnabled on a cold tenant => exactly 1 source load (rows and catalogue)', async () => {
    const { cache, source, service } = setup();
    source.rows.set(T1, [row('CORE_HR')]);
    const gate = deferred<void>();
    source.entitlementsGate = gate.promise;
    source.modulesGate = gate.promise;
    const calls = Array.from({ length: 25 }, () => service.isEnabled(T1, 'CORE_HR'));
    await new Promise((r) => setTimeout(r, 20));
    gate.resolve();
    expect(await Promise.all(calls)).toEqual(Array<boolean>(25).fill(true));
    expect(source.entitlementCalls).toHaveLength(1);
    expect(source.modulesCalls).toBe(1);
    expect(cache.sets).toHaveLength(1);
  });

  it('concurrent rebuild() calls share one flight; a later rebuild() reloads (no stale flight)', async () => {
    const { source, service } = setup();
    source.rows.set(T1, [row('CORE_HR')]);
    const [a, b] = await Promise.all([service.rebuild(T1), service.rebuild(T1)]);
    expect(a).toBe(b);
    expect(source.entitlementCalls).toHaveLength(1);
    source.rows.set(T1, [row('CORE_HR'), row('LEAVE', { version: 2 })]);
    const c = await service.rebuild(T1);
    expect(c).toEqual({ bitmap: 0b11n, version: 3n });
    expect(source.entitlementCalls).toHaveLength(2);
  });

  it('different tenants are not coalesced', async () => {
    const { source, service } = setup();
    await Promise.all([service.rebuild(T1), service.rebuild(T2)]);
    expect(source.entitlementCalls.sort()).toEqual([T1, T2]);
  });

  it('a failed rebuild is not cached: the next call retries and can succeed', async () => {
    const { source, service } = setup();
    source.rows.set(T1, [row('CORE_HR')]);
    source.entitlementsError = new Error('db down');
    await expect(service.rebuild(T1)).rejects.toThrow('db down');
    source.entitlementsError = undefined;
    expect(await service.isEnabled(T1, 'CORE_HR')).toBe(true);
  });

  it('rebuild() after rows change replaces the cached value', async () => {
    const { cache, source, service } = setup();
    source.rows.set(T1, [row('CORE_HR')]);
    expect(await service.isEnabled(T1, 'LEAVE')).toBe(false);
    source.rows.set(T1, [row('CORE_HR'), row('LEAVE')]);
    expect(await service.isEnabled(T1, 'LEAVE')).toBe(false); // still cached
    await service.rebuild(T1);
    expect(await service.isEnabled(T1, 'LEAVE')).toBe(true);
    expect(cache.store.get(T1)?.bitmap).toBe(0b11n);
  });
});

describe('Redis failures', () => {
  it('Redis read error falls through to the database', async () => {
    const { cache, source, service } = setup();
    cache.getError = new Error('redis down');
    source.rows.set(T1, [row('LEAVE')]);
    expect(await service.isEnabled(T1, 'LEAVE')).toBe(true);
    expect(await service.isEnabled(T1, 'CORE_HR')).toBe(false);
  });

  it('Redis write failure does not fail the call and the answer is DB-derived', async () => {
    const { cache, source, service } = setup();
    cache.setError = new Error('redis write refused');
    source.rows.set(T1, [row('CORE_HR')]);
    expect(await service.isEnabled(T1, 'CORE_HR')).toBe(true);
    await expect(service.rebuild(T1)).resolves.toEqual({ bitmap: 1n, version: 1n });
    expect(cache.sets).toEqual([]);
  });
});

describe('fail closed (E2): Redis AND database failing', () => {
  const bothDown = (coreModules?: ReadonlySet<string>) => {
    const s = setup(coreModules ? { coreModules } : {});
    s.cache.getError = new Error('redis down');
    s.source.entitlementsError = new Error('db down');
    return s;
  };

  it('default (empty core set): every module is denied', async () => {
    const { service } = bothDown();
    for (const m of ['CORE_HR', 'LEAVE', 'PAYROLL_INDIA', 'NOT_A_MODULE'])
      expect(await service.isEnabled(T1, m)).toBe(false);
  });

  it('explicit empty set also denies everything', async () => {
    const { service } = bothDown(new Set());
    expect(await service.isEnabled(T1, 'CORE_HR')).toBe(false);
  });

  it('coreModules stay allowed; non-core remain denied', async () => {
    const { service } = bothDown(new Set(['CORE_HR']));
    expect(await service.isEnabled(T1, 'CORE_HR')).toBe(true);
    expect(await service.isEnabled(T1, 'LEAVE')).toBe(false);
  });

  it('an unknown module is denied even if listed in coreModules (catalogue available)', async () => {
    const { service } = bothDown(new Set(['NOT_A_MODULE']));
    expect(await service.isEnabled(T1, 'NOT_A_MODULE')).toBe(false);
  });

  it('Redis down + DB down but a core module that the tenant has no entitlement for is still only a core allowance', async () => {
    // documents E2 semantics: core allowance applies only on total failure, not when the DB answers
    const { cache, source, service } = setup({ coreModules: new Set(['CORE_HR']) });
    cache.getError = new Error('redis down');
    source.rows.set(T1, []); // DB healthy and says: nothing enabled
    expect(await service.isEnabled(T1, 'CORE_HR')).toBe(false);
  });

  it('Redis up but cold + DB down => denied (non-core), core allowed', async () => {
    const { source, service } = setup({ coreModules: new Set(['LEAVE']) });
    source.entitlementsError = new Error('db down');
    expect(await service.isEnabled(T1, 'CORE_HR')).toBe(false);
    expect(await service.isEnabled(T1, 'LEAVE')).toBe(true);
  });

  it('recovers: once the DB is back the next call answers from rows', async () => {
    const s = bothDown();
    s.source.rows.set(T1, [row('CORE_HR')]);
    expect(await s.service.isEnabled(T1, 'CORE_HR')).toBe(false);
    s.source.entitlementsError = undefined;
    expect(await s.service.isEnabled(T1, 'CORE_HR')).toBe(true);
  });
});

describe('catalogue (ref.modules)', () => {
  it('is loaded once and reused across tenants and calls', async () => {
    const { source, service } = setup();
    await service.isEnabled(T1, 'CORE_HR');
    await service.isEnabled(T2, 'LEAVE');
    await service.rebuild(T1);
    await service.nextExpiry(T1);
    expect(source.modulesCalls).toBe(1);
  });

  it('concurrent first uses share one catalogue load across different tenants', async () => {
    const { source, service } = setup();
    const gate = deferred<void>();
    source.modulesGate = gate.promise;
    const calls = [
      service.isEnabled(T1, 'CORE_HR'),
      service.isEnabled(T2, 'CORE_HR'),
      service.isEnabled(T1, 'LEAVE'),
    ];
    await new Promise((r) => setTimeout(r, 10));
    gate.resolve();
    await Promise.all(calls);
    expect(source.modulesCalls).toBe(1);
  });

  it('catalogue failure fails closed (denied; core allowed), is not cached, and recovers', async () => {
    const { cache, source, service } = setup({ coreModules: new Set(['CORE_HR']) });
    cache.store.set(T1, { bitmap: 0b11n, version: 1n }); // cache would say yes
    source.rows.set(T1, [row('CORE_HR'), row('LEAVE')]);
    source.modulesError = new Error('db down');
    expect(await service.isEnabled(T1, 'LEAVE')).toBe(false);
    expect(await service.isEnabled(T1, 'CORE_HR')).toBe(true); // core allowance only
    source.modulesError = undefined;
    expect(await service.isEnabled(T1, 'LEAVE')).toBe(true);
  });

  it('a catalogue entry whose bit index is outside 0..255 never enables (rebuild throws => denied)', async () => {
    const { source, service } = setup();
    source.modules = [{ code: 'BAD', bitIndex: 300 }];
    source.rows.set(T1, [row('BAD')]);
    expect(await service.isEnabled(T1, 'BAD')).toBe(false);
  });

  it('a cached bitmap with a catalogue bit index out of range is denied', async () => {
    const { cache, source, service } = setup();
    source.modules = [{ code: 'BAD', bitIndex: 256 }];
    cache.store.set(T1, { bitmap: (1n << 256n) - 1n, version: 1n });
    expect(await service.isEnabled(T1, 'BAD')).toBe(false);
  });
});

describe('E1 version / E3 nextExpiry through the service', () => {
  it('E1: rebuild version sums ALL rows incl. disabled and expired', async () => {
    const { cache, source, service } = setup();
    source.rows.set(T1, [
      row('CORE_HR', { version: 4 }),
      row('LEAVE', { enabled: false, version: 6 }),
      row('PAYROLL_INDIA', { validUntil: new Date(NOW.getTime() - 1), version: 10 }),
    ]);
    const snap = await service.rebuild(T1);
    expect(snap).toEqual({ bitmap: 1n, version: 20n });
    expect(formatEntitlementValue(cache.store.get(T1)!)).toBe(`${'0'.repeat(63)}1:20`);
  });

  it('E3: nextExpiry is the earliest future valid_until among enabled mapped rows, else null', async () => {
    const { source, service } = setup();
    const soon = new Date(NOW.getTime() + 60_000);
    source.rows.set(T1, [
      row('CORE_HR', { validUntil: new Date(NOW.getTime() + 3_600_000) }),
      row('LEAVE', { validUntil: soon }),
      row('PAYROLL_INDIA', { enabled: false, validUntil: new Date(NOW.getTime() + 1_000) }),
      row('GHOST', { validUntil: new Date(NOW.getTime() + 500) }),
    ]);
    expect((await service.nextExpiry(T1))?.getTime()).toBe(soon.getTime());
    expect(await service.nextExpiry(T2)).toBeNull();
    source.rows.set(T2, [row('CORE_HR'), row('LEAVE', { validUntil: NOW })]);
    expect(await service.nextExpiry(T2)).toBeNull();
  });

  it('nextExpiry propagates a database failure (callers must not assume "no expiry")', async () => {
    const { source, service } = setup();
    source.entitlementsError = new Error('db down');
    await expect(service.nextExpiry(T1)).rejects.toThrow('db down');
  });
});
