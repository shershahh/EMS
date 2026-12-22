// Upload pipeline, request side: SO-01 `initiate` (API-047) and SO-02 `complete` (API-049), R0 LLD §5.2.4.
// Authorization of the purpose permission and the entitlement guard are the HTTP layer's (wave 2); the
// service enforces everything else in the SO-01/SO-02 guard columns. Provider I/O always runs outside
// the TenantTx (§5.4.1): read in a short tx, call the provider, persist in another.
import { quarantineObjectKey } from '../domain/keys.js';
import { getObject, loadPurpose, personIdOf, usedBytes, type ObjectRow } from './object-store.js';
import type { StorageRouterService } from './storage-router.js';
import {
  UPLOAD_TTL_SEC,
  UploadError,
  eventClassification,
  isProviderNotFound,
  validateInitiate,
  type InitiateRequest,
  type ObjectStatus,
  type ScanStatus,
} from '../domain/upload-rules.js';
import type { Url } from '../ports/index.js';
import type {
  StorageAudit,
  StorageContext,
  StorageEventOutbox,
  StorageQuotaPolicy,
  StorageTenantTx,
} from '../ports/upload.js';

/** API-049 / API-050 `FileDto`. [DERIVED, CONF-IMPL-R0-26] the LLD names the type but not its fields;
 * the provider keys are never part of it ([BP] §3.4.3). */
export interface FileDto {
  id: string;
  purpose: string;
  class: 'A' | 'B' | 'PUBLIC';
  contentType: string;
  size: number;
  status: ObjectStatus;
  scanStatus: ScanStatus;
  rejectReason: string | null;
  createdAt: string;
  uploadedAt: string | null;
  promotedAt: string | null;
}

export const toFileDto = (r: ObjectRow): FileDto => ({
  id: r.id,
  purpose: r.purpose,
  class: r.class,
  contentType: r.contentType,
  size: r.size,
  status: r.status,
  scanStatus: r.scanStatus,
  rejectReason: r.rejectReason,
  createdAt: r.createdAt.toISOString(),
  uploadedAt: r.uploadedAt?.toISOString() ?? null,
  promotedAt: r.promotedAt?.toISOString() ?? null,
});

/** API-047 response. */
export interface InitiateResult {
  objectId: string;
  upload: { method: 'PUT'; url: string; headers: Record<string, string>; expiresAt: Date };
}

export interface UploadServiceDeps<C extends StorageContext> {
  readonly tenantTx: StorageTenantTx<C>;
  readonly router: Pick<StorageRouterService, 'forTenant'>;
  readonly outbox: StorageEventOutbox;
  readonly audit: StorageAudit<C>;
  readonly quota: StorageQuotaPolicy;
  /** UUIDv7 generator (`uuidv7` from the kernel). */
  readonly newId: () => string;
  readonly now?: () => Date;
}

export class UploadService<C extends StorageContext> {
  constructor(private readonly d: UploadServiceDeps<C>) {}

  /** SO-01. Caller must already hold the purpose's `required_permission` and the entitlement. */
  async initiate(ctx: C, req: InitiateRequest): Promise<InitiateResult> {
    const d = this.d;
    const route = await d.router.forTenant(ctx.tenantId);
    const limit = await d.quota.limitBytes(ctx.tenantId);
    const objectId = d.newId();
    const providerId = route.primary.id;

    const created = await d.tenantTx(ctx, async (tx) => {
      const policy = await loadPurpose(tx, String(req.purpose));
      if (!policy) throw new UploadError('VALIDATION_FAILED', 'unknown upload purpose');
      const v = validateInitiate(policy, req);
      if (limit !== null && (await usedBytes(tx)) + v.size > limit)
        throw new UploadError('QUOTA_EXCEEDED', 'storage_gb quota exhausted', {
          code: 'storage_gb',
        });
      const cls = policy.dataClass;
      const quarantineKey = quarantineObjectKey(cls, ctx.tenantId, objectId);
      // DB-042: class A/B rows must carry `encryption`; the ESDK message header holds the wrapped data
      // key and KEK ARN itself, so only the format is recorded (CONF-IMPL-R0-26).
      const encryption = cls === 'PUBLIC' ? null : JSON.stringify({ format: 'ESDK' });
      await tx.$executeRaw`
        INSERT INTO app.storage_objects
          (tenant_id, id, class, purpose, provider_id, quarantine_key, sha256, size, content_type,
           encryption, owner_ref_type, owner_ref_id, created_by)
        VALUES (app.current_tenant(), ${objectId}::uuid, ${cls}, ${v.purpose}, ${providerId}, ${quarantineKey},
                decode(${v.sha256Hex}, 'hex'), ${v.size}::bigint, ${v.contentType}, ${encryption}::jsonb,
                ${v.ownerRefType}, ${v.ownerRefId}::uuid, ${ctx.actor.id}::uuid)`;
      await d.audit.record(tx, ctx, {
        action: 'storage.object.initiated',
        resourceType: 'storage_object',
        resourceId: objectId,
        sourceChannel: 'API',
      });
      return {
        cls,
        quarantineKey,
        contentType: v.contentType,
        size: v.size,
        sha256Hex: v.sha256Hex,
      };
    });

    if (created.cls !== 'PUBLIC') {
      // A/B: bytes stream through the API (API-048), which encrypts and writes to quarantine.
      const now = (d.now ?? (() => new Date()))();
      return {
        objectId,
        upload: {
          method: 'PUT',
          url: `/api/v1/files/uploads/${objectId}/content`,
          headers: {},
          expiresAt: new Date(now.getTime() + UPLOAD_TTL_SEC * 1000),
        },
      };
    }
    const url: Url = await route.primary.presignPut(created.quarantineKey, {
      ttlSec: UPLOAD_TTL_SEC,
      contentLengthRange: [created.size, created.size],
      contentType: created.contentType,
      sha256: Buffer.from(created.sha256Hex, 'hex'),
    });
    return {
      objectId,
      upload: { method: 'PUT', url: url.url, headers: url.headers, expiresAt: url.expiresAt },
    };
  }

