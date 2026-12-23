// AuthorizationService (R0 LLD §10 cache table): per-(tenant,user,version) grant cache, version-key
// invalidation, single-flight, and fail-closed behaviour on store/DB outages.
import { describe, expect, it } from 'vitest';

import {
  AuthorizationService,
  AuthzCacheInvalidator,
  GRANT_CACHE_TTL_MS,
  InMemoryAuthzVersionStore,
  RedisAuthzVersionStore,
  authzVersionKey,
  type AuthzVersionStore,
  type GrantRow,
} from '../public/index.js';
import { FakeRepo, ctxOf, def, passThroughTx } from './support/fakes.js';

const grant = (
  p: string,
  scopeType: GrantRow['scopeType'] = 'TENANT',
  scopeId: string | null = null,
  roleCode = 'R',
  sys = false,
): GrantRow => ({
  permissionKey: p,
  scopeType,
  scopeId,
  roleCode,
  roleIsSystem: sys,
});

function setup(clock = { t: new Date('2026-06-01T10:00:00Z') }) {
  const repo = new FakeRepo();
  repo.catalog = [def('org.unit.read'), def('authz.role.write', { stepUp: true })];
  const versions = new InMemoryAuthzVersionStore();
  const errors: unknown[] = [];
  const svc = new AuthorizationService({
    tenantTx: passThroughTx,
    repo,
    versions,
    now: () => clock.t,
    onVersionStoreError: (e) => errors.push(e),
  });
  return { repo, versions, svc, clock, errors };
}
const res = { scopeAttributes: {} };

describe('AuthorizationService.check', () => {
  it('allows with a TENANT grant and reports step-up from the catalog', async () => {
    const { repo, svc } = setup();
    repo.grants = [grant('authz.role.write')];
    const d = await svc.check(ctxOf(), 'authz.role.write', res);
    expect(d).toMatchObject({ allowed: true, stepUpRequired: true });
  });

  it('denies by default (no grant) and for unknown permissions', async () => {
    const { svc } = setup();
    expect((await svc.check(ctxOf(), 'org.unit.read', res)).reason).toBe('NO_GRANT');
    expect((await svc.check(ctxOf(), 'no.such.perm', res)).reason).toBe('UNKNOWN_PERMISSION');
  });

  it.each(['SYSTEM', 'SCIM', 'WEBHOOK', 'PLATFORM_OPERATOR'] as const)(
    'non-USER actor %s is never authorised here and triggers no DB read',
    async (actorType) => {
      const { repo, svc } = setup();
      repo.grants = [grant('org.unit.read', 'TENANT', null, 'TENANT_ADMIN', true)];
      const ctx = ctxOf(undefined, { actorType });
      expect(await svc.check(ctx, 'org.unit.read', res)).toEqual({
        allowed: false,
        reason: 'NO_GRANT',
        stepUpRequired: false,
      });
      expect(await svc.hasSystemRole(ctx, 'TENANT_ADMIN')).toBe(false);
      expect(repo.loadGrantsCalls).toBe(0);
    },
  );

  it('database outage propagates; it never resolves to allow', async () => {
    const { repo, svc } = setup();
    repo.failLoadGrants = new Error('connection refused');
    await expect(svc.check(ctxOf(), 'org.unit.read', res)).rejects.toThrow('connection refused');
  });
});

describe('AuthorizationService.scopesFor / hasSystemRole', () => {
  it('returns distinct scopes of the requested permission only', async () => {
    const { repo, svc } = setup();
    repo.grants = [
      grant('org.unit.read', 'ORG_UNIT', 'o1'),
      grant('org.unit.read', 'ORG_UNIT', 'o1', 'R2'),
      grant('org.unit.read', 'LOCATION', 'l1'),
      grant('authz.role.write'),
    ];
    expect(await svc.scopesFor(ctxOf(), 'u', 'org.unit.read')).toEqual([
      { type: 'ORG_UNIT', id: 'o1' },
      { type: 'LOCATION', id: 'l1' },
    ]);
    expect(await svc.scopesFor(ctxOf(), 'u', 'nothing.held.here')).toEqual([]);
  });

  it('hasSystemRole is true only for a system role granted at TENANT scope', async () => {
    const { repo, svc } = setup();
    repo.grants = [
      grant('org.unit.read', 'TENANT', null, 'TENANT_ADMIN', true),
      grant('org.unit.read', 'ORG_UNIT', 'o1', 'HR_ADMIN', true),
      grant('org.unit.read', 'TENANT', null, 'CUSTOM', false),
    ];
    const ctx = ctxOf();
    expect(await svc.hasSystemRole(ctx, 'TENANT_ADMIN')).toBe(true);
    expect(await svc.hasSystemRole(ctx, 'HR_ADMIN')).toBe(false); // org-unit scoped
    expect(await svc.hasSystemRole(ctx, 'CUSTOM')).toBe(false); // not a system role
  });
});

