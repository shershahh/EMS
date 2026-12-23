// Workflow runtime — R0 LLD §5.2.5 (WF-01..WF-08), §11.1. Every method runs inside the caller's TenantTx
// (the facade is called by the owning module, API-041 or JOB-011/012/023), takes the instance row lock
// first (§8.1 order), persists tasks / timers / instance events, appends EVT-014..018 through the outbox
// sink in the same transaction and schedules BullMQ delayed timer jobs after commit.
//
// [DERIVED, CONF-IMPL-R0-W1 candidates for owner ratification] where §11.1 is silent:
//  - join semantics: see domain/graph-index.ts; an ANY join also cancels the instance's other OPEN tasks;
//  - escalation (onTimeout ESCALATE): the old task becomes ESCALATED and a new task (activation_no + 1) is
//    created for the next resolver result (re-resolution excluding the assignee: delegation -> manager's
//    manager -> HR queue); a task already in the HR queue escalates to TENANT_ADMIN, which is terminal;
//    the SLA timer is re-armed unless the new assignee is the TENANT_ADMIN queue;
//  - AUTO_APPROVE / AUTO_REJECT record `decided_by` = nil UUID (DB-050 needs a non-null decider);
//  - action nodes retry through a WAIT-purpose timer with the std backoff (5 s * 2^(n-1), no jitter);
//    after 8 failures the instance is FAILED (WF-07); FAILED cancels open tasks and timers, and WF-08 retry
//    re-activates only the failed node;
//  - a graph that has no active node left without reaching `end`, or a condition that fails to evaluate,
//    FAILS the instance (event ACTION_FAILED, EVT-018 outcome FAILED);
//  - EVT-017 reason APPROVER_UNAVAILABLE is emitted when activation could only be satisfied by a
//    fallback step (delegation, manager's manager, HR queue) instead of the primary candidate;
//  - EVT-015 `summaryKey` = `<definitionKey>.<nodeId>`.
import { WorkflowGraph } from '../domain/graph-schema.js';
import type { WorkflowNode } from '../domain/graph-schema.js';
import {
  indexGraph,
  largestSlaHours,
  nextTargets,
  type GraphIndex,
} from '../domain/graph-index.js';
import { newUuidV7, SYSTEM_ACTOR_ID } from '../domain/uuid.js';
import {
  ALWAYS_AVAILABLE,
  type ApproverDirectory,
  type AvailabilityPort,
  type ConditionEvaluator,
  type RuntimeContext,
  type TimerScheduler,
  type WorkflowActionRunner,
  type WorkflowEventSink,
  type WorkflowNotifier,
  type WorkflowTx,
} from '../ports/runtime.js';

import { ApproverResolver, type Resolution } from './approver-resolver.js';
import { WorkflowError } from './errors.js';

export const MAX_ACTION_ATTEMPTS = 8;
export const DEFAULT_STUCK_HOURS = 72;
export const SWEEP_GRACE_SECONDS = 60;
const ACTION_BACKOFF_BASE_SECONDS = 5;
const AGGREGATE = 'workflow_instance';

type ApprovalNode = Extract<WorkflowNode, { type: 'approval' }>;
type Decision = 'APPROVE' | 'REJECT';
type InstanceOutcome = 'APPROVED' | 'REJECTED' | 'COMPLETED' | 'CANCELLED' | 'FAILED';

export interface WorkflowRuntimeDeps {
  readonly events: WorkflowEventSink;
  readonly conditions: ConditionEvaluator;
  readonly actions: WorkflowActionRunner;
  readonly directory: ApproverDirectory;
  readonly notifier: WorkflowNotifier;
  readonly timers: TimerScheduler;
  readonly availability?: AvailabilityPort;
  readonly now?: () => Date;
  readonly newId?: () => string;
  /** Post-commit timer scheduling failures are non-fatal (JOB-012 re-publishes lost timers). */
  readonly onScheduleError?: (e: unknown) => void;
}

export interface StartInput {
  definitionKey: string;
  subjectType: string;
  subjectId: string;
  requesterUserId: string;
  context?: Record<string, unknown>;
}

export interface DecideInput {
  taskId: string;
  actorUserId: string;
  decision: Decision;
  comment?: string;
  /** Task `version` the client saw (API-041 If-Match semantics); mismatch -> STALE_VERSION. */
  expectedVersion: number;
  /** The caller verified a fresh step-up (JWT `acr`/`auth_time`, §13) for this request. */
  stepUpSatisfied: boolean;
}

export interface InstanceSummary {
  instanceId: string;
  status: string;
  outcome: string | null;
}

export interface SweepResult {
  /** SCHEDULED timers more than 60 s overdue; the job re-publishes them (idempotent jobId). */
  readonly dueTimerIds: string[];
  /** RUNNING/WAITING instances without progress beyond their threshold (`workflow_stuck_total`). */
  readonly stuckInstanceIds: string[];
}

interface InstanceRow {
  id: string;
  version_id: string;
  definition_key: string;
  subject_type: string;
  subject_id: string;
  requester_user_id: string;
  status: string;
  context: Record<string, unknown>;
  active_nodes: string[];
  retry_no: number;
}

