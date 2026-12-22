// JOB-013 `notification.dispatch` — R0 LLD §9.2 (queue `notifications`, timeout 30 s, concurrency 50/10,
// priority normal / critical high, DLQ `notifications.dlq`). The handler verifies the signed envelope, then
// runs the tenant dispatcher (claim → send → persist). Per-message failures are recorded on the row
// (API-044); only systemic errors (database, status source, Redis, crypto) throw, so BullMQ retries and
// finally dead-letters the job (LLD §11.2 "Failure").
//
// Triggers: (1) `requestNotificationDispatch` after a producer's TenantTx commits (the LLD's
// "NotificationFacade post-commit"), (2) `dispatchSchedulerTick`, a periodic per-tenant sweep that picks up
// RETRY_WAIT rows, throttled rows and rows whose post-commit trigger was lost. Both use a per-minute
// jobId bucket so duplicates collapse.
// [DERIVED, CONF-IMPL-R0-S11-07] the sweep cadence is the caller's (the LLD names no scheduler period for
// JOB-013); the job ids are `dispatch__{tenantId}__{minute}`.
import type { EnqueueService } from '@ems/kernel';

import { verifiedTenant } from '../envelope-guard.js';
import type { JobCommon, JobLike, TenantLister } from '../ports.js';

export const DISPATCH_JOB = 'notification.dispatch';
export const NOTIFICATION_QUEUE = 'notifications';

/** Structural view of `NotificationDispatcher` (@ems/notification); keeps this file import-free of it. */
export interface TenantDispatcher {
  dispatchTenant(tenantId: string): Promise<unknown>;
}

const minuteBucket = (now: number) =>
  new Date(now).toISOString().slice(0, 16).replace(/[:T-]/g, '');

export async function requestNotificationDispatch(d: {
  readonly enqueue: EnqueueService;
  readonly tenantId: string;
  readonly critical?: boolean;
  readonly now?: () => number;
}): Promise<void> {
  const bucket = minuteBucket((d.now ?? Date.now)());
  await d.enqueue.enqueue({
    queue: NOTIFICATION_QUEUE,
    jobName: DISPATCH_JOB,
    tenantId: d.tenantId,
    jobId: `dispatch__${d.tenantId}__${bucket}`,
    payload: { tenantId: d.tenantId },
    actorId: 'system:notification-trigger',
  });
}

export async function dispatchSchedulerTick(d: {
  readonly tenants: TenantLister;
  readonly enqueue: EnqueueService;
  readonly now?: () => number;
}): Promise<string[]> {
  const tenants = await d.tenants.listActiveTenantIds();
  for (const tenantId of tenants)
    await requestNotificationDispatch({
      enqueue: d.enqueue,
      tenantId,
      ...(d.now ? { now: d.now } : {}),
    });
  return tenants;
}

export function dispatchHandler(
  d: JobCommon & {
    readonly dispatcher: TenantDispatcher;
    readonly onResult?: (tenantId: string, summary: unknown) => void;
  },
): (job: JobLike) => Promise<void> {
  return async (job) => {
    const tenantId = verifiedTenant(d.keyring, DISPATCH_JOB, job, d.now);
    d.onResult?.(tenantId, await d.dispatcher.dispatchTenant(tenantId));
  };
}
