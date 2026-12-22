// Scan and promote / reject: SO-03 and SO-04 (R0 LLD §5.2.4), the body of JOB-010 `storage.scan`
// (consumer of EVT-019, §11.3 Verify). Fail-closed: any error before a verdict (scanner unavailable,
// provider error, decrypt failure) is thrown so the job retries; the object stays QUARANTINED and is never
// auto-promoted (§11.3 "Retries"). Idempotency is the status predicate (§8.3): a replay matches 0 rows.
import { createHash } from 'node:crypto';

import { finalObjectKey } from '../domain/keys.js';
import { UploadError, isProviderNotFound, type RejectReason } from '../domain/upload-rules.js';
import type { IMalwareScanner, IStorageProvider } from '../ports/index.js';
import type {
  ContentSniffer,
  ObjectCipher,
  StorageAlertSink,
  StorageAudit,
  StorageContext,
  StorageEventOutbox,
  StorageTenantTx,
} from '../ports/upload.js';
import { getObject, readCapped, type ObjectRow } from './object-store.js';
import type { StorageRouterService } from './storage-router.js';

export type ScanOutcome = 'PROMOTED' | 'REJECTED' | 'NOOP';

/** Head bytes handed to the magic-byte check. */
const SNIFF_BYTES = 4096;
/** ESDK message overhead allowance when reading Class A/B ciphertext (header + signature + footer). */
const CIPHERTEXT_OVERHEAD = 1 << 20;

export interface ScanServiceDeps<C extends StorageContext> {
  readonly tenantTx: StorageTenantTx<C>;
  readonly router: Pick<StorageRouterService, 'forTenant'>;
  readonly scanner: IMalwareScanner;
  readonly cipher: ObjectCipher<C>;
  readonly sniffer: ContentSniffer;
  readonly outbox: StorageEventOutbox;
  readonly audit: StorageAudit<C>;
  readonly alerts: StorageAlertSink;
}

export class ScanService<C extends StorageContext> {
  constructor(private readonly d: ScanServiceDeps<C>) {}

  async scan(ctx: C, objectId: string): Promise<ScanOutcome> {
    const d = this.d;
    const row = await d.tenantTx(ctx, (tx) => getObject(tx, objectId));
    if (!row) throw new UploadError('NOT_FOUND_OBJECT', 'object not found');
    const route = await d.router.forTenant(ctx.tenantId);
    const provider = route.primary;

    if (row.status === 'REJECTED') {
      await this.dropQuarantine(ctx, provider, row);
      return 'NOOP';
    }
    if (row.status !== 'QUARANTINED' || row.quarantineKey === null) return 'NOOP';

    const finalKey = finalObjectKey(row.class, ctx.tenantId, row.id, row.createdAt);

    // Retry recovery: a previous attempt copied and deleted the quarantine object but its DB update
    // did not commit. The checks passed then (they precede the copy), so only the update is left.
    let body: Buffer | null;
    try {
      body = await readCapped(
        await provider.getObject(row.quarantineKey),
        row.class === 'PUBLIC' ? row.size : row.size + CIPHERTEXT_OVERHEAD,
      );
    } catch (e) {
      if (!isProviderNotFound(e)) throw e;
      try {
        await provider.headObject(finalKey);
      } catch (e2) {
        if (isProviderNotFound(e2))
          throw new UploadError('STORAGE_UPLOAD_INCOMPLETE', 'quarantine object is missing');
        throw e2;
      }
      return this.commitPromotion(ctx, row, finalKey);
    }

    let plaintext: Buffer | null = body;
    if (body !== null && row.class !== 'PUBLIC')
      plaintext = await d.cipher.decrypt(ctx, row.class, body);

    // 1. malware (a thrown MalwareScannerError propagates: retry, stays QUARANTINED)
    if (plaintext !== null) {
      const verdict = await d.scanner.scan(plaintext);
      if (verdict.status === 'INFECTED')
        return this.reject(ctx, provider, row, 'INFECTED', verdict.signature);
    }
    // 2. SHA-256 and length of the plaintext = declared
    const digest = plaintext === null ? null : createHash('sha256').update(plaintext).digest('hex');
    if (plaintext === null || plaintext.length !== row.size || digest !== row.sha256Hex)
      return this.reject(ctx, provider, row, 'SHA_MISMATCH');
    // 3. magic-byte type within the purpose allowlist (declared type was validated at initiate)
    if (!d.sniffer.matches(row.contentType, plaintext.subarray(0, SNIFF_BYTES)))
      return this.reject(ctx, provider, row, 'TYPE_MISMATCH');

    // SO-03: copy quarantine -> final, delete quarantine (outside the tx, before the DB update).
    await provider.copyObject(row.quarantineKey, finalKey);
    await provider.deleteObject(row.quarantineKey);
    return this.commitPromotion(ctx, row, finalKey);
  }

