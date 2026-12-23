// Workflow jobs — R0 LLD §9.2 catalog, §11.1:
//   JOB-011 `workflow.timer.fire`   (BullMQ delayed, jobId = timer id; timer status predicate)
//   JOB-012 `workflow.sweep`        (scheduler 60 s per tenant: SCHEDULED timers > 60 s overdue are
//                                    re-published; stuck instances raise `workflow_stuck_total`)
//   JOB-023 `workflow.on_user_deactivated` (EVT-007 consumer: re-resolve OPEN tasks of the user)
// The handlers depend on the structural `WorkflowJobRuntime` (satisfied by `WorkflowRuntime` from
// `@ems/workflow`), so the worker composition root binds the module without this file importing it.
import type { EventJob, EventingTenantTx, EventingTx, RelayedEvent } from '@ems/eventing';
import { tenantContext, uuidv7, type EnqueueService } from '@ems/kernel';

import { verifiedTenant } from '../envelope-guard.js';
import type { JobCommon, JobLike, TenantLister } from '../ports.js';

export const TIMER_FIRE_JOB = 'workflow.timer.fire';
export const SWEEP_JOB = 'workflow.sweep';
export const ON_USER_DEACTIVATED_CONSUMER = 'workflow.on_user_deactivated';

interface RuntimeContext {
  readonly tenantId: string;
  readonly correlationId: string;
}

export interface WorkflowJobRuntime {
  fireTimer(tx: EventingTx, ctx: RuntimeContext, timerId: string): Promise<'FIRED' | 'SKIPPED'>;
  sweep(
    tx: EventingTx,
    ctx: RuntimeContext,
  ): Promise<{ dueTimerIds: string[]; stuckInstanceIds: string[] }>;
  onUserDeactivated(tx: EventingTx, ctx: RuntimeContext, userId: string): Promise<number>;
}

const jobCtx = (tenantId: string, actor: string, correlationId: string) =>
  tenantContext({
    tenantId,
    actor: { type: 'SYSTEM', id: actor },
    source: 'SCHEDULER',
    correlationId,
    requestId: uuidv7(),
  });

/** JOB-011. Payload `{ tenantId, timerId }`; a timer that is no longer SCHEDULED is a no-op. */
export function timerFireHandler(
  d: JobCommon & {
    readonly tenantTx: EventingTenantTx;
    readonly runtime: WorkflowJobRuntime;
    readonly onResult?: (tenantId: string, timerId: string, r: 'FIRED' | 'SKIPPED') => void;
  },
): (job: JobLike) => Promise<void> {
  return async (job) => {
    const tenantId = verifiedTenant(d.keyring, TIMER_FIRE_JOB, job, d.now);
    const timerId = (job.data as { payload?: { timerId?: unknown } }).payload?.timerId;
    if (typeof timerId !== 'string') throw new TypeError('workflow.timer.fire: timerId missing');
    const correlationId = `wf-timer-${timerId}`;
    const r = await d.tenantTx(jobCtx(tenantId, 'system:workflow-timer', correlationId), (tx) =>
      d.runtime.fireTimer(tx, { tenantId, correlationId }, timerId),
    );
    d.onResult?.(tenantId, timerId, r);
  };
}

/** Scheduler tick (every 60 s): one sweep job per active tenant, bucketed by UTC minute. */
export async function sweepSchedulerTick(d: {
  readonly tenants: TenantLister;
  readonly enqueue: EnqueueService;
  readonly now?: () => number;
}): Promise<string[]> {
  const now = (d.now ?? Date.now)();
  const bucket = new Date(now).toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const tenants = await d.tenants.listActiveTenantIds();
  for (const tenantId of tenants)
    await d.enqueue.enqueue({
      queue: 'platform',
      jobName: SWEEP_JOB,
      tenantId,
      jobId: `wfsweep__${tenantId}__${bucket}`,
      payload: { tenantId },
      actorId: 'system:workflow-sweeper',
      attempts: 4,
    });
  return tenants;
}

/** JOB-012: re-publishes lost timers (jobId = timer id, so an existing job de-duplicates) and reports stuck instances. */
export function sweepHandler(
  d: JobCommon & {
    readonly tenantTx: EventingTenantTx;
    readonly runtime: WorkflowJobRuntime;
    readonly enqueue: EnqueueService;
    /** `workflow_stuck_total` metric / alert hook. */
    readonly onStuck?: (tenantId: string, instanceIds: string[]) => void;
  },
): (job: JobLike) => Promise<void> {
  return async (job) => {
    const tenantId = verifiedTenant(d.keyring, SWEEP_JOB, job, d.now);
    const correlationId = `wf-sweep-${uuidv7()}`;
    const r = await d.tenantTx(jobCtx(tenantId, 'system:workflow-sweeper', correlationId), (tx) =>
      d.runtime.sweep(tx, { tenantId, correlationId }),
    );
    for (const timerId of r.dueTimerIds)
      await d.enqueue.enqueue({
        queue: 'platform',
        jobName: TIMER_FIRE_JOB,
        tenantId,
        jobId: `wftimer__${timerId}`,
        payload: { tenantId, timerId },
        actorId: 'system:workflow-sweeper',
        attempts: 4,
      });
    if (r.stuckInstanceIds.length > 0) d.onStuck?.(tenantId, r.stuckInstanceIds);
  };
}

/** The minimal InboxFacade surface (`@ems/eventing` InboxFacade.consume satisfies it). */
export interface WorkflowInbox {
  consume(
    consumerName: string,
    job: EventJob,
    handler: (tx: EventingTx, event: RelayedEvent) => Promise<void>,
  ): Promise<unknown>;
}

/** JOB-023: EVT-007 `identity.user.deactivated` (SUSPENDED or DEACTIVATED) -> re-resolve OPEN tasks. */
export function onUserDeactivatedHandler(d: {
  readonly inbox: WorkflowInbox;
  readonly runtime: WorkflowJobRuntime;
}): (job: EventJob) => Promise<void> {
  return async (job) => {
    await d.inbox.consume(ON_USER_DEACTIVATED_CONSUMER, job, async (tx, event) => {
      const userId = (event.payload as { userId?: unknown }).userId;
      if (typeof userId !== 'string')
        throw new TypeError('identity.user.deactivated: userId missing');
      await d.runtime.onUserDeactivated(
        tx,
        { tenantId: event.tenantId, correlationId: event.correlationId },
        userId,
      );
    });
  };
}