interface TaskRow {
  id: string;
  instance_id: string;
  node_id: string;
  activation_no: number;
  assignee_user_id: string | null;
  assignee_queue: 'HR' | 'TENANT_ADMIN' | null;
  status: string;
  version: number;
}

interface Run {
  readonly tx: WorkflowTx;
  readonly ctx: RuntimeContext;
  readonly inst: InstanceRow;
  readonly ix: GraphIndex;
  active: string[];
  terminal?: { status: 'COMPLETED' | 'FAILED' | 'CANCELLED'; outcome: InstanceOutcome };
}

interface Seed {
  nodeId: string;
  via?: string;
}

export class WorkflowRuntime {
  private readonly resolver: ApproverResolver;
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(private readonly deps: WorkflowRuntimeDeps) {
    this.now = deps.now ?? (() => new Date());
    this.newId = deps.newId ?? (() => newUuidV7(this.now().getTime()));
    this.resolver = new ApproverResolver(
      deps.directory,
      deps.availability ?? ALWAYS_AVAILABLE,
      this.now,
    );
  }

  // ---- WF-01 ------------------------------------------------------------------------------------

  async start(tx: WorkflowTx, ctx: RuntimeContext, i: StartInput): Promise<InstanceSummary> {
    const versions = await tx.$queryRaw<{ id: string; graph: unknown }[]>`
      SELECT v.id, v.graph FROM app.workflow_versions v
        JOIN app.workflow_definitions d ON d.tenant_id = v.tenant_id AND d.id = v.definition_id
       WHERE v.tenant_id = ${ctx.tenantId}::uuid AND d.key = ${i.definitionKey}
         AND v.status = 'PUBLISHED'`;
    const v = versions[0];
    if (!v)
      throw new WorkflowError(
        'NO_PUBLISHED_VERSION',
        `no published version for ${i.definitionKey}`,
      );
    const graph = parseGraph(v.graph);
    const id = this.newId();
    const inserted = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO app.workflow_instances
        (tenant_id, id, version_id, definition_key, subject_type, subject_id, requester_user_id, context)
      VALUES (${ctx.tenantId}::uuid, ${id}::uuid, ${v.id}::uuid, ${i.definitionKey}, ${i.subjectType},
              ${i.subjectId}::uuid, ${i.requesterUserId}::uuid, ${JSON.stringify(i.context ?? {})}::jsonb)
      ON CONFLICT DO NOTHING RETURNING id`;
    if (inserted.length === 0)
      throw new WorkflowError('ALREADY_OPEN', 'a non-terminal instance exists for this subject');

    const run = await this.loadRun(tx, ctx, id, graph);
    await this.record(run, 'STARTED', undefined, i.requesterUserId, { versionId: v.id });
    await this.emit(run, 'workflow.instance.started', {
      instanceId: id,
      definitionKey: i.definitionKey,
      versionId: v.id,
      subjectType: i.subjectType,
      subjectId: i.subjectId,
      requesterUserId: i.requesterUserId,
    });
    await this.advance(run, [{ nodeId: graph.start }]);
    return this.summary(run);
  }

  // ---- WF-03 ------------------------------------------------------------------------------------

  async decide(tx: WorkflowTx, ctx: RuntimeContext, i: DecideInput): Promise<InstanceSummary> {
    const probe = await tx.$queryRaw<{ instance_id: string }[]>`
      SELECT instance_id FROM app.workflow_tasks
       WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${i.taskId}::uuid`;
    if (!probe[0]) throw new WorkflowError('NOT_FOUND', 'task not found');
    const run = await this.loadRun(tx, ctx, probe[0].instance_id);
    const task = await this.loadTask(tx, ctx.tenantId, i.taskId);
    if (!task) throw new WorkflowError('NOT_FOUND', 'task not found');
    if (task.status !== 'OPEN' || !isActive(run.inst.status))
      throw new WorkflowError('INVALID_STATE', 'task is not open');
    if (task.version !== i.expectedVersion)
      throw new WorkflowError('STALE_VERSION', 'task was modified');
    const node = approvalNode(run.ix, task.node_id);

    // Authorization: assignee, active delegate, or queue member.
    let onBehalfOf: string | undefined;
    if (task.assignee_user_id === i.actorUserId) {
      // direct
    } else if (task.assignee_user_id !== null) {
      const delegators = await this.resolver.activeDelegates(
        tx,
        ctx.tenantId,
        task.assignee_user_id,
        run.inst.definition_key,
      );
      if (!delegators.includes(i.actorUserId))
        throw new WorkflowError('FORBIDDEN_ACTOR', 'not the assignee or an active delegate');
      onBehalfOf = task.assignee_user_id;
    } else {
      const members = await this.deps.directory.queueMembers(tx, task.assignee_queue!);
      if (!members.includes(i.actorUserId))
        throw new WorkflowError('FORBIDDEN_ACTOR', 'not a member of the task queue');
    }

    // SoD: requester != approver (also through a delegation); distinctFromPrevious.
    if (i.actorUserId === run.inst.requester_user_id || onBehalfOf === run.inst.requester_user_id)
      throw new WorkflowError('SOD_VIOLATION', 'the requester cannot decide their own request');
    if (node.distinctFromPrevious) {
      const prior = await tx.$queryRaw<{ one: number }[]>`
        SELECT 1 AS one FROM app.workflow_tasks
         WHERE tenant_id = ${ctx.tenantId}::uuid AND instance_id = ${run.inst.id}::uuid
           AND status = 'DECIDED' AND decided_by = ${i.actorUserId}::uuid LIMIT 1`;
      if (prior.length > 0)
        throw new WorkflowError('SOD_VIOLATION', 'the same user cannot decide consecutive nodes');
    }
    if (node.requiresStepUp && !i.stepUpSatisfied)
      throw new WorkflowError('STEP_UP_REQUIRED', 'this approval requires step-up authentication');

    await this.applyDecision(run, task, node, i.decision, i.actorUserId, onBehalfOf, i.comment);
    await this.advanceAfterDecision(run, task.node_id, i.decision);
    return this.summary(run);
  }

  // ---- WF-04 / JOB-011 --------------------------------------------------------------------------

  async fireTimer(
    tx: WorkflowTx,
    ctx: RuntimeContext,
    timerId: string,
  ): Promise<'FIRED' | 'SKIPPED'> {
    const probe = await tx.$queryRaw<
      { instance_id: string; task_id: string | null; node_id: string; purpose: string }[]
    >`
      SELECT instance_id, task_id, node_id, purpose FROM app.workflow_timers
       WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${timerId}::uuid AND status = 'SCHEDULED'`;
    const t = probe[0];
    if (!t) return 'SKIPPED';
    const run = await this.loadRun(tx, ctx, t.instance_id);
    const marked = await tx.$executeRaw`
      UPDATE app.workflow_timers SET status = 'FIRED', fired_at = now()
       WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${timerId}::uuid AND status = 'SCHEDULED'`;
    if (marked === 0 || !isActive(run.inst.status)) return 'SKIPPED';
    await this.record(run, 'TIMER_FIRED', t.node_id, 'system', {
      timerId,
      purpose: t.purpose,
    });

    if (t.purpose === 'SLA' && t.task_id) {
      const task = await this.loadTask(tx, ctx.tenantId, t.task_id);
      if (!task || task.status !== 'OPEN') return 'FIRED';
      const node = approvalNode(run.ix, task.node_id);
      if (node.onTimeout === 'AUTO_APPROVE' || node.onTimeout === 'AUTO_REJECT') {
        const decision: Decision = node.onTimeout === 'AUTO_APPROVE' ? 'APPROVE' : 'REJECT';
        await this.applyDecision(run, task, node, decision, SYSTEM_ACTOR_ID, undefined, undefined);
        await this.advanceAfterDecision(run, task.node_id, decision);
      } else if (node.onTimeout === 'ESCALATE') {
        await this.escalate(run, task, node, 'SLA', undefined);
        await this.persist(run);
      }
      return 'FIRED';
    }
    if (t.purpose === 'WAIT') {
      // wait_timer node elapsed, or an action node's retry backoff elapsed.
      run.active = run.active.filter((n) => n !== t.node_id);
      const node = run.ix.node(t.node_id);
      if (node.type === 'action') await this.advance(run, [{ nodeId: t.node_id }]);
      else
        await this.advance(run, nextTargets(run.ix, t.node_id, 'ALWAYS').map(seedFrom(t.node_id)));
    }
    return 'FIRED';
  }

  // ---- WF-06 ------------------------------------------------------------------------------------

  /** Caller authorizes (subject module or `workflow.instance.cancel`). */
  async cancel(
    tx: WorkflowTx,
    ctx: RuntimeContext,
    input: { instanceId: string; actorId: string; reason?: string },
  ): Promise<InstanceSummary> {
    const run = await this.loadRun(tx, ctx, input.instanceId);
    if (!isActive(run.inst.status))
      throw new WorkflowError('INVALID_STATE', 'instance is not running');
    await this.record(run, 'CANCELLED', undefined, input.actorId, { reason: input.reason ?? null });
    run.terminal = { status: 'CANCELLED', outcome: 'CANCELLED' };
    await this.persist(run);
    return this.summary(run);
  }

  // ---- WF-08 ------------------------------------------------------------------------------------

  /** Caller authorizes `workflow.instance.retry`. */
  async retry(
    tx: WorkflowTx,
    ctx: RuntimeContext,
    input: { instanceId: string; actorId: string },
  ): Promise<InstanceSummary> {
    const run = await this.loadRun(tx, ctx, input.instanceId);
    if (run.inst.status !== 'FAILED')
      throw new WorkflowError('INVALID_STATE', 'only a FAILED instance can be retried');
    const failed = await tx.$queryRaw<{ node_id: string | null }[]>`
      SELECT node_id FROM app.workflow_instance_events
       WHERE tenant_id = ${ctx.tenantId}::uuid AND instance_id = ${run.inst.id}::uuid
         AND kind = 'ACTION_FAILED' ORDER BY at DESC, id DESC LIMIT 1`;
    const nodeId = failed[0]?.node_id;
    if (!nodeId) throw new WorkflowError('INVALID_STATE', 'no failed node recorded');
    run.inst.retry_no += 1;
    await tx.$executeRaw`
      UPDATE app.workflow_instances
         SET status = 'RUNNING', outcome = NULL, completed_at = NULL, retry_no = ${run.inst.retry_no},
             active_nodes = '{}', last_progress_at = now(), version = version + 1
       WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${run.inst.id}::uuid AND status = 'FAILED'`;
    run.inst.status = 'RUNNING';
    run.active = [];
    await this.record(run, 'RETRIED', nodeId, input.actorId, { retryNo: run.inst.retry_no });
    await this.advance(run, [{ nodeId }]);
    return this.summary(run);
  }

  // ---- JOB-023 ----------------------------------------------------------------------------------

  /** Re-resolves OPEN tasks assigned to a user that is now SUSPENDED/DEACTIVATED (EVT-007). */
  async onUserDeactivated(tx: WorkflowTx, ctx: RuntimeContext, userId: string): Promise<number> {
    const open = await tx.$queryRaw<{ id: string; instance_id: string }[]>`
      SELECT id, instance_id FROM app.workflow_tasks
       WHERE tenant_id = ${ctx.tenantId}::uuid AND assignee_user_id = ${userId}::uuid
         AND status = 'OPEN' ORDER BY created_at, id`;
    let moved = 0;
    for (const t of open) {
      const run = await this.loadRun(tx, ctx, t.instance_id);
      if (!isActive(run.inst.status)) continue;
      const task = await this.loadTask(tx, ctx.tenantId, t.id);
      if (!task || task.status !== 'OPEN') continue;
      await this.escalate(
        run,
        task,
        approvalNode(run.ix, task.node_id),
        'USER_DEACTIVATED',
        userId,
      );
      await this.persist(run);
      moved += 1;
    }
    return moved;
  }

  // ---- JOB-012 ----------------------------------------------------------------------------------

  async sweep(tx: WorkflowTx, ctx: RuntimeContext): Promise<SweepResult> {
    const due = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM app.workflow_timers
       WHERE tenant_id = ${ctx.tenantId}::uuid AND status = 'SCHEDULED'
         AND due_at < now() - make_interval(secs => ${SWEEP_GRACE_SECONDS}::float8)
       ORDER BY due_at LIMIT 500`;
    const candidates = await tx.$queryRaw<{ id: string; graph: unknown; age_hours: number }[]>`
      SELECT i.id, v.graph, extract(epoch FROM (now() - i.last_progress_at))::float8 / 3600 AS age_hours
        FROM app.workflow_instances i
        JOIN app.workflow_versions v ON v.tenant_id = i.tenant_id AND v.id = i.version_id
       WHERE i.tenant_id = ${ctx.tenantId}::uuid AND i.status IN ('RUNNING', 'WAITING')
         AND i.last_progress_at < now() - interval '1 hour'
       ORDER BY i.last_progress_at LIMIT 500`;
    const stuck: string[] = [];
    for (const c of candidates) {
      const parsed = WorkflowGraph.safeParse(c.graph);
      const threshold =
        (parsed.success ? largestSlaHours(parsed.data) : undefined) ?? DEFAULT_STUCK_HOURS;
      if (c.age_hours > threshold) stuck.push(c.id);
    }
    return { dueTimerIds: due.map((r) => r.id), stuckInstanceIds: stuck };
  }

