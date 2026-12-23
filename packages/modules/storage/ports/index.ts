// Ports of the storage module (R0 LLD §5.4.10, [BP] §3.4.2 p25).
//
// `IStorageProvider` is the frozen Blueprint interface; its method names, parameters and option
// fields are copied from [BP] §3.4.2. The Blueprint names but does not define `PutResult`,
// `ObjectMeta`, `Url`, `Page` or the `range` / `cursor` shapes: those are
// [DERIVED, CONF-IMPL-R0-07] mechanical shapes, kept minimal. `Url` mirrors the API-047 response
// `upload: {method, url, headers, expiresAt}` (R0 LLD §7.1).
//
// Keys are LOGICAL keys `{bucketRole}/{physical key}` ([DERIVED, CONF-IMPL-R0-07], see
// domain/keys.ts): the first segment selects the bucket from the provider's `bucket_map`.
import type { Readable } from 'node:stream';

/** [BP] §3.4.2 `capabilities()` and `control.storage_providers.capabilities` (DB-016). */
export interface ProviderCapabilities {
  objectLock: boolean;
  versioning: boolean;
  lifecycle: boolean;
  multipart: boolean;
  presign: boolean;
  eventNotifications: boolean;
}

export interface PutOptions {
  /** SHA-256 of the bytes being stored, 32 bytes ([BP] §3.4.2: platform keeps its own SHA-256). */
  sha256: Uint8Array;
  contentType: string;
  contentLength: number;
  metadata: Record<string, string>;
  /**
   * Object Lock retention applied atomically with the write (WORM bucket only, R0 LLD §5.4.5 export:
   * COMPLIANCE in production, GOVERNANCE elsewhere). Needs a single-PUT body (Uint8Array).
   */
  retention?: { mode: 'COMPLIANCE' | 'GOVERNANCE'; retainUntil: Date };
}

export interface PutResult {
  key: string;
  size: number;
  /** Lowercase hex of the SHA-256 the caller declared and the provider verified (single PUT). */
  sha256: string;
  /** Provider object version when the bucket is versioned (WORM bucket), else null. */
  versionId: string | null;
}

export interface ObjectMeta {
  key: string;
  size: number;
  contentType: string | null;
  lastModified: Date | null;
  metadata: Record<string, string>;
}

/** Inclusive byte range, as in an HTTP `Range: bytes=start-end` header. */
export interface ByteRange {
  start: number;
  end: number;
}

export interface PresignPutOptions {
  /** ≤ 300 s (R0 LLD §11.3 "Signed URLs"). */
  ttlSec: number;
  /** [min, max] bytes. A presigned PUT can pin only an exact length, so min must equal max. */
  contentLengthRange: readonly [number, number];
  contentType: string;
  sha256: Uint8Array;
}

export interface PresignGetOptions {
  ttlSec: number;
  responseDisposition: string;
}

export interface Url {
  method: 'PUT' | 'GET';
  url: string;
  /** Headers the client must send unchanged (they are part of the signature). */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface PageItem {
  key: string;
  size: number;
  lastModified: Date | null;
}

export interface Page {
  items: PageItem[];
  /** Opaque continuation cursor; null on the last page. */
  nextCursor: string | null;
}

export interface IStorageProvider {
  readonly id: string;
  capabilities(): ProviderCapabilities;
  putObject(key: string, body: Uint8Array | Readable, opts: PutOptions): Promise<PutResult>;
  getObject(key: string, range?: ByteRange): Promise<Readable>;
  headObject(key: string): Promise<ObjectMeta>;
  deleteObject(key: string): Promise<void>;
  copyObject(srcKey: string, dstKey: string): Promise<void>;
  presignPut(key: string, opts: PresignPutOptions): Promise<Url>;
  presignGet(key: string, opts: PresignGetOptions): Promise<Url>;
  listPrefix(prefix: string, cursor?: string | null): Promise<Page>;
}

/** Provider access keys resolved from `credentials_ref` (a secret-store path, never the secret). */
export interface StorageCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

/**
 * Resolves `credentials_ref` through the secret store ([BP] §3.4.4 rule 5). The secret-store vendor
 * is OPEN-R0-03 (D-3): no production implementation exists yet; tests inject a static resolver.
 */
export interface StorageCredentialResolver {
  resolve(credentialsRef: string): Promise<StorageCredentials>;
}

/** One `control.storage_providers` row (DB-016), as read through platform_ro. */
export interface StorageProviderRecord {
  id: string;
  kind: 'CF_R2' | 'S3' | 'MINIO';
  endpoint: string;
  region: string;
  forcePathStyle: boolean;
  bucketMap: Record<string, string>;
  credentialsRef: string;
  indiaRegion: boolean;
  capabilities: Partial<ProviderCapabilities>;
  probeStatus: 'UNPROBED' | 'PASS' | 'FAIL';
  wormCapable: boolean;
  status: 'ACTIVE' | 'DISABLED';
}

/** One `control.tenant_storage_configs` row (DB-017) with its primary and WORM provider rows. */
export interface TenantStorageRecord {
  tenantId: string;
  residencyMode: 'STANDARD' | 'INDIA_STRICT';
  fallbackProvider: string | null;
  migrationState: string;
  endpoint: string | null;
  bucketMap: Record<string, string> | null;
  credentialsRef: string | null;
  version: number;
  primary: StorageProviderRecord;
  worm: StorageProviderRecord;
}

export interface TenantStorageConfigSource {
  /** null when the tenant has no storage config row (not provisioned: PV-03). */
  forTenant(tenantId: string): Promise<TenantStorageRecord | null>;
}

// ---------------------------------------------------------------------------------------------------
// IMalwareScanner (R0 LLD §11.3 "Malware scanner", §11.5 ClamAV row, CONF-R0-18 ACCEPTED).
// The LLD names the port and its ClamAV implementation (clamd INSTREAM over a local socket) but does
// not print its shape: `scan` / `health` and the verdict / error shapes below are
// [DERIVED, CONF-IMPL-R0-10] and kept minimal. Fail-closed contract: `scan` resolves CLEAN only on an
// explicit clean verdict from the engine; every other outcome is INFECTED or a thrown
// MalwareScannerError, and the caller (JOB-010) leaves the object QUARANTINED and retries (§11.3
// "Retries": scanner unavailable → never auto-promoted).

export type MalwareVerdict =
  | { status: 'CLEAN' }
  | {
      status: 'INFECTED';
      /** Engine signature name, sanitized (printable ASCII, ≤ 200 chars). */
      signature: string;
    };

export interface MalwareScannerHealth {
  /** e.g. `ClamAV 1.4.3`. */
  engineVersion: string;
  /** Signature database version (ClamAV daily.cvd version), null if the engine reports none. */
  signatureVersion: number | null;
  /** Build time of the loaded signature database, null if the engine reports none. */
  signatureTime: Date | null;
  /** Seconds between `signatureTime` and the check time; null with `signatureTime`. */
  signatureAgeSec: number | null;
  /** false when the signature age is unknown or > 24 h (R0 LLD §11.3, CONF-R0-18): readiness fails. */
  ready: boolean;
}

export interface IMalwareScanner {
  scan(body: Uint8Array | Readable): Promise<MalwareVerdict>;
  health(now?: Date): Promise<MalwareScannerHealth>;
}
