// Upload pipeline rules (R0 LLD §5.2.4 SO-01..SO-06, §11.3 Files). Pure: no I/O.
//
// Error codes are the names of the kernel Problem catalog (`ERROR_CATALOG`); the storage module does not
// import the kernel, the HTTP layer maps `UploadError.code` to `ProblemError(code, ...)`.
import type { ObjectClass } from './keys.js';

export type UploadErrorCode =
  | 'VALIDATION_FAILED'
  | 'QUOTA_EXCEEDED'
  | 'AUTHZ_FORBIDDEN'
  | 'NOT_FOUND_OBJECT'
  | 'CONFLICT_STATE'
  | 'STORAGE_UPLOAD_INCOMPLETE'
  | 'STORAGE_OBJECT_NOT_READY'
  | 'STORAGE_OBJECT_REJECTED';

export class UploadError extends Error {
  constructor(
    readonly code: UploadErrorCode,
    message: string,
    /** Problem+JSON title parameters, e.g. `{ reason }` or `{ code: 'storage_gb' }`. */
    readonly params: Readonly<Record<string, string>> = {},
  ) {
    super(message);
    this.name = 'UploadError';
  }
}

/** Presigned URL / upload window: ≤ 300 s (R0 LLD §11.3 "Signed URLs"). */
export const UPLOAD_TTL_SEC = 300;
/** SO-05: `created_at + ttl + 1 h` elapsed (grace after the presign TTL). */
export const EXPIRE_GRACE_SEC = 3600;
/** Download presign (PUBLIC 302): ≤ 5 min (API-051). */
export const DOWNLOAD_TTL_SEC = 300;

export const OBJECT_STATUSES = [
  'PENDING_UPLOAD',
  'QUARANTINED',
  'PROMOTED',
  'REJECTED',
  'EXPIRED',
  'DELETED',
] as const;
export type ObjectStatus = (typeof OBJECT_STATUSES)[number];
export type ScanStatus = 'PENDING' | 'VERIFIED' | 'INFECTED' | 'REJECTED' | 'ERROR';
/** EVT-022 `reason`. */
export type RejectReason = 'INFECTED' | 'SHA_MISMATCH' | 'TYPE_MISMATCH';

/** One `ref.upload_purposes` row (DB-062). */
export interface PurposePolicy {
  code: string;
  ownerModule: string;
  dataClass: ObjectClass;
  maxBytes: number;
  allowedTypes: readonly string[];
  requiredPermission: string;
}

export interface InitiateRequest {
  purpose: string;
  fileName: string;
  contentType: string;
  size: number;
  /** Lowercase or uppercase hex SHA-256 of the plaintext (API-047, [BP] §3.4.4). */
  sha256: string;
  /** Optional owning module record; normally linked later by the owning module (§11.3 "Persistence"). */
  ownerRefType?: string;
  ownerRefId?: string;
}

export interface ValidInitiate {
  purpose: string;
  contentType: string;
  size: number;
  sha256Hex: string;
  ownerRefType: string | null;
  ownerRefId: string | null;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// eslint-disable-next-line no-control-regex
const BAD_FILE_NAME = /[\u0000-\u001f\u007f/\\]/;

/** SO-01 guard: size ≤ purpose max, type in allowlist, checksum present (§11.3 MIME / Size / Checksum). */
export function validateInitiate(policy: PurposePolicy, req: InitiateRequest): ValidInitiate {
  if (typeof req.fileName !== 'string' || req.fileName === '' || req.fileName.length > 255)
    throw new UploadError('VALIDATION_FAILED', 'fileName must be 1..255 characters');
  if (BAD_FILE_NAME.test(req.fileName))
    throw new UploadError(
      'VALIDATION_FAILED',
      'fileName contains a path separator or control character',
    );
  if (!Number.isSafeInteger(req.size) || req.size <= 0)
    throw new UploadError('VALIDATION_FAILED', 'size must be a positive integer');
  if (req.size > policy.maxBytes)
    throw new UploadError('VALIDATION_FAILED', 'size exceeds the purpose maximum');
  const contentType = String(req.contentType).trim().toLowerCase();
  if (!policy.allowedTypes.some((t) => t.toLowerCase() === contentType))
    throw new UploadError('VALIDATION_FAILED', 'contentType is not allowed for this purpose');
  const sha256Hex = String(req.sha256).toLowerCase();
  if (!SHA256_HEX.test(sha256Hex))
    throw new UploadError('VALIDATION_FAILED', 'sha256 must be 64 hex characters');
  const ownerRefType = req.ownerRefType ?? null;
  const ownerRefId = req.ownerRefId?.toLowerCase() ?? null;
  if ((ownerRefType === null) !== (ownerRefId === null))
    throw new UploadError('VALIDATION_FAILED', 'ownerRefType and ownerRefId go together');
  if (ownerRefId !== null && !UUID.test(ownerRefId))
    throw new UploadError('VALIDATION_FAILED', 'ownerRefId must be a UUID');
  return { purpose: policy.code, contentType, size: req.size, sha256Hex, ownerRefType, ownerRefId };
}

/** Duck-typed so the application layer need not import the S3 adapter's `StorageError`. */
export function isProviderNotFound(e: unknown): boolean {
  return (
    typeof e === 'object' &&
    e !== null &&
    (e as { name?: unknown }).name === 'StorageError' &&
    (e as { reason?: unknown }).reason === 'NOT_FOUND'
  );
}

/** EVT-019 `classification` uses lowercase `public` (catalog schema), the DB uses `PUBLIC`. */
export const eventClassification = (cls: ObjectClass): 'A' | 'B' | 'public' =>
  cls === 'PUBLIC' ? 'public' : cls;