  // ---- state machine internals ------------------------------------------------------------------

  private async advanceAfterDecision(run: Run, nodeId: string, decision: Decision): Promise<void> {
    run.active = run.active.filter((n) => n !== nodeId);
    const targets = nextTargets(run.ix, nodeId, decision);
    if (targets.length === 0) {
      await this.failRun(run, nodeId, 'NO_EDGE');
      await this.persist(run);
      return;
    }
    await this.advance(run, targets.map(seedFrom(nodeId)));
  }

  private async advance(run: Run, seeds: Seed[]): Promise<void> {
    const queue = [...seeds];
    let steps = 0;
    while (queue.length > 0 && !run.terminal) {
      if (++steps > 1_000) {
        await this.failRun(run, undefined, 'STEP_LIMIT');
        break;
      }
      await this.activate(run, queue.shift()!, queue);
    }
    await this.persist(run);
  }

  private async activate(run: Run, seed: Seed, queue: Seed[]): Promise<void> {
    const node = run.ix.node(seed.nodeId);
    const push = (when: 'ALWAYS' | 'TRUE' | 'FALSE'): void => {
      for (const t of nextTargets(run.ix, node.id, when)) queue.push({ nodeId: t, via: node.id });
    };
    switch (node.type) {
      case 'approval':
        await this.activateApproval(run, node);
        return;
      case 'condition': {
        let result: boolean;
        try {
          result = this.deps.conditions.evaluate({
            language: node.language,
            expression: node.expression,
            context: run.inst.context,
          });
        } catch {
          await this.failRun(run, node.id, 'CONDITION_ERROR');
          return;
        }
        await this.record(run, 'NODE_ACTIVATED', node.id, 'system', { result });
        // Exactly one TRUE and one FALSE edge are guaranteed by publish-time validation (rule 7).
        for (const t of nextTargets(run.ix, node.id, result ? 'TRUE' : 'FALSE'))
          queue.push({ nodeId: t, via: node.id });
        return;
      }
      case 'parallel_split':
        await this.record(run, 'NODE_ACTIVATED', node.id, 'system', {});
        push('ALWAYS');
        return;
      case 'join': {
        await this.record(run, 'NODE_ACTIVATED', node.id, 'system', {
          arrival: true,
          via: seed.via ?? null,
        });
        const [{ n }] = await run.tx.$queryRaw<[{ n: number }]>`
          SELECT count(*)::int AS n FROM app.workflow_instance_events
           WHERE tenant_id = ${run.ctx.tenantId}::uuid AND instance_id = ${run.inst.id}::uuid
             AND kind = 'NODE_ACTIVATED' AND node_id = ${node.id} AND detail->>'arrival' = 'true'`;
        const fires = node.mode === 'ANY' ? n === 1 : n === run.ix.joinExpected(node.id);
        if (!fires) return;
        if (node.mode === 'ANY') await this.cancelOpenWork(run);
        push('ALWAYS');
        return;
      }
      case 'notify':
        await this.runNotify(run, node);
        push('ALWAYS');
        return;
      case 'wait_timer':
        await this.record(run, 'NODE_ACTIVATED', node.id, 'system', {
          durationHours: node.durationHours,
        });
        run.active.push(node.id);
        await this.insertTimer(run, {
          taskId: null,
          nodeId: node.id,
          purpose: 'WAIT',
          delaySeconds: node.durationHours * 3600,
        });
        return;
      case 'action':
        await this.runAction(run, node, queue);
        return;
      case 'end':
        await this.record(run, 'NODE_ACTIVATED', node.id, 'system', { outcome: node.outcome });
        run.terminal = { status: 'COMPLETED', outcome: node.outcome };
        return;
    }
  }

