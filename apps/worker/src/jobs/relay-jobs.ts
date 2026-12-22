// JOB-002 `eventing.relay.scheduler` and JOB-001 `eventing.relay.tenant` — R0 LLD §9.2.
//   scheduler (every 1 s; sweep every 30 s): tenants signalled dirty (ZPOPMIN) + stale tenants → one
//   `eventing.relay.tenant` job each. Job id = `relay__{tenant}__{second}`: BullMQ keeps finished ids for
//   24 h, so a bare `relay__{tenant}` id would silently drop every run after the first [DERIVED,
//   CONF-IMPL-R0-13]; the advisory lock + leases in the relay keep per-tenant execution exclusive.
import {
  dueRelayTenants,
  recordRelayRun,
  relayTenant,
  type RelayDeps,
  type RelayResult,
} from '@ems/eventing';
import type { EnqueueService } from '@ems/kernel';
import type { Redis } from 'ioredis';

import { verifiedTenant } from './envelope-guard.js';
import type { JobCommon, JobLike, TenantLister } from './ports.js';

export const RELAY_SCHEDULER_ACTOR = 'system:relay-scheduler';
export const RELAY_TENANT_JOB = 'eventing.relay.tenant';

export interface RelaySchedulerDeps {
  readonly redis: Pick<Redis, 'zpopmin' | 'hgetall' | 'hset'>;
  readonly tenants: TenantLister;
  readonly enqueue: EnqueueService;
  readonly now?: () => number;
}

/** One scheduler tick; returns the tenants a relay job was enqueued for. */
export async function relaySchedulerTick(
  d: RelaySchedulerDeps,
  opts: { sweep: boolean },
): Promise<string[]> {
  const now = (d.now ?? Date.now)();
  const active = opts.sweep ? await d.tenants.listActiveTenantIds() : [];
  const due = await dueRelayTenants(d.redis, active, now, opts);
  for (const tenantId of due)
    await d.enqueue.enqueue({
      queue: 'platform',
      jobName: RELAY_TENANT_JOB,
      tenantId,
      jobId: `relay__${tenantId}__${String(Math.floor(now / 1000))}`,
      payload: { tenantId },
      actorId: RELAY_SCHEDULER_ACTOR,
      attempts: 1, // "none (next tick)": a failed run is simply scheduled again
    });
  return due;
}

export function relayTenantHandler(
  d: JobCommon & {
    readonly relay: Omit<RelayDeps, 'now'>;
    readonly redis: Pick<Redis, 'hset'>;
    readonly onResult?: (tenantId: string, r: RelayResult) => void;
  },
): (job: JobLike) => Promise<void> {
  return async (job) => {
    const now = d.now ?? Date.now;
    const tenantId = verifiedTenant(d.keyring, RELAY_TENANT_JOB, job, now);
    const result = await relayTenant({ ...d.relay, now }, tenantId);
    await recordRelayRun(d.redis, tenantId, now());
    d.onResult?.(tenantId, result);
  };
}
