// AuthorizationService — implementation of `AuthorizationFacade` (R0 LLD §5.4.3, §10 cache table).
// Effective grants are cached per (tenant, user, authz_version) in a process LRU (60 s TTL [ASSUMPTION],
// §10) and checked against the version key `t:{tid}:authzver` on every request; JOB-024 bumps that key.
// Fail-closed rules: a version-store outage bypasses the cache and reads the DB; a DB outage propagates
// (the request fails) — it never answers "allow".
import type { TenantContext } from '@ems/kernel';

import {
  buildEffectiveGrants,
  evaluate,
  todayUtc,
  type EffectiveGrants,
} from '../domain/policy.js';
import type {
  AuthorizationFacade,
  AuthzRepository,
  AuthzTenantTx,
  AuthzVersionStore,
  Decision,
  PermissionDef,
  PermissionKey,
  ResourceRef,
  Scope,
} from '../ports/index.js';

export const GRANT_CACHE_TTL_MS = 60_000;
export const GRANT_CACHE_MAX_ENTRIES = 10_000;
const CATALOG_TTL_MS = 300_000;

interface CacheEntry {
  readonly grants: EffectiveGrants;
  readonly version: string;
  readonly expiresAt: number;
}

export interface AuthorizationServiceDeps {
  readonly tenantTx: AuthzTenantTx;
  readonly repo: AuthzRepository;
  readonly versions: AuthzVersionStore;
  readonly now?: () => Date;
  readonly onVersionStoreError?: (e: unknown) => void;
}

export class AuthorizationService implements AuthorizationFacade {
  private readonly lru = new Map<string, CacheEntry>();
  private readonly inflight = new Map<string, Promise<EffectiveGrants>>();
  private catalog: { at: number; byKey: Map<PermissionKey, PermissionDef> } | undefined;
  private readonly now: () => Date;

  constructor(private readonly deps: AuthorizationServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async check(
    ctx: TenantContext,
    permission: PermissionKey,
    resource: ResourceRef,
  ): Promise<Decision> {
    const userId = this.userIdOf(ctx);
    if (userId === undefined) return { allowed: false, reason: 'NO_GRANT', stepUpRequired: false };
    const [grants, catalog] = await Promise.all([
      this.grantsOf(ctx, userId),
      this.permissionCatalog(ctx),
    ]);
    return evaluate(grants, userId, permission, resource, catalog.get(permission));
  }

  async scopesFor(ctx: TenantContext, userId: string, permission: PermissionKey): Promise<Scope[]> {
    const grants = await this.grantsOf(ctx, userId);
    return [...(grants.scopes.get(permission) ?? [])];
  }

  async hasSystemRole(ctx: TenantContext, roleCode: string): Promise<boolean> {
    const userId = this.userIdOf(ctx);
    if (userId === undefined) return false;
    return (await this.grantsOf(ctx, userId)).systemRoles.has(roleCode);
  }

  /** Permission catalog (also used by the role admin service). Refreshes every 5 minutes. */
  async permissionCatalog(ctx: TenantContext): Promise<Map<PermissionKey, PermissionDef>> {
    const t = this.now().getTime();
    if (this.catalog && t - this.catalog.at < CATALOG_TTL_MS) return this.catalog.byKey;
    const defs = await this.deps.tenantTx(ctx, (tx) => this.deps.repo.loadCatalog(tx), {
      readOnly: true,
    });
    const byKey = new Map(defs.map((d) => [d.key, d]));
    this.catalog = { at: t, byKey };
    return byKey;
  }

  /** Drops the local entries of a tenant (JOB-024 consumer calls this after the version bump). */
  evictTenant(tenantId: string): void {
    for (const key of this.lru.keys()) if (key.startsWith(`${tenantId}:`)) this.lru.delete(key);
  }

  /** Only USER actors hold role assignments; SYSTEM/SCIM/WEBHOOK/PLATFORM actors are never authorised here. */
  private userIdOf(ctx: TenantContext): string | undefined {
    return ctx.actor.type === 'USER' ? ctx.actor.id : undefined;
  }

  private async currentVersion(tenantId: string): Promise<string | undefined> {
    try {
      return await this.deps.versions.read(tenantId);
    } catch (e) {
      this.deps.onVersionStoreError?.(e);
      return undefined; // cache bypass: DB is the source of truth
    }
  }

  private async grantsOf(ctx: TenantContext, userId: string): Promise<EffectiveGrants> {
    const nowDate = this.now();
    const today = todayUtc(nowDate);
    const version = await this.currentVersion(ctx.tenantId);
    const key = `${ctx.tenantId}:${userId}`;

    if (version !== undefined) {
      const hit = this.lru.get(key);
      if (
        hit &&
        hit.version === version &&
        hit.expiresAt > nowDate.getTime() &&
        hit.grants.computedFor === today
      ) {
        this.lru.delete(key); // refresh recency
        this.lru.set(key, hit);
        return hit.grants;
      }
    }

    const flightKey = `${key}:${version ?? 'nocache'}:${today}`;
    let flight = this.inflight.get(flightKey); // single-flight (§10)
    if (!flight) {
      flight = this.load(ctx, userId, today).finally(() => this.inflight.delete(flightKey));
      this.inflight.set(flightKey, flight);
    }
    const grants = await flight;
    if (version !== undefined) {
      this.lru.delete(key);
      this.lru.set(key, { grants, version, expiresAt: nowDate.getTime() + GRANT_CACHE_TTL_MS });
      while (this.lru.size > GRANT_CACHE_MAX_ENTRIES) {
        const oldest = this.lru.keys().next().value;
        if (oldest === undefined) break;
        this.lru.delete(oldest);
      }
    }
    return grants;
  }

  private async load(ctx: TenantContext, userId: string, today: string): Promise<EffectiveGrants> {
    const rows = await this.deps.tenantTx(
      ctx,
      (tx) => this.deps.repo.loadGrants(tx, ctx.tenantId, userId, today),
      { readOnly: true },
    );
    return buildEffectiveGrants(rows, today);
  }
}
