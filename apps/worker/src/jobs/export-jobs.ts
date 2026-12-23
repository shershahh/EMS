// JOB-008 `audit.export.tenant` (daily 02:00 IST [ASSUMPTION], queue `exports`) — R0 LLD §9.2, §5.4.5.
// The scheduler enqueues one signed job per active tenant once the IST wall clock has passed 02:00; the job
// id carries the IST date, so a day produces at most one job per tenant (the exporter itself is idempotent:
// `audit_exports UNIQUE(tenant, from_seq)` + write-once WORM keys). The handler verifies the signed envelope,
// resolves the tenant's WORM provider and exports every pending chunk.
import {
  exportTenantAudit,
  type AuditTenantTx,
  type ExportCipher,
  type WormObjectStore,
} from '@ems/audit';
import type { EnqueueService } from '@ems/kernel';
import { StorageError, type IStorageProvider } from '@ems/storage';

import { verifiedTenant } from './envelope-guard.js';
import type { JobCommon, JobLike, TenantLister } from './ports.js';

export const AUDIT_EXPORT_JOB = 'audit.export.tenant';
export const EXPORT_QUEUE = 'exports';
export const EXPORT_SCHEDULER_ACTOR = 'system:audit-export-scheduler';
const IST_OFFSET_MS = 330 * 60_000;
/** [ASSUMPTION] §9.2: daily 02:00 IST. */
export const EXPORT_HOUR_IST = 2;

/** What the export job needs from the deployment: production binds KEK-B + the tenant WORM provider. */
export interface AuditExportWiring {
  readonly cipher: ExportCipher;
  readonly storeFor: (tenantId: string) => Promise<WormObjectStore>;
  /** COMPLIANCE in production, GOVERNANCE elsewhere (§R-05, OPEN-R0-06). */
  readonly wormMode: 'COMPLIANCE' | 'GOVERNANCE';
}

export function istDateAndHour(nowMs: number): { date: string; hour: number } {
  const d = new Date(nowMs + IST_OFFSET_MS);
  return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours() };
}

export async function exportSchedulerTick(d: {
  readonly tenants: TenantLister;
  readonly enqueue: EnqueueService;
  readonly now?: () => number;
}): Promise<string[]> {
  const now = (d.now ?? Date.now)();
  const { date, hour } = istDateAndHour(now);
  if (hour < EXPORT_HOUR_IST) return [];
  const tenants = await d.tenants.listActiveTenantIds();
  for (const tenantId of tenants)
    await d.enqueue.enqueue({
      queue: EXPORT_QUEUE,
      jobName: AUDIT_EXPORT_JOB,
      tenantId,
      jobId: `export__${tenantId}__${date}`,
      payload: { tenantId },
      actorId: EXPORT_SCHEDULER_ACTOR,
    });
  return tenants;
}

export function auditExportHandler(
  d: JobCommon & { readonly tenantTx: AuditTenantTx; readonly wiring: AuditExportWiring },
): (job: JobLike) => Promise<void> {
  return async (job) => {
    const tenantId = verifiedTenant(d.keyring, AUDIT_EXPORT_JOB, job, d.now);
    const store = await d.wiring.storeFor(tenantId);
    await exportTenantAudit(
      { tenantTx: d.tenantTx, cipher: d.wiring.cipher, store, wormMode: d.wiring.wormMode },
      tenantId,
    );
  };
}

async function toBuffer(s: AsyncIterable<unknown>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of s) chunks.push(Buffer.from(c as Uint8Array));
  return Buffer.concat(chunks);
}

/** Adapts the tenant's WORM `IStorageProvider` (S10) to the audit module's write-once store port. */
export function wormStoreFromProvider(provider: IStorageProvider): WormObjectStore {
  return {
    providerId: provider.id,
    async put(key, body, opts) {
      try {
        await provider.putObject(key, body, {
          sha256: opts.sha256,
          contentType: opts.contentType,
          contentLength: body.length,
          metadata: {},
          retention: opts.retention,
        });
        return 'CREATED';
      } catch (e) {
        if (e instanceof StorageError && e.reason === 'ALREADY_EXISTS') return 'EXISTS';
        throw e;
      }
    },
    async get(key) {
      return toBuffer(await provider.getObject(key));
    },
  };
}
