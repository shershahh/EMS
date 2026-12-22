// JOB-014 `notification.cleanup` (retention) — R0 LLD §9.2: queue `notifications`, daily scheduler, timeout
// 30 s, concurrency 2/1, priority low, DLQ `notifications.dlq`, predicate delete (safe to repeat).
import type { EnqueueService } from '@ems/kernel';

import { verifiedTenant } from '../envelope-guard.js';
import type { JobCommon, JobLike, TenantLister } from '../ports.js';
import { NOTIFICATION_QUEUE } from './dispatch-job.js';

export const NOTIFICATION_CLEANUP_JOB = 'notification.cleanup';

/** Structural view of `NotificationCleanup` (@ems/notification). */
export interface TenantNotificationCleanup {
  cleanupTenant(tenantId: string): Promise<number>;
}

/** Daily scheduler: one cleanup job per active tenant, bucketed by UTC day. */
export async function notificationCleanupSchedulerTick(d: {
  readonly tenants: TenantLister;
  readonly enqueue: EnqueueService;
  readonly now?: () => number;
}): Promise<string[]> {
  const day = new Date((d.now ?? Date.now)()).toISOString().slice(0, 10);
  const tenants = await d.tenants.listActiveTenantIds();
  for (const tenantId of tenants)
    await d.enqueue.enqueue({
      queue: NOTIFICATION_QUEUE,
      jobName: NOTIFICATION_CLEANUP_JOB,
      tenantId,
      jobId: `notification-cleanup__${tenantId}__${day}`,
      payload: { tenantId },
      actorId: 'system:notification-cleanup-scheduler',
    });
  return tenants;
}

export function notificationCleanupHandler(
  d: JobCommon & {
    readonly cleanup: TenantNotificationCleanup;
    readonly onResult?: (tenantId: string, deleted: number) => void;
  },
): (job: JobLike) => Promise<void> {
  return async (job) => {
    const tenantId = verifiedTenant(d.keyring, NOTIFICATION_CLEANUP_JOB, job, d.now);
    d.onResult?.(tenantId, await d.cleanup.cleanupTenant(tenantId));
  };
}
