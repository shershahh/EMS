// JOB-006 `audit.chain.scheduler` and JOB-007 `audit.chain.tenant` — R0 LLD §9.2, §5.4.5.
// [DERIVED, CONF-IMPL-R0-13] The audit write path has no dirty-tenant signal yet (AuditFacade stages rows
// in `app.audit_pending` only), and tenant tables are not readable across tenants (RLS), so the scheduler
// sweeps every active tenant each tick; the per-tenant chainer is a cheap no-op when nothing is pending.
// A `q:audit:dirty` signal (as the eventing one) is the optimisation when tenant counts make the sweep
// expensive. Job id carries the tick bucket for the same reason as the relay jobs.
import { drainTenantChain, type AuditTenantTx } from '@ems/audit';
import type { EnqueueService } from '@ems/kernel';

import { verifiedTenant } from './envelope-guard.js';
import type { JobCommon, JobLike, TenantLister } from './ports.js';

export const AUDIT_CHAIN_JOB = 'audit.chain.tenant';
export const AUDIT_SCHEDULER_ACTOR = 'system:audit-chain-scheduler';

export async function auditSchedulerTick(d: {
  readonly tenants: TenantLister;
  readonly enqueue: EnqueueService;
  readonly now?: () => number;
}): Promise<string[]> {
  const now = (d.now ?? Date.now)();
  const tenants = await d.tenants.listActiveTenantIds();
  for (const tenantId of tenants)
    await d.enqueue.enqueue({
      queue: 'platform',
      jobName: AUDIT_CHAIN_JOB,
      tenantId,
      jobId: `chain__${tenantId}__${String(Math.floor(now / 1000))}`,
      payload: { tenantId },
      actorId: AUDIT_SCHEDULER_ACTOR,
    });
  return tenants;
}

export function auditChainHandler(
  d: JobCommon & { readonly tenantTx: AuditTenantTx },
): (job: JobLike) => Promise<void> {
  return async (job) => {
    const tenantId = verifiedTenant(d.keyring, AUDIT_CHAIN_JOB, job, d.now);
    await drainTenantChain({ tenantTx: d.tenantTx }, tenantId);
  };
}
