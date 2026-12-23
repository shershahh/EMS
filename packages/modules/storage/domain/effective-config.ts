// Effective provider settings for a tenant (DB-017 column comments, R0 LLD §6.2.2):
//   endpoint / bucket_map / credentials_ref on tenant_storage_configs override the provider row;
//   NULL = use the provider's value. R0 runs a single provider (CONF-R0-08, LLD-R0-ADR-008): the
//   `r0_single_provider` CHECK keeps fallback_provider NULL and migration_state NONE, so the router
//   never returns a fallback in R0 (§5.4.10 "fallback is always null in R0").
import type { StorageProviderRecord, TenantStorageRecord } from '../ports/index.js';

export interface EffectiveProviderConfig {
  providerId: string;
  kind: StorageProviderRecord['kind'];
  endpoint: string;
  region: string;
  forcePathStyle: boolean;
  bucketMap: Record<string, string>;
  credentialsRef: string;
  capabilities: StorageProviderRecord['capabilities'];
}

export class StorageConfigError extends Error {
  constructor(
    readonly reason:
      'NOT_PROVISIONED' | 'PROVIDER_DISABLED' | 'NOT_R0_SINGLE_PROVIDER' | 'NOT_WORM_CAPABLE',
    message: string,
  ) {
    super(message);
    this.name = 'StorageConfigError';
  }
}

function fromProvider(p: StorageProviderRecord): EffectiveProviderConfig {
  if (p.status !== 'ACTIVE')
    throw new StorageConfigError('PROVIDER_DISABLED', `storage provider ${p.id} is ${p.status}`);
  return {
    providerId: p.id,
    kind: p.kind,
    endpoint: p.endpoint,
    region: p.region,
    forcePathStyle: p.forcePathStyle,
    bucketMap: p.bucketMap,
    credentialsRef: p.credentialsRef,
    capabilities: p.capabilities,
  };
}

/** Primary provider settings with the tenant's overrides applied. */
export function effectivePrimary(t: TenantStorageRecord): EffectiveProviderConfig {
  if (t.fallbackProvider !== null || t.migrationState !== 'NONE')
    // Unreachable while the DB CHECK holds; re-checked rather than trusted (fail closed).
    throw new StorageConfigError(
      'NOT_R0_SINGLE_PROVIDER',
      'R0 supports a single storage provider (CONF-R0-08)',
    );
  const base = fromProvider(t.primary);
  return {
    ...base,
    endpoint: t.endpoint ?? base.endpoint,
    bucketMap: t.bucketMap ?? base.bucketMap,
    credentialsRef: t.credentialsRef ?? base.credentialsRef,
  };
}

/**
 * WORM target settings. [DERIVED, CONF-IMPL-R0-07] DB-017 does not say whether the endpoint /
 * bucket_map / credentials_ref overrides also apply to `worm_provider`; they are applied to the
 * primary only and the WORM provider is used as registered (owner to ratify). [BP] §3.4.7: a provider that has not passed the capability probe (incl. the
 * Object Lock deny-delete test, DB-016 `worm_capable`) is never used as an archive target.
 */
export function effectiveWorm(t: TenantStorageRecord): EffectiveProviderConfig {
  if (!t.worm.wormCapable)
    throw new StorageConfigError(
      'NOT_WORM_CAPABLE',
      `storage provider ${t.worm.id} has not passed the WORM capability probe`,
    );
  return fromProvider(t.worm);
}
