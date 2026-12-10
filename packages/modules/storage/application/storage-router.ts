// StorageRouterService (R0 LLD §5.4.10 "Router"; [BP] §3.4.2):
//   forTenant(tenantId) → reads tenant_storage_configs (cache 30 s [BP] §3.4.2, invalidated on change)
//   → primary adapter; fallback is always null in R0.
// [DERIVED, CONF-IMPL-R0-07] the route also exposes the tenant's WORM target (DB-017 `worm_provider`,
// used by the audit export and the Class B mirror), resolved lazily so a tenant whose WORM provider has
// not passed the probe can still use its primary. Adapters are built once per effective configuration
// and reused; failures to resolve are not cached.
import {
  effectivePrimary,
  effectiveWorm,
  StorageConfigError,
  type EffectiveProviderConfig,
} from '../domain/effective-config.js';
import type {
  IStorageProvider,
  StorageCredentialResolver,
  TenantStorageConfigSource,
  TenantStorageRecord,
} from '../ports/index.js';

/** [BP] §3.4.2: config cache TTL 30 seconds. */
export const ROUTER_CACHE_TTL_MS = 30_000;

export interface TenantStorageRoute {
  tenantId: string;
  residencyMode: TenantStorageRecord['residencyMode'];
  /** Config row version the route was built from. */
  configVersion: number;
  primary: IStorageProvider;
  /** Always null in R0 (single provider, CONF-R0-08). */
  fallback: null;
  /** The WORM archive target; throws StorageConfigError NOT_WORM_CAPABLE until it passed the probe. */
  worm(): Promise<IStorageProvider>;
}

export type ProviderFactory = (
  cfg: EffectiveProviderConfig,
  credentials: Awaited<ReturnType<StorageCredentialResolver['resolve']>>,
) => IStorageProvider;

export interface StorageRouterOptions {
  ttlMs?: number;
  now?: () => number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class StorageRouterService {
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly routes = new Map<string, { at: number; route: Promise<TenantStorageRoute> }>();
  private readonly providers = new Map<string, Promise<IStorageProvider>>();

  constructor(
    private readonly source: TenantStorageConfigSource,
    private readonly credentials: StorageCredentialResolver,
    private readonly factory: ProviderFactory,
    opts: StorageRouterOptions = {},
  ) {
    this.ttlMs = opts.ttlMs ?? ROUTER_CACHE_TTL_MS;
    this.now = opts.now ?? Date.now;
  }

  forTenant(tenantId: string): Promise<TenantStorageRoute> {
    if (!UUID.test(tenantId)) throw new TypeError('tenantId must be a lowercase UUID');
    const hit = this.routes.get(tenantId);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.route;
    const route = this.build(tenantId);
    this.routes.set(tenantId, { at: this.now(), route });
    route.catch(() => {
      if (this.routes.get(tenantId)?.route === route) this.routes.delete(tenantId);
    });
    return route;
  }

  /** Drop the cached route ("invalidated on change", [BP] §3.4.2). */
  invalidate(tenantId?: string): void {
    if (tenantId === undefined) this.routes.clear();
    else this.routes.delete(tenantId);
  }

  private async build(tenantId: string): Promise<TenantStorageRoute> {
    const rec = await this.source.forTenant(tenantId);
    if (!rec)
      throw new StorageConfigError('NOT_PROVISIONED', `tenant ${tenantId} has no storage config`);
    const primary = await this.provider(effectivePrimary(rec));
    let worm: Promise<IStorageProvider> | undefined;
    return {
      tenantId,
      residencyMode: rec.residencyMode,
      configVersion: rec.version,
      primary,
      fallback: null,
      worm: () => {
        worm ??= (async () => this.provider(effectiveWorm(rec)))();
        worm.catch(() => (worm = undefined));
        return worm;
      },
    };
  }

  private provider(cfg: EffectiveProviderConfig): Promise<IStorageProvider> {
    const sig = JSON.stringify([
      cfg.providerId,
      cfg.endpoint,
      cfg.region,
      cfg.forcePathStyle,
      Object.entries(cfg.bucketMap).sort(),
      cfg.credentialsRef,
      cfg.capabilities,
    ]);
    let p = this.providers.get(sig);
    if (!p) {
      p = this.credentials.resolve(cfg.credentialsRef).then((c) => this.factory(cfg, c));
      this.providers.set(sig, p);
      p.catch(() => this.providers.delete(sig));
    }
    return p;
  }
}
