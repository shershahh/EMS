// Read side: metadata (API-050) and download (API-051) behind the authorization hook
// (`StorageFacade.authorize`, R0 LLD §5.4.10 / §7.1). Objects in PENDING_UPLOAD, QUARANTINED and REJECTED are
// never downloadable ([BP] §3.4.5, TEST-049). Provider keys never leave this service ([BP] §3.4.3).
import { Readable } from 'node:stream';

import { DOWNLOAD_TTL_SEC, UploadError } from '../domain/upload-rules.js';
import type { ByteRange } from '../ports/index.js';
import type {
  ObjectAccessAuthorizer,
  ObjectCipher,
  StorageAudit,
  StorageContext,
  StorageTenantTx,
} from '../ports/upload.js';
import { getObject, loadPurpose, readCapped, type ObjectRow } from './object-store.js';
import type { StorageRouterService } from './storage-router.js';
import { toFileDto, type FileDto } from './upload-service.js';

/** Response headers every private download carries (§11.3 Caching, SEC-008). */
export const PRIVATE_DOWNLOAD_HEADERS = Object.freeze({
  'Cache-Control': 'private, no-store',
  'Content-Disposition': 'attachment',
});

export type DownloadResult =
  | {
      kind: 'stream';
      body: Readable;
      contentType: string;
      /** Plaintext length of `body`. */
      length: number;
      /** Present for a ranged read (206). */
      range?: { start: number; end: number; total: number };
      headers: Readonly<Record<string, string>>;
    }
  | { kind: 'redirect'; url: string; expiresAt: Date };

export interface AccessServiceDeps<C extends StorageContext> {
  readonly tenantTx: StorageTenantTx<C>;
  readonly router: Pick<StorageRouterService, 'forTenant'>;
  readonly cipher: ObjectCipher<C>;
  readonly authorizer: ObjectAccessAuthorizer<C>;
  readonly audit: StorageAudit<C>;
}

export class AccessService<C extends StorageContext> {
  constructor(private readonly d: AccessServiceDeps<C>) {}

  /** API-050. Unknown ids and ids of other tenants are indistinguishable (404, RLS). */
  async metadata(ctx: C, objectId: string): Promise<FileDto> {
    const row = await this.authorizedRow(ctx, objectId);
    return toFileDto(row);
  }

  /** API-051. */
  async download(ctx: C, objectId: string, range?: ByteRange): Promise<DownloadResult> {
    const d = this.d;
    const row = await this.authorizedRow(ctx, objectId);
    if (row.status === 'PENDING_UPLOAD' || row.status === 'QUARANTINED')
      throw new UploadError('STORAGE_OBJECT_NOT_READY', 'file is not available yet');
    if (row.status === 'REJECTED')
      throw new UploadError('STORAGE_OBJECT_REJECTED', 'file rejected', {
        reason: row.rejectReason ?? 'REJECTED',
      });
    if (row.status !== 'PROMOTED' || row.key === null)
      throw new UploadError('NOT_FOUND_OBJECT', 'object not found');

    const route = await d.router.forTenant(ctx.tenantId);
    if (row.class === 'PUBLIC') {
      const url = await route.primary.presignGet(row.key, {
        ttlSec: DOWNLOAD_TTL_SEC,
        responseDisposition: 'attachment',
      });
      return { kind: 'redirect', url: url.url, expiresAt: url.expiresAt };
    }

    // Class A/B: audited as a sensitive read before any byte is released (fail closed).
    await d.audit.recordSensitiveRead(ctx, {
      action: 'storage.object.download',
      resourceType: 'storage_object',
      resourceId: objectId,
      sourceChannel: 'API',
      fieldsRead: ['content'],
    });
    const stored = await readCapped(await route.primary.getObject(row.key), row.size + (1 << 20));
    if (stored === null) throw new UploadError('NOT_FOUND_OBJECT', 'object not found');
    const plaintext = await d.cipher.decrypt(ctx, row.class, stored);
    const headers = { ...PRIVATE_DOWNLOAD_HEADERS };
    if (range === undefined)
      return {
        kind: 'stream',
        body: Readable.from([plaintext]),
        contentType: row.contentType,
        length: plaintext.length,
        headers,
      };
    const total = plaintext.length;
    if (!(range.start >= 0 && range.start <= range.end && range.start < total))
      throw new UploadError('VALIDATION_FAILED', 'range not satisfiable');
    const end = Math.min(range.end, total - 1);
    const slice = plaintext.subarray(range.start, end + 1);
    return {
      kind: 'stream',
      body: Readable.from([slice]),
      contentType: row.contentType,
      length: slice.length,
      range: { start: range.start, end, total },
      headers,
    };
  }

  private async authorizedRow(ctx: C, objectId: string): Promise<ObjectRow> {
    const d = this.d;
    const found = await d.tenantTx(ctx, async (tx) => {
      const row = await getObject(tx, objectId);
      if (!row) return null;
      const policy = await loadPurpose(tx, row.purpose);
      return { row, requiredPermission: policy?.requiredPermission ?? '' };
    });
    if (!found) throw new UploadError('NOT_FOUND_OBJECT', 'object not found');
    const { row, requiredPermission } = found;
    let allowed: boolean;
    try {
      allowed = await d.authorizer.canRead(ctx, {
        objectId: row.id,
        purpose: row.purpose,
        objectClass: row.class,
        ownerRefType: row.ownerRefType,
        ownerRefId: row.ownerRefId,
        createdBy: row.createdBy,
        requiredPermission,
      });
    } catch {
      allowed = false; // fail closed
    }
    if (!allowed) throw new UploadError('AUTHZ_FORBIDDEN', 'not permitted to read this file');
    return row;
  }
}