  private async activateApproval(run: Run, node: ApprovalNode): Promise<void> {
    const resolution = await this.resolver.resolve(run.tx, run.ctx.tenantId, {
      definitionKey: run.inst.definition_key,
      subjectType: run.inst.subject_type,
      subjectId: run.inst.subject_id,
      requesterUserId: run.inst.requester_user_id,
      context: run.inst.context,
      node,
    });
    const nextNo = await this.nextActivationNo(run, node.id);
    await this.record(run, 'NODE_ACTIVATED', node.id, 'system', { activationNo: nextNo });
    await this.record(run, 'APPROVER_RESOLVED', node.id, 'system', { trace: resolution.trace });
    const task = await this.createTask(run, node, resolution, nextNo, true);
    if (task && resolution.trace.some((t) => t.rule !== 'PRIMARY' && t.rule !== 'QUEUE')) {
      await this.emit(run, 'workflow.task.escalated', {
        taskId: task,
        instanceId: run.inst.id,
        reason: 'APPROVER_UNAVAILABLE',
        ...assignmentFields(resolution, 'new'),
      });
    }
    if (!run.active.includes(node.id)) run.active.push(node.id);
  }

  private async nextActivationNo(run: Run, nodeId: string): Promise<number> {
    const [{ n }] = await run.tx.$queryRaw<[{ n: number }]>`
      SELECT coalesce(max(activation_no), 0)::int + 1 AS n FROM app.workflow_tasks
       WHERE tenant_id = ${run.ctx.tenantId}::uuid AND instance_id = ${run.inst.id}::uuid
         AND node_id = ${nodeId}`;
    return n;
  }