  private async commitPromotion(ctx: C, row: ObjectRow, finalKey: string): Promise<ScanOutcome> {
    const d = this.d;
    return d.tenantTx(ctx, async (tx) => {
      const updated = await tx.$queryRaw<{ one: number }[]>`
        UPDATE app.storage_objects
           SET scan_status = 'VERIFIED', status = 'PROMOTED', key = ${finalKey},
               promoted_at = now(), version = version + 1
         WHERE tenant_id = app.current_tenant() AND id = ${row.id}::uuid AND status = 'QUARANTINED'
        RETURNING 1 AS one`;
      if (updated.length === 0) return 'NOOP' as const;
      await d.outbox.append(
        tx,
        { tenantId: ctx.tenantId, correlationId: ctx.correlationId },
        {
          aggregateType: 'storage_object',
          aggregateId: row.id,
          eventType: 'storage.document.verified',
          eventVersion: 1,
          payload: {
            objectId: row.id,
            purpose: row.purpose,
            // EVT-020 requires an owner; an object not yet linked refers to itself
            // (CONF-IMPL-R0-26).
            ownerRefType: row.ownerRefType ?? 'storage_object',
            ownerRefId: row.ownerRefId ?? row.id,
          },
        },
      );
      await d.audit.record(tx, ctx, {
        action: 'storage.object.verified',
        resourceType: 'storage_object',
        resourceId: row.id,
        sourceChannel: 'WORKER',
      });
      return 'PROMOTED' as const;
    });
  }

  /** SO-04: DB first (REJECTED + EVT-022), then delete the quarantine object (§11.3 Quarantine). */
  private async reject(
    ctx: C,
    provider: IStorageProvider,
    row: ObjectRow,
    reason: RejectReason,
    signature?: string,
  ): Promise<ScanOutcome> {
    const d = this.d;
    const scanStatus = reason === 'INFECTED' ? 'INFECTED' : 'REJECTED';
    const done = await d.tenantTx(ctx, async (tx) => {
      const updated = await tx.$queryRaw<{ one: number }[]>`
        UPDATE app.storage_objects
           SET status = 'REJECTED', scan_status = ${scanStatus}, reject_reason = ${reason},
               version = version + 1
         WHERE tenant_id = app.current_tenant() AND id = ${row.id}::uuid AND status = 'QUARANTINED'
        RETURNING 1 AS one`;
      if (updated.length === 0) return false;
      await d.outbox.append(
        tx,
        { tenantId: ctx.tenantId, correlationId: ctx.correlationId },
        {
          aggregateType: 'storage_object',
          aggregateId: row.id,
          eventType: 'storage.document.rejected',
          eventVersion: 1,
          payload: { objectId: row.id, purpose: row.purpose, reason },
        },
      );
      await d.audit.record(tx, ctx, {
        action: 'storage.object.rejected',
        resourceType: 'storage_object',
        resourceId: row.id,
        reason,
        sourceChannel: 'WORKER',
      });
      return true;
    });
    if (!done) return 'NOOP';
    if (reason === 'INFECTED')
      await d.alerts.infected({
        tenantId: ctx.tenantId,
        objectId: row.id,
        purpose: row.purpose,
        signature: signature ?? 'unknown',
      });
    await this.dropQuarantine(ctx, provider, row);
    return 'REJECTED';
  }

  /** Idempotent: deletes the quarantine object of a REJECTED row and clears `quarantine_key`. */
  private async dropQuarantine(ctx: C, provider: IStorageProvider, row: ObjectRow): Promise<void> {
    const key =
      row.quarantineKey ??
      (await this.d.tenantTx(
        ctx,
        async (tx) => (await getObject(tx, row.id))?.quarantineKey ?? null,
      ));
    if (key === null) return;
    await provider.deleteObject(key);
    await this.d.tenantTx(ctx, async (tx) => {
      await tx.$executeRaw`
        UPDATE app.storage_objects SET quarantine_key = NULL
         WHERE tenant_id = app.current_tenant() AND id = ${row.id}::uuid AND status = 'REJECTED'`;
    });
  }
}
