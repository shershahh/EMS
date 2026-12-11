// `control.tenant_storage_configs` (DB-017) + `control.storage_providers` (DB-016), migration 0011,
// read through a `platform_ro` pool (SELECT-only on `control`, read-only transactions, §6.2.1). The
// StorageRouter is a reader named in the R0 LLD §5.1 ownership matrix. Parameterised queries only;
// `credentials_ref` is a secret-store path, never a secret.
import type pg from 'pg';

import type {
  StorageProviderRecord,
  TenantStorageConfigSource,
  TenantStorageRecord,
} from '../ports/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface ProviderRow {
  id: string;
  kind: StorageProviderRecord['kind'];
  endpoint: string;
  region: string;
  force_path_style: boolean;
  bucket_map: Record<string, string>;
  credentials_ref: string;
  india_region: boolean;
  capabilities: StorageProviderRecord['capabilities'];
  probe_status: StorageProviderRecord['probeStatus'];
  worm_capable: boolean;
  status: StorageProviderRecord['status'];
}

const toProvider = (r: ProviderRow): StorageProviderRecord => ({
  id: r.id,
  kind: r.kind,
  endpoint: r.endpoint,
  region: r.region,
  forcePathStyle: r.force_path_style,
  bucketMap: r.bucket_map,
  credentialsRef: r.credentials_ref,
  indiaRegion: r.india_region,
  capabilities: r.capabilities,
  probeStatus: r.probe_status,
  wormCapable: r.worm_capable,
  status: r.status,
});

const PROVIDER_COLS = (a: string) =>
  `json_build_object('id', ${a}.id, 'kind', ${a}.kind, 'endpoint', ${a}.endpoint, 'region', ${a}.region,
     'force_path_style', ${a}.force_path_style, 'bucket_map', ${a}.bucket_map,
     'credentials_ref', ${a}.credentials_ref, 'india_region', ${a}.india_region,
     'capabilities', ${a}.capabilities, 'probe_status', ${a}.probe_status,
     'worm_capable', ${a}.worm_capable, 'status', ${a}.status)`;

export class PlatformRoStorageConfigSource implements TenantStorageConfigSource {
  /** `pool` must connect as `platform_ro`. */
  constructor(private readonly pool: pg.Pool) {}

  async forTenant(tenantId: string): Promise<TenantStorageRecord | null> {
    if (!UUID.test(tenantId)) throw new TypeError('tenantId must be a lowercase UUID');
    const { rows } = await this.pool.query<{
      residency_mode: TenantStorageRecord['residencyMode'];
      fallback_provider: string | null;
      migration_state: string;
      endpoint: string | null;
      bucket_map: Record<string, string> | null;
      credentials_ref: string | null;
      version: number;
      primary: ProviderRow;
      worm: ProviderRow;
    }>(
      `SELECT c.residency_mode, c.fallback_provider, c.migration_state, c.endpoint, c.bucket_map,
              c.credentials_ref, c.version, ${PROVIDER_COLS('p')} AS primary, ${PROVIDER_COLS('w')} AS worm
         FROM control.tenant_storage_configs c
         JOIN control.storage_providers p ON p.id = c.primary_provider
         JOIN control.storage_providers w ON w.id = c.worm_provider
        WHERE c.tenant_id = $1`,
      [tenantId],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      tenantId,
      residencyMode: r.residency_mode,
      fallbackProvider: r.fallback_provider,
      migrationState: r.migration_state,
      endpoint: r.endpoint,
      bucketMap: r.bucket_map,
      credentialsRef: r.credentials_ref,
      version: r.version,
      primary: toProvider(r.primary),
      worm: toProvider(r.worm),
    };
  }
}