  /** Inserts the task (+ SLA timer) and emits EVT-015. Returns the task id, undefined on a duplicate. */
  private async createTask(
    run: Run,
    node: ApprovalNode,
    resolution: Resolution,
    activationNo: number,
    armSla: boolean,
  ): Promise<string | undefined> {
    const id = this.newId();
    const sla = armSla && node.slaHours !== undefined ? node.slaHours * 3600 : null;
    const rows = await run.tx.$queryRaw<{ id: string; due_at: Date | null }[]>`
      INSERT INTO app.workflow_tasks
        (tenant_id, id, instance_id, node_id, activation_no, kind, assignee_user_id, assignee_queue,
         resolution_trace, due_at)
      VALUES (${run.ctx.tenantId}::uuid, ${id}::uuid, ${run.inst.id}::uuid, ${node.id}, ${activationNo},
              'APPROVAL', ${resolution.assigneeUserId ?? null}::uuid, ${resolution.assigneeQueue ?? null},
              ${JSON.stringify(resolution.trace)}::jsonb,
              CASE WHEN ${sla}::float8 IS NULL THEN NULL ELSE now() + make_interval(secs => ${sla}::float8) END)
      ON CONFLICT (tenant_id, instance_id, node_id, activation_no) DO NOTHING
      RETURNING id, due_at`;
    const row = rows[0];
    if (!row) return undefined;
    if (sla !== null)
      await this.insertTimer(run, {
        taskId: id,
        nodeId: node.id,
        purpose: 'SLA',
        delaySeconds: sla,
      });
    await this.emit(run, 'workflow.task.created', {
      taskId: id,
      instanceId: run.inst.id,
      ...assignmentFields(resolution, 'assignee'),
      dueAt: row.due_at ? row.due_at.toISOString() : null,
      subjectType: run.inst.subject_type,
      subjectId: run.inst.subject_id,
      summaryKey: `${run.inst.definition_key}.${node.id}`,
    });
    return id;
  }

