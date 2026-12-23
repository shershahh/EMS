// Object lifecycle after upload: SO-05 expiry sweep (JOB-015 `storage.expire_sweep`) and SO-06 soft delete
// with the provider delete as an async job (API-052 + JOB-025 `storage.object.delete_provider`), R0 LLD
// §5.2.4 and §11.3 "Deletion". Retention-driven deletion of expired classes is R2b (PA-24), not here.
import {
  EXPIRE_GRACE_SEC,
  UPLOAD_TTL_SEC,
  UploadError,
  isProviderNotFound,
} from '../domain/upload-rules.js';
import type {
  StorageAudit,
  StorageContext,
  StorageJobEnqueuer,
  StorageTenantTx,
} from '../ports/upload.js';
import { getObject } from './object-store.js';
import type { StorageRouterService } from './storage-router.js';

export const DELETE_PROVIDER_JOB = 'storage.object.delete_provider';
/** JOB-025 queue (`documents`, doc-worker). */
export const DELETE_PROVIDER_QUEUE = 'documents';
export const EXPIRE_SWEEP_BATCH = 100;

export interface LifecycleServiceDeps<C extends StorageContext> {
  readonly tenantTx: StorageTenantTx<C>;
  readonly router: Pick<StorageRouterService, 'forTenant'>;
  readonly audit: StorageAudit<C>;
  readonly enqueue: StorageJobEnqueuer;
}

export interface ExpireSweepResult {
  readonly expired: number;
  /** Partial objects whose provider delete failed; they age out with the quarantine bucket lifecycle. */
  readonly deleteFailures: number;
}

export interface DeleteOptions {
  /** The caller holds `storage.object.delete` (resolved by the HTTP layer). Otherwise only the creator. */
  readonly canDeleteAny: boolean;
}

export class LifecycleService<C extends StorageContext> {
  constructor(private readonly d: LifecycleServiceDeps<C>) {}

  /** SO-05, one batch: `PENDING_UPLOAD` past `created_at + ttl + 1 h` -> `EXPIRED`, partial object deleted. */
  async expireBatch(ctx: C, limit = EXPIRE_SWEEP_BATCH): Promise<ExpireSweepResult> {
    const d = this.d;
    const windowSec = UPLOAD_TTL_SEC + EXPIRE_GRACE_SEC;
    const expired = await d.tenantTx(
      ctx,
      async (tx) =>
        tx.$queryRaw<{ id: string; quarantine_key: string | null }[]>`
        WITH picked AS MATERIALIZED (
          SELECT s.id FROM app.storage_objects s
           WHERE s.tenant_id = app.current_tenant() AND s.status = 'PENDING_UPLOAD'
             AND s.created_at < now() - make_interval(secs => ${windowSec}::float8)
           ORDER BY s.created_at LIMIT ${limit}::int FOR UPDATE SKIP LOCKED)
        UPDATE app.storage_objects o
           SET status = 'EXPIRED', version = o.version + 1
          FROM picked
         WHERE o.tenant_id = app.current_tenant() AND o.status = 'PENDING_UPLOAD' AND o.id = picked.id
        RETURNING o.id::text AS id, o.quarantine_key`,
    );
    let deleteFailures = 0;
    if (expired.length > 0) {
      const route = await d.router.forTenant(ctx.tenantId);
      for (const r of expired) {
        if (r.quarantine_key === null) continue;
        try {
          await route.primary.deleteObject(r.quarantine_key);
        } catch (e) {
          if (!isProviderNotFound(e)) deleteFailures++;
        }
      }
    }
    return { expired: expired.length, deleteFailures };
  }

  /** SO-06. Soft delete, then JOB-025 deletes the provider object. Repeating the call is a no-op re-enqueue. */
  async requestDelete(ctx: C, objectId: string, opts: DeleteOptions): Promise<void> {
    const d = this.d;
    await d.tenantTx(ctx, async (tx) => {
      const row = await getObject(tx, objectId, { forUpdate: true });
      if (!row) throw new UploadError('NOT_FOUND_OBJECT', 'object not found');
      if (row.createdBy !== ctx.actor.id && !opts.canDeleteAny)
        throw new UploadError('AUTHZ_FORBIDDEN', 'not the owner');
      if (row.status === 'DELETED') return;
      if (row.status !== 'PROMOTED')
        throw new UploadError('CONFLICT_STATE', `object is ${row.status}`);
      if (row.legalHold) throw new UploadError('CONFLICT_STATE', 'object is on legal hold');
      await tx.$executeRaw`
        UPDATE app.storage_objects
           SET status = 'DELETED', deleted_at = now(), version = version + 1
         WHERE tenant_id = app.current_tenant() AND id = ${objectId}::uuid
           AND status = 'PROMOTED' AND legal_hold = false`;
      await d.audit.record(tx, ctx, {
        action: 'storage.object.deleted',
        resourceType: 'storage_object',
        resourceId: objectId,
        sourceChannel: 'API',
      });
    });
    // After commit; the job id de-duplicates, so a retry of a failed enqueue is safe.
    await d.enqueue.enqueue({
      queue: DELETE_PROVIDER_QUEUE,
      jobName: DELETE_PROVIDER_JOB,
      tenantId: ctx.tenantId,
      jobId: `storage-delete__${objectId}`,
      payload: { tenantId: ctx.tenantId, objectId },
      actorId: ctx.actor.id,
      attempts: 4,
    });
  }

  /** JOB-025 body: deletes the provider object of a `DELETED` row. Provider delete is idempotent. */
  async deleteProviderObject(ctx: C, objectId: string): Promise<'DELETED' | 'NOOP'> {
    const d = this.d;
    const row = await d.tenantTx(ctx, (tx) => getObject(tx, objectId));
    if (!row || row.status !== 'DELETED' || row.key === null || row.legalHold) return 'NOOP';
    const route = await d.router.forTenant(ctx.tenantId);
    try {
      await route.primary.deleteObject(row.key);
    } catch (e) {
      if (!isProviderNotFound(e)) throw e;
    }
    return 'DELETED';
  }
}
