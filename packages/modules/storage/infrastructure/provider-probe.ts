// JOB-021 `storage.provider.probe` body (R0 LLD §5.4.10 "Capability probe", [BP] §3.4.7): probe every ACTIVE
// provider (or one, for API-065) with the existing `runCapabilityProbe` and persist the result to
// `control.storage_providers` (capabilities, probe_status, probed_at, worm_capable). Reads through a
// `platform_ro` pool, writes through a `control_rw` pool (R0 LLD §5.1 ownership). Platform audit of the
// write (§6.5) is the caller's hook (`onProbed`): the platform audit facade is bound in the worker.
import type pg from 'pg';

import type { StorageCredentialResolver, StorageProviderRecord } from '../ports/index.js';
import { runCapabilityProbe, type ProbeOptions, type ProbeResult } from './capability-probe.js';
import { S3StorageProvider } from './s3-storage-provider.js';

export interface ProbeProviderCatalog {
  listActive(providerId?: string): Promise<StorageProviderRecord[]>;
}

export interface ProbeResultStore {
  save(result: ProbeResult): Promise<void>;
}

export class PlatformRoProbeProviderCatalog implements ProbeProviderCatalog {
  /** `pool` must connect as `platform_ro`. */
  constructor(private readonly pool: pg.Pool) {}

  async listActive(providerId?: string): Promise<StorageProviderRecord[]> {
    const { rows } = await this.pool.query<{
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
    }>(
      `SELECT id, kind, endpoint, region, force_path_style, bucket_map, credentials_ref, india_region,
              capabilities, probe_status, worm_capable, status
         FROM control.storage_providers
        WHERE status = 'ACTIVE' AND ($1::text IS NULL OR id = $1)
        ORDER BY id`,
      [providerId ?? null],
    );
    return rows.map((r) => ({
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
    }));
  }
}

export class ControlRwProbeResultStore implements ProbeResultStore {
  /** `pool` must connect as `control_rw`. */
  constructor(private readonly pool: pg.Pool) {}

  async save(r: ProbeResult): Promise<void> {
    await this.pool.query(
      `UPDATE control.storage_providers
          SET capabilities = $2::jsonb, probe_status = $3, probed_at = $4, worm_capable = $5
        WHERE id = $1`,
      [r.providerId, JSON.stringify(r.capabilities), r.status, r.probedAt, r.wormCapable],
    );
  }
}

export interface ProbeProvidersDeps {
  readonly catalog: ProbeProviderCatalog;
  readonly credentials: StorageCredentialResolver;
  readonly store: ProbeResultStore;
  readonly probeOptions?: ProbeOptions;
  /** Called after each result is saved (platform audit, metrics, alert on FAIL). */
  readonly onProbed?: (r: ProbeResult) => void | Promise<void>;
  /** Called when a provider could not even be probed (credentials, config); other providers continue. */
  readonly onError?: (providerId: string, e: unknown) => void;
}

/** One pass over the active providers. A failing provider never stops the others. */
export async function probeProviders(
  d: ProbeProvidersDeps,
  providerId?: string,
): Promise<ProbeResult[]> {
  const results: ProbeResult[] = [];
  for (const p of await d.catalog.listActive(providerId)) {
    try {
      const credentials = await d.credentials.resolve(p.credentialsRef);
      const provider = new S3StorageProvider({
        id: p.id,
        kind: p.kind,
        endpoint: p.endpoint,
        region: p.region,
        forcePathStyle: p.forcePathStyle,
        bucketMap: p.bucketMap,
        credentials,
        capabilities: p.capabilities,
      });
      const result = await runCapabilityProbe(provider, p.bucketMap, d.probeOptions);
      await d.store.save(result);
      await d.onProbed?.(result);
      results.push(result);
    } catch (e) {
      d.onError?.(p.id, e);
    }
  }
  return results;
}