  private async insertTimer(
    run: Run,
    t: { taskId: string | null; nodeId: string; purpose: 'SLA' | 'WAIT'; delaySeconds: number },
  ): Promise<void> {
    const id = this.newId();
    const [row] = await run.tx.$queryRaw<[{ due_at: Date }]>`
      INSERT INTO app.workflow_timers (tenant_id, id, instance_id, task_id, node_id, purpose, due_at)
      VALUES (${run.ctx.tenantId}::uuid, ${id}::uuid, ${run.inst.id}::uuid, ${t.taskId}::uuid,
              ${t.nodeId}, ${t.purpose}, now() + make_interval(secs => ${t.delaySeconds}::float8))
      RETURNING due_at`;
    const tenantId = run.ctx.tenantId;
    run.tx.afterCommit(async () => {
      try {
        await this.deps.timers.schedule(tenantId, { id, dueAt: row.due_at });
      } catch (e) {
        this.deps.onScheduleError?.(e);
      }
    });
  }

  private async applyDecision(
    run: Run,
    task: TaskRow,
    node: ApprovalNode,
    decision: Decision,
    decidedBy: string,
    onBehalfOf: string | undefined,
    comment: string | undefined,
  ): Promise<void> {
    if (comment !== undefined && comment.length > 2000)
      throw new WorkflowError('INVALID_REQUEST', 'comment exceeds 2000 characters');
    const updated = await run.tx.$executeRaw`
      UPDATE app.workflow_tasks
         SET status = 'DECIDED', decision = ${decision}, decided_by = ${decidedBy}::uuid,
             decided_on_behalf_of = ${onBehalfOf ?? null}::uuid, comment = ${comment ?? null},
             decided_at = now(), version = version + 1
       WHERE tenant_id = ${run.ctx.tenantId}::uuid AND id = ${task.id}::uuid
         AND status = 'OPEN' AND version = ${task.version}`;
    if (updated === 0) throw new WorkflowError('STALE_VERSION', 'task was modified');
    await run.tx.$executeRaw`
      UPDATE app.workflow_timers SET status = 'CANCELLED'
       WHERE tenant_id = ${run.ctx.tenantId}::uuid AND task_id = ${task.id}::uuid
         AND status = 'SCHEDULED'`;
    await this.record(run, 'DECIDED', node.id, decidedBy, {
      taskId: task.id,
      decision,
      onBehalfOf: onBehalfOf ?? null,
      auto: decidedBy === SYSTEM_ACTOR_ID,
    });
    await this.emit(run, 'workflow.task.completed', {
      taskId: task.id,
      instanceId: run.inst.id,
      decision,
      decidedBy,
      ...(onBehalfOf ? { onBehalfOf } : {}),
    });
  }

  private async escalate(
    run: Run,
    task: TaskRow,
    node: ApprovalNode,
    reason: 'SLA' | 'USER_DEACTIVATED',
    excludeUserId: string | undefined,
  ): Promise<void> {
    let resolution: Resolution;
    if (reason === 'SLA' && task.assignee_queue === 'TENANT_ADMIN') return; // end of the chain
    if (reason === 'SLA' && task.assignee_queue === 'HR')
      resolution = {
        assigneeQueue: 'TENANT_ADMIN',
        trace: [{ rule: 'HR_QUEUE', result: 'NONE' }],
      };
    else {
      const exclude = new Set<string>();
      const assignee = excludeUserId ?? task.assignee_user_id;
      if (assignee) exclude.add(assignee);
      resolution = await this.resolver.resolve(run.tx, run.ctx.tenantId, {
        definitionKey: run.inst.definition_key,
        subjectType: run.inst.subject_type,
        subjectId: run.inst.subject_id,
        requesterUserId: run.inst.requester_user_id,
        context: run.inst.context,
        node,
        excludeUserIds: exclude,
      });
    }
    const moved = await run.tx.$executeRaw`
      UPDATE app.workflow_tasks SET status = 'ESCALATED', version = version + 1
       WHERE tenant_id = ${run.ctx.tenantId}::uuid AND id = ${task.id}::uuid AND status = 'OPEN'`;
    if (moved === 0) return;
    await run.tx.$executeRaw`
      UPDATE app.workflow_timers SET status = 'CANCELLED'
       WHERE tenant_id = ${run.ctx.tenantId}::uuid AND task_id = ${task.id}::uuid
         AND status = 'SCHEDULED'`;
    await this.record(run, 'ESCALATED', node.id, 'system', { taskId: task.id, reason });
    await this.record(run, 'APPROVER_RESOLVED', node.id, 'system', { trace: resolution.trace });
    const nextNo = await this.nextActivationNo(run, node.id);
    await this.createTask(
      run,
      node,
      resolution,
      nextNo,
      resolution.assigneeQueue !== 'TENANT_ADMIN',
    );
    await this.emit(run, 'workflow.task.escalated', {
      taskId: task.id,
      instanceId: run.inst.id,
      reason,
      ...assignmentFields(resolution, 'new'),
    });
  }

