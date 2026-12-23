// JOB-004 `eventing.cleanup` — R0 LLD §9.2: outbox rows published > 7 d (and dead rows > 7 d), inbox rows
// > 30 d, expired idempotency keys; predicate deletes in batches of 1 000 inside tenant transactions.
import type { EventingTenantTx } from '@ems/eventing';
import { tenantContext, uuidv7, type EnqueueService } from '@ems/kernel';

import { verifiedTenant } from './envelope-guard.js';
import type { JobCommon, JobLike, TenantLister } from './ports.js';

export const CLEANUP_JOB = 'eventing.cleanup';
export const CLEANUP_BATCH = 1_000;
const MAX_BATCHES_PER_TABLE = 50;

export interface CleanupResult {
  readonly outbox: number;
  readonly inbox: number;
  readonly idempotency: number;
}

export async function cleanupTenant(
  tenantTx: EventingTenantTx,
  tenantId: string,
): Promise<CleanupResult> {
  const ctx = () =>
    tenantContext({
      tenantId,
      actor: { type: 'SYSTEM', id: 'system:eventing-cleanup' },
      source: 'SCHEDULER',
      correlationId: `cleanup-${uuidv7()}`,
      requestId: uuidv7(),
    });
  const loop = async (
    run: (tx: Parameters<Parameters<EventingTenantTx>[1]>[0]) => PromiseLike<number>,
  ): Promise<number> => {
    let total = 0;
    for (let i = 0; i < MAX_BATCHES_PER_TABLE; i++) {
      const n = await tenantTx(ctx(), async (tx) => await run(tx));
      total += n;
      if (n < CLEANUP_BATCH) break;
    }
    return total;
  };
  const outbox = await loop(
    (tx) =>
      tx.$executeRaw`
      DELETE FROM app.outbox_events WHERE id IN (
        SELECT id FROM app.outbox_events
         WHERE tenant_id = app.current_tenant()
           AND coalesce(published_at, dead_at) < now() - interval '7 days'
         LIMIT ${CLEANUP_BATCH})`,
  );
  const inbox = await loop(
    (tx) =>
      tx.$executeRaw`
      DELETE FROM app.inbox_events WHERE ctid IN (
        SELECT ctid FROM app.inbox_events
         WHERE tenant_id = app.current_tenant() AND processed_at < now() - interval '30 days'
         LIMIT ${CLEANUP_BATCH})`,
  );
  const idempotency = await loop(
    (tx) =>
      tx.$executeRaw`
      DELETE FROM app.idempotency_keys WHERE ctid IN (
        SELECT ctid FROM app.idempotency_keys
         WHERE tenant_id = app.current_tenant() AND expires_at < now()
         LIMIT ${CLEANUP_BATCH})`,
  );
  return { outbox, inbox, idempotency };
}

/** Daily scheduler: one cleanup job per active tenant, bucketed by UTC day. */
export async function cleanupSchedulerTick(d: {
  readonly tenants: TenantLister;
  readonly enqueue: EnqueueService;
  readonly now?: () => number;
}): Promise<string[]> {
  const now = (d.now ?? Date.now)();
  const day = new Date(now).toISOString().slice(0, 10);
  const tenants = await d.tenants.listActiveTenantIds();
  for (const tenantId of tenants)
    await d.enqueue.enqueue({
      queue: 'platform',
      jobName: CLEANUP_JOB,
      tenantId,
      jobId: `cleanup__${tenantId}__${day}`,
      payload: { tenantId },
      actorId: 'system:cleanup-scheduler',
    });
  return tenants;
}

export function cleanupHandler(
  d: JobCommon & {
    readonly tenantTx: EventingTenantTx;
    readonly onResult?: (tenantId: string, r: CleanupResult) => void;
  },
): (job: JobLike) => Promise<void> {
  return async (job) => {
    const tenantId = verifiedTenant(d.keyring, CLEANUP_JOB, job, d.now);
    d.onResult?.(tenantId, await cleanupTenant(d.tenantTx, tenantId));
  };
}
