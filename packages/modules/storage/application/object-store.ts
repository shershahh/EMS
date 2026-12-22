// SQL for `app.storage_objects` (DB-042) and `ref.upload_purposes` (DB-062), run inside the caller's
// TenantTx (RLS: `tenant_isolation`). Rows come back as one `to_jsonb` document so the column list lives
// in a single place. Every statement carries the tenant predicate in addition to RLS (defence in depth).
import type { ObjectClass } from '../domain/keys.js';
import type { ObjectStatus, PurposePolicy, ScanStatus } from '../domain/upload-rules.js';
import type { StorageTx } from '../ports/upload.js';

export interface ObjectRow {
  id: string;
  class: ObjectClass;
  purpose: string;
  providerId: string;
  key: string | null;
  quarantineKey: string | null;
  sha256Hex: string;
  size: number;
  contentType: string;
  status: ObjectStatus;
  scanStatus: ScanStatus;
  rejectReason: string | null;
  legalHold: boolean;
  ownerRefType: string | null;
  ownerRefId: string | null;
  createdBy: string;
  createdAt: Date;
  uploadedAt: Date | null;
  promotedAt: Date | null;
  deletedAt: Date | null;
  version: number;
}

interface Json {
  id: string;
  class: ObjectClass;
  purpose: string;
  provider_id: string;
  key: string | null;
  quarantine_key: string | null;
  sha256: string;
  size: number | string;
  content_type: string;
  status: ObjectStatus;
  scan_status: ScanStatus;
  reject_reason: string | null;
  legal_hold: boolean;
  owner_ref_type: string | null;
  owner_ref_id: string | null;
  created_by: string;
  created_at: string;
  uploaded_at: string | null;
  promoted_at: string | null;
  deleted_at: string | null;
  version: number;
}

const date = (v: string | null): Date | null => (v === null ? null : new Date(v));

export function toObjectRow(j: Json): ObjectRow {
  return {
    id: j.id,
    class: j.class,
    purpose: j.purpose,
    providerId: j.provider_id,
    key: j.key,
    quarantineKey: j.quarantine_key,
    // jsonb renders bytea as `\x<hex>`
    sha256Hex: j.sha256.replace(/^\\x/, ''),
    size: Number(j.size),
    contentType: j.content_type,
    status: j.status,
    scanStatus: j.scan_status,
    rejectReason: j.reject_reason,
    legalHold: j.legal_hold,
    ownerRefType: j.owner_ref_type,
    ownerRefId: j.owner_ref_id,
    createdBy: j.created_by,
    createdAt: new Date(j.created_at),
    uploadedAt: date(j.uploaded_at),
    promotedAt: date(j.promoted_at),
    deletedAt: date(j.deleted_at),
    version: j.version,
  };
}

/** The object row, or null when absent or invisible to the tenant (RLS). */
export async function getObject(
  tx: StorageTx,
  objectId: string,
  opts: { forUpdate?: boolean } = {},
): Promise<ObjectRow | null> {
  const rows = opts.forUpdate
    ? await tx.$queryRaw<{ j: Json }[]>`
        SELECT to_jsonb(o) AS j FROM app.storage_objects o
         WHERE o.tenant_id = app.current_tenant() AND o.id = ${objectId}::uuid FOR UPDATE`
    : await tx.$queryRaw<{ j: Json }[]>`
        SELECT to_jsonb(o) AS j FROM app.storage_objects o
         WHERE o.tenant_id = app.current_tenant() AND o.id = ${objectId}::uuid`;
  const first = rows[0];
  return first ? toObjectRow(first.j) : null;
}

export async function loadPurpose(tx: StorageTx, code: string): Promise<PurposePolicy | null> {
  const rows = await tx.$queryRaw<
    {
      code: string;
      owner_module: string;
      data_class: ObjectClass;
      max_bytes: string;
      allowed_types: string[];
      required_permission: string;
    }[]
  >`SELECT code, owner_module, data_class, max_bytes::text AS max_bytes, allowed_types, required_permission
      FROM ref.upload_purposes WHERE code = ${code}`;
  const r = rows[0];
  if (!r) return null;
  return {
    code: r.code,
    ownerModule: r.owner_module,
    dataClass: r.data_class,
    maxBytes: Number(r.max_bytes),
    allowedTypes: r.allowed_types,
    requiredPermission: r.required_permission,
  };
}

/** Bytes held by live objects of the tenant (PENDING_UPLOAD, QUARANTINED, PROMOTED), for `storage_gb`. */
export async function usedBytes(tx: StorageTx): Promise<number> {
  const rows = await tx.$queryRaw<{ used: string }[]>`
    SELECT coalesce(sum(size), 0)::text AS used FROM app.storage_objects
     WHERE tenant_id = app.current_tenant() AND status IN ('PENDING_UPLOAD','QUARANTINED','PROMOTED')`;
  return Number(rows[0]?.used ?? '0');
}

/** `app.user_accounts.person_id`, falling back to the account id when it has no person yet. */
export async function personIdOf(tx: StorageTx, userId: string): Promise<string> {
  const rows = await tx.$queryRaw<{ person_id: string | null }[]>`
    SELECT person_id FROM app.user_accounts
     WHERE tenant_id = app.current_tenant() AND id = ${userId}::uuid`;
  return rows[0]?.person_id ?? userId;
}

/** Reads a provider stream fully; null when it exceeds `maxBytes`. */
export async function readCapped(
  body: AsyncIterable<unknown>,
  maxBytes: number,
): Promise<Buffer | null> {
  const parts: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    const b = Buffer.from(chunk as Uint8Array);
    total += b.length;
    if (total > maxBytes) return null;
    parts.push(b);
  }
  return Buffer.concat(parts);
}