  private async runNotify(
    run: Run,
    node: Extract<WorkflowNode, { type: 'notify' }>,
  ): Promise<void> {
    await this.record(run, 'NODE_ACTIVATED', node.id, 'system', { templateKey: node.templateKey });
    let recipients: string[] = [];
    if (node.to === 'REQUESTER') recipients = [run.inst.requester_user_id];
    else if (node.to === 'QUEUE_HR')
      recipients = await this.deps.directory.queueMembers(run.tx, 'HR');
    else {
      const last = await run.tx.$queryRaw<{ decided_by: string }[]>`
        SELECT decided_by FROM app.workflow_tasks
         WHERE tenant_id = ${run.ctx.tenantId}::uuid AND instance_id = ${run.inst.id}::uuid
           AND status = 'DECIDED' AND decided_by <> ${SYSTEM_ACTOR_ID}::uuid
         ORDER BY decided_at DESC, id DESC LIMIT 1`;
      if (last[0]) recipients = [last[0].decided_by];
    }
    for (const recipientUserId of recipients)
      await this.deps.notifier.notify(run.tx, run.ctx.tenantId, {
        recipientUserId,
        templateKey: node.templateKey,
        variables: {
          instanceId: run.inst.id,
          definitionKey: run.inst.definition_key,
          subjectType: run.inst.subject_type,
          subjectId: run.inst.subject_id,
        },
        dedupeKey: `wf:${run.inst.id}:${node.id}:${String(run.inst.retry_no)}:${recipientUserId}`,
      });
  }

  private async runAction(
    run: Run,
    node: Extract<WorkflowNode, { type: 'action' }>,
    queue: Seed[],
  ): Promise<void> {
    await this.record(run, 'NODE_ACTIVATED', node.id, 'system', { handler: node.handler });
    try {
      await this.deps.actions.run(run.tx, {
        handler: node.handler,
        params: node.params,
        instance: {
          id: run.inst.id,
          subjectType: run.inst.subject_type,
          subjectId: run.inst.subject_id,
          context: run.inst.context,
        },
      });
    } catch (e) {
      const [{ n }] = await run.tx.$queryRaw<[{ n: number }]>`
        SELECT count(*)::int AS n FROM app.workflow_instance_events
         WHERE tenant_id = ${run.ctx.tenantId}::uuid AND instance_id = ${run.inst.id}::uuid
           AND kind = 'ACTION_FAILED' AND node_id = ${node.id}
           AND (detail->>'retryNo')::int = ${run.inst.retry_no}`;
      const attempt = n + 1;
      await this.record(run, 'ACTION_FAILED', node.id, 'system', {
        attempt,
        retryNo: run.inst.retry_no,
        error: e instanceof Error ? e.name : 'Error',
      });
      if (attempt >= MAX_ACTION_ATTEMPTS) {
        run.terminal = { status: 'FAILED', outcome: 'FAILED' };
        return;
      }
      if (!run.active.includes(node.id)) run.active.push(node.id);
      await this.insertTimer(run, {
        taskId: null,
        nodeId: node.id,
        purpose: 'WAIT',
        delaySeconds: ACTION_BACKOFF_BASE_SECONDS * 2 ** (attempt - 1),
      });
      return;
    }
    run.active = run.active.filter((a) => a !== node.id);
    for (const t of nextTargets(run.ix, node.id, 'ALWAYS')) queue.push({ nodeId: t, via: node.id });
  }

  private async failRun(run: Run, nodeId: string | undefined, why: string): Promise<void> {
    await this.record(run, 'ACTION_FAILED', nodeId, 'system', {
      retryNo: run.inst.retry_no,
      error: why,
    });
    run.terminal = { status: 'FAILED', outcome: 'FAILED' };
  }

  /** ANY join: the other branches' open work is cancelled. */
  private async cancelOpenWork(run: Run): Promise<void> {
    const cancelled = await run.tx.$queryRaw<{ node_id: string }[]>`
      UPDATE app.workflow_tasks SET status = 'CANCELLED', version = version + 1
       WHERE tenant_id = ${run.ctx.tenantId}::uuid AND instance_id = ${run.inst.id}::uuid
         AND status = 'OPEN' RETURNING node_id`;
    await run.tx.$executeRaw`
      UPDATE app.workflow_timers SET status = 'CANCELLED'
       WHERE tenant_id = ${run.ctx.tenantId}::uuid AND instance_id = ${run.inst.id}::uuid
         AND status = 'SCHEDULED'`;
    run.active = run.active.filter((n) => !cancelled.some((c) => c.node_id === n));
  }

