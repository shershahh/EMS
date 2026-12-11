// @ems/storage public surface (R0 LLD §4.4: other modules import only through `public`).
// S10-C2: IStorageProvider port ([BP] §3.4.2), S3-compatible adapter (CF-R2 / S3 / MinIO), key layout,
// StorageRouterService.forTenant, platform_ro config source, capability probe runner.
// S10-C3: IMalwareScanner port + ClamAV clamd INSTREAM adapter (§11.3, CONF-R0-18). The doc-worker
// deployable, JOB-010 scan job and freshclam sidecar wiring are not here (S03-C2b, D-3/D-4).
// NOT here: StorageFacade / upload pipeline (SO-01.., API-047..052; U1, S03-C2b, O1–O8, S04-C2, S07),
// probe persistence + platform audit (PA-1), JOB-021 scheduling (S03-C2b), API-064/065 (PJWT,
// OPEN-R0-02), a production StorageCredentialResolver (secret-store vendor OPEN-R0-03 / D-3).
export type * from '../ports/index.js';
export * from '../domain/keys.js';
export * from '../domain/effective-config.js';
export {
  ROUTER_CACHE_TTL_MS,
  StorageRouterService,
  type ProviderFactory,
  type StorageRouterOptions,
  type TenantStorageRoute,
} from '../application/storage-router.js';
export {
  MAX_PRESIGN_TTL_SEC,
  MULTIPART_PART_SIZE,
  S3StorageProvider,
  StorageError,
  type S3StorageProviderConfig,
  type StorageErrorReason,
} from '../infrastructure/s3-storage-provider.js';
export {
  runCapabilityProbe,
  type ProbeCheck,
  type ProbeOptions,
  type ProbeResult,
} from '../infrastructure/capability-probe.js';
export { PlatformRoStorageConfigSource } from '../infrastructure/platform-ro-storage-config-source.js';
export {
  ClamdMalwareScanner,
  CLAMD_DEFAULT_CHUNK_BYTES,
  CLAMD_DEFAULT_CONNECT_TIMEOUT_MS,
  CLAMD_DEFAULT_TIMEOUT_MS,
  interpretScanReply,
  interpretVersionReply,
  MalwareScannerError,
  parseClamdTime,
  SIGNATURE_MAX_AGE_SEC,
  type ClamdEndpoint,
  type ClamdMalwareScannerConfig,
  type MalwareScannerErrorReason,
} from '../infrastructure/clamd-malware-scanner.js';

import type { ProviderFactory } from '../application/storage-router.js';
import { S3StorageProvider } from '../infrastructure/s3-storage-provider.js';

/** Default ProviderFactory: one S3-compatible adapter per effective provider configuration. */
export const s3ProviderFactory: ProviderFactory = (cfg, credentials) =>
  new S3StorageProvider({
    id: cfg.providerId,
    kind: cfg.kind,
    endpoint: cfg.endpoint,
    region: cfg.region,
    forcePathStyle: cfg.forcePathStyle,
    bucketMap: cfg.bucketMap,
    credentials,
    capabilities: cfg.capabilities,
  });