  /** SO-02. Caller must be the creator; repeating the call returns the current state (idempotent). */
  async complete(ctx: C, objectId: string): Promise<FileDto> {
    const d = this.d;
    const row = await d.tenantTx(ctx, (tx) => getObject(tx, objectId));
    if (!row || row.createdBy !== ctx.actor.id)
      throw new UploadError('NOT_FOUND_OBJECT', 'object not found');
    if (row.status === 'QUARANTINED' || row.status === 'PROMOTED') return toFileDto(row);
    if (row.status !== 'PENDING_UPLOAD')
      throw new UploadError('CONFLICT_STATE', `object is ${row.status}`);
    if (row.quarantineKey === null) throw new UploadError('CONFLICT_STATE', 'no quarantine key');

    const route = await d.router.forTenant(ctx.tenantId);
    let storedSize: number;
    try {
      storedSize = (await route.primary.headObject(row.quarantineKey)).size;
    } catch (e) {
      if (isProviderNotFound(e))
        throw new UploadError('STORAGE_UPLOAD_INCOMPLETE', 'upload not received');
      throw e;
    }
    // PUBLIC: the presign pinned the length, so the stored size must equal the declared size. A/B: the
    // stored bytes are ESDK ciphertext (larger than the plaintext); the plaintext length and SHA-256 are
    // verified exactly at scan time (SO-03). [DERIVED, CONF-IMPL-R0-26]
    const sizeOk = row.class === 'PUBLIC' ? storedSize === row.size : storedSize >= row.size;
    if (!sizeOk)
      throw new UploadError('STORAGE_UPLOAD_INCOMPLETE', 'stored size differs from declared');

    return d.tenantTx(ctx, async (tx) => {
      const updated = await tx.$queryRaw<{ one: number }[]>`
        UPDATE app.storage_objects
           SET status = 'QUARANTINED', uploaded_at = now(), version = version + 1
         WHERE tenant_id = app.current_tenant() AND id = ${objectId}::uuid AND status = 'PENDING_UPLOAD'
        RETURNING 1 AS one`;
      const fresh = await getObject(tx, objectId);
      if (!fresh) throw new UploadError('NOT_FOUND_OBJECT', 'object not found');
      if (updated.length === 0) return toFileDto(fresh); // replay: the status predicate matched nothing
      const ownerPersonId = await personIdOf(tx, fresh.createdBy);
      await d.outbox.append(
        tx,
        { tenantId: ctx.tenantId, correlationId: ctx.correlationId },
        {
          aggregateType: 'storage_object',
          aggregateId: objectId,
          eventType: 'storage.document.uploaded',
          eventVersion: 1,
          payload: {
            tenantId: ctx.tenantId,
            objectId,
            sha256: fresh.sha256Hex,
            size: fresh.size,
            contentType: fresh.contentType,
            docVersion: 1,
            classification: eventClassification(fresh.class),
            piiFlags: [],
            aclRoles: [],
            ownerPersonId,
            source: 'api',
            uploadedAt: (fresh.uploadedAt ?? new Date()).toISOString(),
          },
        },
      );
      await d.audit.record(tx, ctx, {
        action: 'storage.object.completed',
        resourceType: 'storage_object',
        resourceId: objectId,
        sourceChannel: 'API',
      });
      return toFileDto(fresh);
    });
  }
}
