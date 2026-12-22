// Storage jobs (R0 LLD §9.2): JOB-010 `storage.scan` (consumer of EVT-019), JOB-015 `storage.expire_sweep`,
// JOB-021 `storage.provider.probe`, JOB-025 `storage.object.delete_provider`. The handlers only verify the
// signed envelope and build the SYSTEM tenant context; the pipeline logic is in `@ems/storage`.
//
// Queues (§9.2): JOB-010 and JOB-025 run on `documents` (the doc-worker deployable, with the ClamAV
// scanner); JOB-015 and JOB-021 on `platform`. Per-tenant / per-pod concurrency (4 / 2 for the scan) is a
// property of the consumer that registers these handlers, not of the handler.
import { PermanentJobError } from '@ems/eventing';
import type { ScanService, LifecycleService, ProbeProvidersDeps } from '@ems/storage';
import { probeProviders } from '@ems/storage';
import {
  tenantContext,
  uuidv7,
  verifyEnvelope,
  type EnqueueService,
  type TenantContext,
} from '@ems/kernel';

import { verifiedTenant } from '../envelope-guard.js';
import type { JobCommon, JobLike, TenantLister } from '../ports.js';

export const STORAGE_SCAN_JOB = 'storage.scan';
export const STORAGE_EXPIRE_SWEEP_JOB = 'storage.expire_sweep';
export const STORAGE_DELETE_PROVIDER_JOB = 'storage.object.delete_provider';
export const STORAGE_DOCUMENTS_QUEUE = 'documents';
export const STORAGE_PLATFORM_QUEUE = 'platform';
/** JOB-015 upper bound of batches per run (each batch is up to 100 objects). */
const MAX_EXPIRE_BATCHES = 20;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const systemContext = (tenantId: string, actor: string, correlationId: string): TenantContext =>
  tenantContext({
    tenantId,
    actor: { type: 'SYSTEM', id: actor },
    source: 'ENVELOPE',
    correlationId,
    requestId: uuidv7(),
  });

// --- JOB-010 -------------------------------------------------------------------------------------------

interface UploadedEventJob {
  readonly data: {
    readonly event?: {
      readonly tenantId: string;
      readonly eventType: string;
      readonly correlationId: string;
      readonly payload: { readonly objectId?: unknown };
    };
    readonly envelope?: unknown;
  };
}

/**
 * JOB-010. The relay mints one envelope per consumer job (`jobName = 'storage.scan'`, payload = the
 * relayed event); it is verified before the event is read. Idempotency is the object status predicate
 * (not the inbox: the scan does provider and ClamAV I/O, which must not run inside the inbox TenantTx),
 * so a redelivery of a PROMOTED / REJECTED object is a no-op. Scanner or provider errors propagate and
 * the job retries with the object left QUARANTINED.
 */
export function scanHandler(
  d: JobCommon & { readonly scan: Pick<ScanService<TenantContext>, 'scan'> },
): (job: JobLike) => Promise<void> {
  return async (job) => {
    const data = (job as UploadedEventJob).data;
    const event = data.event;
    if (!event) throw new PermanentJobError('storage.scan job without an event');
    const env = verifyEnvelope(d.keyring, {
      envelope: data.envelope,
      payload: event,
      tenantId: event.tenantId,
      jobName: STORAGE_SCAN_JOB,
      nowSeconds: Math.floor((d.now ?? Date.now)() / 1000),
    });
    const objectId = event.payload.objectId;
    if (
      event.eventType !== 'storage.document.uploaded' ||
      typeof objectId !== 'string' ||
      !UUID.test(objectId)
    )
      throw new PermanentJobError('storage.scan expects a storage.document.uploaded event');
    await d.scan.scan(
      systemContext(env.tenantId, 'system:storage-scan', event.correlationId),
      objectId,
    );
  };
}

// --- JOB-015 -------------------------------------------------------------------------------------------

/** Hourly scheduler: one sweep job per active tenant, bucketed by UTC hour. */
export async function expireSweepSchedulerTick(d: {
  readonly tenants: TenantLister;
  readonly enqueue: EnqueueService;
  readonly now?: () => number;
}): Promise<string[]> {
  const hour = new Date((d.now ?? Date.now)()).toISOString().slice(0, 13);
  const tenants = await d.tenants.listActiveTenantIds();
  for (const tenantId of tenants)
    await d.enqueue.enqueue({
      queue: STORAGE_PLATFORM_QUEUE,
      jobName: STORAGE_EXPIRE_SWEEP_JOB,
      tenantId,
      jobId: `storage-expire__${tenantId}__${hour}`,
      payload: { tenantId },
      actorId: 'system:storage-scheduler',
    });
  return tenants;
}

export function expireSweepHandler(
  d: JobCommon & {
    readonly lifecycle: Pick<LifecycleService<TenantContext>, 'expireBatch'>;
    readonly onResult?: (tenantId: string, r: { expired: number; deleteFailures: number }) => void;
  },
): (job: JobLike) => Promise<void> {
  return async (job) => {
    const tenantId = verifiedTenant(d.keyring, STORAGE_EXPIRE_SWEEP_JOB, job, d.now);
    const ctx = () => systemContext(tenantId, 'system:storage-expire-sweep', `expire-${uuidv7()}`);
    let expired = 0;
    let deleteFailures = 0;
    for (let i = 0; i < MAX_EXPIRE_BATCHES; i++) {
      const r = await d.lifecycle.expireBatch(ctx());
      expired += r.expired;
      deleteFailures += r.deleteFailures;
      if (r.expired < 100) break;
    }
    d.onResult?.(tenantId, { expired, deleteFailures });
  };
}

// --- JOB-025 -------------------------------------------------------------------------------------------

export function deleteProviderHandler(
  d: JobCommon & {
    readonly lifecycle: Pick<LifecycleService<TenantContext>, 'deleteProviderObject'>;
  },
): (job: JobLike) => Promise<void> {
  return async (job) => {
    const tenantId = verifiedTenant(d.keyring, STORAGE_DELETE_PROVIDER_JOB, job, d.now);
    const payload = (job.data as { payload?: { objectId?: unknown } }).payload;
    const objectId = payload?.objectId;
    if (typeof objectId !== 'string' || !UUID.test(objectId))
      throw new PermanentJobError('storage.object.delete_provider needs an objectId');
    await d.lifecycle.deleteProviderObject(
      systemContext(tenantId, 'system:storage-delete', `delete-${uuidv7()}`),
      objectId,
    );
  };
}

// --- JOB-021 -------------------------------------------------------------------------------------------

/**
 * Daily platform tick. JOB-021 is not tenant-scoped (the §9.1 envelope binds a tenant), so like the other
 * platform singletons it runs as an overlap-guarded in-process loop (`startLoop`, CONF-IMPL-R0-13); API-065
 * calls `probeProviders(deps, providerId)` directly.
 */
export const providerProbeTick = (d: ProbeProvidersDeps) => probeProviders(d);