  /** Persists the instance row; on a terminal state closes the work and emits EVT-018 (WF-05/06/07). */
  private async persist(run: Run): Promise<void> {
    const t = run.terminal;
    if (!t && run.active.length === 0 && isActive(run.inst.status)) {
      // No node left to wait for and no `end` reached.
      await this.failRun(run, undefined, 'NO_ACTIVE_NODE');
    }
    const term = run.terminal;
    if (term) {
      await run.tx.$executeRaw`
        UPDATE app.workflow_tasks SET status = 'CANCELLED', version = version + 1
         WHERE tenant_id = ${run.ctx.tenantId}::uuid AND instance_id = ${run.inst.id}::uuid
           AND status = 'OPEN'`;
      await run.tx.$executeRaw`
        UPDATE app.workflow_timers SET status = 'CANCELLED'
         WHERE tenant_id = ${run.ctx.tenantId}::uuid AND instance_id = ${run.inst.id}::uuid
           AND status = 'SCHEDULED'`;
      await run.tx.$executeRaw`
        UPDATE app.workflow_instances
           SET status = ${term.status}, outcome = ${term.outcome}, active_nodes = '{}',
               completed_at = now(), last_progress_at = now(), version = version + 1
         WHERE tenant_id = ${run.ctx.tenantId}::uuid AND id = ${run.inst.id}::uuid
           AND status IN ('RUNNING', 'WAITING')`;
      run.inst.status = term.status;
      run.active = [];
      if (term.status !== 'CANCELLED')
        await this.record(run, 'COMPLETED', undefined, 'system', { outcome: term.outcome });
      await this.emit(run, 'workflow.instance.completed', {
        instanceId: run.inst.id,
        subjectType: run.inst.subject_type,
        subjectId: run.inst.subject_id,
        outcome: term.outcome,
      });
      return;
    }
    const status = run.active.length > 0 ? 'WAITING' : 'RUNNING';
    await run.tx.$executeRaw`
      UPDATE app.workflow_instances
         SET status = ${status}, active_nodes = ${run.active}::text[], last_progress_at = now(),
             version = version + 1
       WHERE tenant_id = ${run.ctx.tenantId}::uuid AND id = ${run.inst.id}::uuid
         AND status IN ('RUNNING', 'WAITING')`;
    run.inst.status = status;
  }

  // ---- helpers ----------------------------------------------------------------------------------

  private async loadRun(
    tx: WorkflowTx,
    ctx: RuntimeContext,
    instanceId: string,
    graph?: WorkflowGraph,
  ): Promise<Run> {
    const rows = await tx.$queryRaw<(InstanceRow & { graph: unknown })[]>`
      SELECT i.id, i.version_id, i.definition_key, i.subject_type, i.subject_id, i.requester_user_id,
             i.status, i.context, i.active_nodes, i.retry_no, v.graph
        FROM app.workflow_instances i
        JOIN app.workflow_versions v ON v.tenant_id = i.tenant_id AND v.id = i.version_id
       WHERE i.tenant_id = ${ctx.tenantId}::uuid AND i.id = ${instanceId}::uuid
         FOR UPDATE OF i`;
    const r = rows[0];
    if (!r) throw new WorkflowError('NOT_FOUND', 'workflow instance not found');
    const { graph: rawGraph, ...inst } = r;
    return {
      tx,
      ctx,
      inst,
      ix: indexGraph(graph ?? parseGraph(rawGraph)),
      active: [...inst.active_nodes],
    };
  }

  private async loadTask(
    tx: WorkflowTx,
    tenantId: string,
    taskId: string,
  ): Promise<TaskRow | undefined> {
    const rows = await tx.$queryRaw<TaskRow[]>`
      SELECT id, instance_id, node_id, activation_no, assignee_user_id, assignee_queue, status, version
        FROM app.workflow_tasks WHERE tenant_id = ${tenantId}::uuid AND id = ${taskId}::uuid`;
    return rows[0];
  }

  private async record(
    run: Run,
    kind: string,
    nodeId: string | undefined,
    actorId: string,
    detail: Record<string, unknown>,
  ): Promise<void> {
    await run.tx.$executeRaw`
      INSERT INTO app.workflow_instance_events (tenant_id, id, instance_id, kind, node_id, actor_id, detail)
      VALUES (${run.ctx.tenantId}::uuid, ${this.newId()}::uuid, ${run.inst.id}::uuid, ${kind},
              ${nodeId ?? null}, ${actorId}, ${JSON.stringify(detail)}::jsonb)`;
  }

  private async emit(run: Run, eventType: string, payload: unknown): Promise<void> {
    await this.deps.events.append(run.tx, run.ctx, {
      aggregateType: AGGREGATE,
      aggregateId: run.inst.id,
      eventType,
      eventVersion: 1,
      payload,
    });
  }

  private summary(run: Run): InstanceSummary {
    return {
      instanceId: run.inst.id,
      status: run.inst.status,
      outcome: run.terminal?.outcome ?? null,
    };
  }
}

function isActive(status: string): boolean {
  return status === 'RUNNING' || status === 'WAITING';
}

function seedFrom(via: string): (nodeId: string) => Seed {
  return (nodeId) => ({ nodeId, via });
}

function parseGraph(raw: unknown): WorkflowGraph {
  const parsed = WorkflowGraph.safeParse(raw);
  if (!parsed.success) throw new WorkflowError('GRAPH_INVALID', 'stored workflow graph is invalid');
  return parsed.data;
}

function approvalNode(ix: GraphIndex, nodeId: string): ApprovalNode {
  const n = ix.node(nodeId);
  if (n.type !== 'approval')
    throw new WorkflowError('GRAPH_INVALID', `${nodeId} is not an approval`);
  return n;
}

function assignmentFields(
  r: Resolution,
  kind: 'assignee' | 'new',
): Record<string, string | undefined> {
  return kind === 'assignee'
    ? { assigneeUserId: r.assigneeUserId, assigneeQueue: r.assigneeQueue }
    : { newAssigneeUserId: r.assigneeUserId, newQueue: r.assigneeQueue };
}
