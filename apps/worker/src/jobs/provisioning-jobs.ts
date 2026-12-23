// JOB-016 `control.provisioning.step` — R0 LLD §9.2, §5.2.2. The signed, tenant-bound job runs the saga for
// the tenant named in the envelope (PV-01..06, compare-and-set steps). A step error is rethrown so BullMQ
// retries with the standard backoff (8 attempts); after the cap the saga itself moves to
// FAILED_NEEDS_OPERATOR and the handler returns normally (no further retries, an operator decides).
import type { ProvisioningService } from '@ems/control-plane';
import type { EnqueueService } from '@ems/kernel';

import { verifiedTenant } from './envelope-guard.js';
import type { JobCommon, JobLike } from './ports.js';

export const PROVISIONING_STEP_JOB = 'control.provisioning.step';
export const PROVISIONING_ACTOR = 'system:provisioning';

export function provisioningHandler(
  d: JobCommon & { readonly service: ProvisioningService },
): (job: JobLike) => Promise<void> {
  return async (job) => {
    const tenantId = verifiedTenant(d.keyring, PROVISIONING_STEP_JOB, job, d.now);
    await d.service.advance(tenantId);
  };
}

/** API-056 follow-up: schedules the saga for a registered tenant (one job per tenant and attempt window). */
export function enqueueProvisioning(
  enqueue: EnqueueService,
  tenantId: string,
  now: () => number = Date.now,
): Promise<void> {
  return enqueue.enqueue({
    queue: 'platform',
    jobName: PROVISIONING_STEP_JOB,
    tenantId,
    jobId: `provision__${tenantId}__${String(Math.floor(now() / 1000))}`,
    payload: { tenantId },
    actorId: PROVISIONING_ACTOR,
  });
}