describe('grant cache', () => {
  it('serves repeat checks from cache until the version bumps (JOB-024)', async () => {
    const { repo, svc, versions } = setup();
    repo.grants = [grant('org.unit.read')];
    const ctx = ctxOf();
    await svc.check(ctx, 'org.unit.read', res);
    await svc.check(ctx, 'org.unit.read', res);
    expect(repo.loadGrantsCalls).toBe(1);

    repo.grants = []; // revoke in DB; stale cache still answers until the bump
    expect((await svc.check(ctx, 'org.unit.read', res)).allowed).toBe(true);
    await versions.bump(ctx.tenantId);
    expect((await svc.check(ctx, 'org.unit.read', res)).allowed).toBe(false);
    expect(repo.loadGrantsCalls).toBe(2);
  });

  it('expires after the 60 s TTL', async () => {
    const clock = { t: new Date('2026-06-01T10:00:00Z') };
    const { repo, svc } = setup(clock);
    repo.grants = [grant('org.unit.read')];
    const ctx = ctxOf();
    await svc.check(ctx, 'org.unit.read', res);
    clock.t = new Date(clock.t.getTime() + GRANT_CACHE_TTL_MS - 1);
    await svc.check(ctx, 'org.unit.read', res);
    expect(repo.loadGrantsCalls).toBe(1);
    clock.t = new Date(clock.t.getTime() + 2);
    await svc.check(ctx, 'org.unit.read', res);
    expect(repo.loadGrantsCalls).toBe(2);
  });

  it('recomputes when the UTC date rolls over even within the TTL (assignments are date-effective)', async () => {
    const clock = { t: new Date('2026-06-01T23:59:30Z') };
    const { repo, svc } = setup(clock);
    repo.grants = [grant('org.unit.read')];
    const ctx = ctxOf();
    await svc.check(ctx, 'org.unit.read', res);
    clock.t = new Date('2026-06-02T00:00:10Z');
    await svc.check(ctx, 'org.unit.read', res);
    expect(repo.loadGrantsCalls).toBe(2);
  });

  it('is isolated per tenant and per user', async () => {
    const { repo, svc } = setup();
    repo.grants = [grant('org.unit.read')];
    const u1 = ctxOf('u1');
    const u2 = ctxOf('u2', { tenantId: u1.tenantId });
    const otherTenantU1 = ctxOf('u1');
    await svc.check(u1, 'org.unit.read', res);
    await svc.check(u1, 'org.unit.read', res); // cached
    expect(repo.loadGrantsCalls).toBe(1);
    await svc.check(u2, 'org.unit.read', res); // same tenant, other user
    await svc.check(otherTenantU1, 'org.unit.read', res); // same user id, other tenant
    expect(repo.loadGrantsCalls).toBe(3);
  });

  it('bumping tenant A does not invalidate tenant B', async () => {
    const { repo, svc, versions } = setup();
    repo.grants = [grant('org.unit.read')];
    const a = ctxOf('u');
    const b = ctxOf('u');
    await svc.check(a, 'org.unit.read', res);
    await svc.check(b, 'org.unit.read', res);
    await versions.bump(a.tenantId);
    await svc.check(b, 'org.unit.read', res);
    expect(repo.loadGrantsCalls).toBe(2);
  });

  it('coalesces concurrent cold loads into one DB read (single-flight)', async () => {
    const { repo, svc } = setup();
    repo.grants = [grant('org.unit.read')];
    const ctx = ctxOf();
    await Promise.all(Array.from({ length: 10 }, () => svc.check(ctx, 'org.unit.read', res)));
    expect(repo.loadGrantsCalls).toBe(1);
  });

  it('version store outage bypasses the cache (reads DB each time) and reports the error; still correct', async () => {
    const clock = { t: new Date('2026-06-01T10:00:00Z') };
    const repo = new FakeRepo();
    repo.catalog = [def('org.unit.read')];
    repo.grants = [grant('org.unit.read')];
    const errors: unknown[] = [];
    const broken: AuthzVersionStore = {
      read: () => Promise.reject(new Error('redis down')),
      bump: () => Promise.reject(new Error('redis down')),
    };
    const svc = new AuthorizationService({
      tenantTx: passThroughTx,
      repo,
      versions: broken,
      now: () => clock.t,
      onVersionStoreError: (e) => errors.push(e),
    });
    const ctx = ctxOf();
    expect((await svc.check(ctx, 'org.unit.read', res)).allowed).toBe(true);
    repo.grants = [];
    expect((await svc.check(ctx, 'org.unit.read', res)).allowed).toBe(false); // no stale allow
    expect(repo.loadGrantsCalls).toBe(2);
    expect(errors).toHaveLength(2);
  });

  it('a failed load is not cached: the next call retries the DB', async () => {
    const { repo, svc } = setup();
    const ctx = ctxOf();
    repo.failLoadGrants = new Error('boom');
    await expect(svc.check(ctx, 'org.unit.read', res)).rejects.toThrow('boom');
    repo.failLoadGrants = undefined;
    repo.grants = [grant('org.unit.read')];
    expect((await svc.check(ctx, 'org.unit.read', res)).allowed).toBe(true);
  });

  it('evictTenant drops only that tenant local entries', async () => {
    const { repo, svc } = setup();
    repo.grants = [grant('org.unit.read')];
    const a = ctxOf('u');
    const b = ctxOf('u');
    await svc.check(a, 'org.unit.read', res);
    await svc.check(b, 'org.unit.read', res);
    svc.evictTenant(a.tenantId);
    await svc.check(a, 'org.unit.read', res);
    await svc.check(b, 'org.unit.read', res);
    expect(repo.loadGrantsCalls).toBe(3);
  });
});

describe('permission catalog cache', () => {
  it('loads once within 5 minutes and refreshes afterwards', async () => {
    const clock = { t: new Date('2026-06-01T10:00:00Z') };
    const { repo, svc } = setup(clock);
    const ctx = ctxOf();
    await svc.permissionCatalog(ctx);
    await svc.permissionCatalog(ctx);
    expect(repo.catalogCalls).toBe(1);
    clock.t = new Date(clock.t.getTime() + 300_001);
    await svc.permissionCatalog(ctx);
    expect(repo.catalogCalls).toBe(2);
  });
});

describe('AuthzCacheInvalidator (JOB-024) and version stores', () => {
  it('bumps the tenant version and evicts local entries; redelivery is safe (monotonic)', async () => {
    const { repo, svc, versions } = setup();
    repo.grants = [grant('org.unit.read')];
    const ctx = ctxOf();
    await svc.check(ctx, 'org.unit.read', res);
    const inv = new AuthzCacheInvalidator(versions, svc);
    expect(await inv.handle(ctx.tenantId)).toBe('1');
    expect(await inv.handle(ctx.tenantId)).toBe('2'); // redelivered event: harmless
    expect(await versions.read(ctx.tenantId)).toBe('2');
    await svc.check(ctx, 'org.unit.read', res);
    expect(repo.loadGrantsCalls).toBe(2);
  });

  it('works without a local cache and does not touch other tenants', async () => {
    const versions = new InMemoryAuthzVersionStore();
    const inv = new AuthzCacheInvalidator(versions);
    await inv.handle('t1');
    expect(await versions.read('t1')).toBe('1');
    expect(await versions.read('t2')).toBe('0');
  });

  it('propagates a version-store failure (so the inbox redelivers) and does not evict on failure', async () => {
    const evicted: string[] = [];
    const inv = new AuthzCacheInvalidator(
      { read: () => Promise.resolve('0'), bump: () => Promise.reject(new Error('redis down')) },
      { evictTenant: (t) => evicted.push(t) },
    );
    await expect(inv.handle('t1')).rejects.toThrow('redis down');
    expect(evicted).toEqual([]);
  });

  it('RedisAuthzVersionStore uses key t:{tenant}:authzver, defaults to "0", INCRs on bump', async () => {
    const data = new Map<string, number>();
    const calls: string[] = [];
    const store = new RedisAuthzVersionStore({
      get: (k) => {
        calls.push(`get ${k}`);
        return Promise.resolve(data.has(k) ? String(data.get(k)) : null);
      },
      incr: (k) => {
        calls.push(`incr ${k}`);
        data.set(k, (data.get(k) ?? 0) + 1);
        return Promise.resolve(data.get(k) ?? 0);
      },
    });
    expect(authzVersionKey('abc')).toBe('t:abc:authzver');
    expect(await store.read('abc')).toBe('0');
    expect(await store.bump('abc')).toBe('1');
    expect(await store.read('abc')).toBe('1');
    expect(calls).toEqual(['get t:abc:authzver', 'incr t:abc:authzver', 'get t:abc:authzver']);
  });

  it('InMemoryAuthzVersionStore is per tenant and monotonic', async () => {
    const s = new InMemoryAuthzVersionStore();
    expect(await s.bump('a')).toBe('1');
    expect(await s.bump('a')).toBe('2');
    expect(await s.read('b')).toBe('0');
  });
});
