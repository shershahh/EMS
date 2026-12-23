// Integration (needs Docker): WorkflowRuntime on PostgreSQL 16, RUNTIME role app_rw, tenant tx, ALL migrations.
// R0 LLD §5.2.5 WF-01..WF-08, §11.1, JOB-011/012/023, API-041 semantics; TEST-032 (version pinning),
// TEST-033 (approver fallback chain + trace), TEST-034 (timers: sweeper / stuck), plus SoD, step-up,
// delegation, idempotency and tenant isolation.
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  DelegationService,
  InProcessWorkflowActionRegistry,
  SandboxedConditionEvaluator,
  SqlApproverDirectory,
  validateStructure,
  WorkflowDefinitionService,
  WorkflowError,
  WorkflowGraph,
  WorkflowRuntime,
  type AvailabilityPort,
  type RuntimeContext,
  type WorkflowErrorCode,
} from '../public/index.js';
import {
  assignRole,
  ensureRole,
  gApproval,
  gEnd,
  graph,
  newUuid,
  publishGraph,
  queue,
  seedUser,
  setUserStatus,
  simpleApprovalGraph,
  user,
} from './support/seed.js';
import { startStack, type Stack } from './support/stack.js';

const NIL = '00000000-0000-0000-0000-000000000000';
let stack: Stack;
const TA = newUuid();
const TB = newUuid();
const ctxOf = (tenantId: string): RuntimeContext => ({ tenantId, correlationId: randomUUID() });

let keyN = 0;
const nextKey = (): string => {
  // key must match ^[a-z_]+\.[a-z_]+$ — letters only
  let n = ++keyN;
  let s = '';
  do {
    s = String.fromCharCode(97 + (n % 26)) + s;
    n = Math.floor(n / 26);
  } while (n > 0);
  return `custom.flow_${s}`;
};

interface Captured {
  events: {
    aggregateType: string;
    aggregateId: string;
    eventType: string;
    eventVersion: number;
    payload: Record<string, unknown>;
  }[];
  notes: {
    tenantId: string;
    recipientUserId: string;
    templateKey: string;
    dedupeKey: string;
    variables: Record<string, unknown>;
  }[];
  scheduled: { tenantId: string; id: string; dueAt: Date }[];
  scheduleErrors: unknown[];
}

function harness(opts: { availability?: AvailabilityPort; failSchedule?: boolean } = {}) {
  const cap: Captured = { events: [], notes: [], scheduled: [], scheduleErrors: [] };
  const actions = new InProcessWorkflowActionRegistry();
  const rt = new WorkflowRuntime({
    events: {
      append: async (_tx, _ctx, e) => {
        cap.events.push(e as Captured['events'][number]);
        return randomUUID();
      },
    },
    conditions: new SandboxedConditionEvaluator({ now: () => 0 }), // deterministic clock (PERF-R0-02)
    actions,
    directory: new SqlApproverDirectory(),
    notifier: {
      notify: async (_tx, tenantId, i) => {
        cap.notes.push({ tenantId, ...i });
      },
    },
    timers: {
      schedule: async (tenantId, t) => {
        if (opts.failSchedule) throw new Error('redis down');
        cap.scheduled.push({ tenantId, ...t });
      },
    },
    ...(opts.availability ? { availability: opts.availability } : {}),
    onScheduleError: (e) => cap.scheduleErrors.push(e),
  });
  return { rt, cap, actions };
}

async function codeOf(p: Promise<unknown>): Promise<WorkflowErrorCode | 'NO_THROW' | 'OTHER'> {
  try {
    await p;
  } catch (e) {
    return e instanceof WorkflowError ? e.code : 'OTHER';
  }
  return 'NO_THROW';
}

// ---- readers ------------------------------------------------------------------------------------------------
const tasksOf = (t: string, instanceId: string) =>
  stack.inTenant(
    t,
    (tx) =>
      tx.$queryRaw<
        {
          id: string;
          node_id: string;
          activation_no: number;
          assignee_user_id: string | null;
          assignee_queue: string | null;
          status: string;
          decision: string | null;
          decided_by: string | null;
          decided_on_behalf_of: string | null;
          version: number;
          resolution_trace: {
            rule: string;
            result: string;
            candidate?: string;
            delegate?: string;
          }[];
        }[]
      >`SELECT id, node_id, activation_no, assignee_user_id, assignee_queue, status, decision, decided_by,
               decided_on_behalf_of, version, resolution_trace
          FROM app.workflow_tasks WHERE tenant_id = ${t}::uuid AND instance_id = ${instanceId}::uuid
         ORDER BY node_id, activation_no`,
  );
const openTask = async (t: string, instanceId: string, nodeId?: string) => {
  const r = (await tasksOf(t, instanceId)).filter(
    (x) => x.status === 'OPEN' && (!nodeId || x.node_id === nodeId),
  );
  expect(r, 'expected exactly one OPEN task').toHaveLength(1);
  return r[0]!;
};
const timersOf = (t: string, instanceId: string) =>
  stack.inTenant(
    t,
    (tx) =>
      tx.$queryRaw<
        {
          id: string;
          task_id: string | null;
          node_id: string;
          purpose: string;
          status: string;
          secs: number;
        }[]
      >`
        SELECT id, task_id, node_id, purpose, status, extract(epoch FROM (due_at - now()))::float8 AS secs
          FROM app.workflow_timers WHERE tenant_id = ${t}::uuid AND instance_id = ${instanceId}::uuid
         ORDER BY due_at, id`,
  );
const scheduledTimer = async (t: string, instanceId: string, purpose?: string) => {
  const r = (await timersOf(t, instanceId)).filter(
    (x) => x.status === 'SCHEDULED' && (!purpose || x.purpose === purpose),
  );
  expect(r, 'expected exactly one SCHEDULED timer').toHaveLength(1);
  return r[0]!;
};
const instOf = (t: string, id: string) =>
  stack.inTenant(
    t,
    async (tx) =>
      (
        await tx.$queryRaw<
          {
            status: string;
            outcome: string | null;
            active_nodes: string[];
            retry_no: number;
            completed_at: Date | null;
            version_id: string;
          }[]
        >`SELECT status, outcome, active_nodes, retry_no, completed_at, version_id
            FROM app.workflow_instances WHERE tenant_id = ${t}::uuid AND id = ${id}::uuid`
      )[0]!,
  );
const eventsOf = (t: string, instanceId: string) =>
  stack.inTenant(
    t,
    (tx) =>
      tx.$queryRaw<
        {
          kind: string;
          node_id: string | null;
          actor_id: string | null;
          detail: Record<string, unknown>;
        }[]
      >`
        SELECT kind, node_id, actor_id, detail FROM app.workflow_instance_events
         WHERE tenant_id = ${t}::uuid AND instance_id = ${instanceId}::uuid ORDER BY at, id`,
  );
const kinds = async (t: string, instanceId: string) =>
  (await eventsOf(t, instanceId)).map((e) => e.kind);

interface Users {
  R: string;
  A1: string;
  A2: string;
  D: string;
  H: string;
  TAD: string;
}
let U: Users;
let rolesA: { hr: string; ta: string };

beforeAll(async () => {
  stack = await startStack();
  U = {
    R: await seedUser(stack, TA),
    A1: await seedUser(stack, TA),
    A2: await seedUser(stack, TA),
    D: await seedUser(stack, TA),
    H: await seedUser(stack, TA),
    TAD: await seedUser(stack, TA),
  };
  rolesA = {
    hr: await ensureRole(stack, TA, 'HR_ADMIN'),
    ta: await ensureRole(stack, TA, 'TENANT_ADMIN'),
  };
  await assignRole(stack, TA, U.H, rolesA.hr);
  await assignRole(stack, TA, U.TAD, rolesA.ta);
}, 240_000);
afterAll(async () => {
  await stack?.stop();
});

async function setup(g: unknown, h = harness()) {
  const key = nextKey();
  await publishGraph(stack, TA, key, g);
  const subjectId = newUuid();
  const start = (requester = U.R, context: Record<string, unknown> = {}, subject = subjectId) =>
    stack.inTenant(TA, (tx) =>
      h.rt.start(tx, ctxOf(TA), {
        definitionKey: key,
        subjectType: 'leave_request',
        subjectId: subject,
        requesterUserId: requester,
        context,
      }),
    );
  const decide = (
    taskId: string,
    actor: string,
    decision: 'APPROVE' | 'REJECT',
    expectedVersion = 1,
    stepUp = false,
    comment?: string,
  ) =>
    stack.inTenant(TA, (tx) =>
      h.rt.decide(tx, ctxOf(TA), {
        taskId,
        actorUserId: actor,
        decision,
        expectedVersion,
        stepUpSatisfied: stepUp,
        ...(comment !== undefined ? { comment } : {}),
      }),
    );
  const fire = (timerId: string, tenant = TA) =>
    stack.inTenant(tenant, (tx) => h.rt.fireTimer(tx, ctxOf(tenant), timerId));
  return { ...h, key, subjectId, start, decide, fire };
}

describe('WF-01 start / WF-03 decide: happy path and events', () => {
  it('starts, creates one OPEN task for the USER approver, emits EVT-014/015, and completes on APPROVE (EVT-016/018)', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    const s = await w.start();
    expect(s).toMatchObject({ status: 'WAITING', outcome: null });
    const t = await openTask(TA, s.instanceId);
    expect(t).toMatchObject({
      assignee_user_id: U.A1,
      assignee_queue: null,
      activation_no: 1,
      version: 1,
      node_id: 'a1',
    });
    expect(t.resolution_trace).toEqual([{ rule: 'PRIMARY', candidate: U.A1, result: 'SELECTED' }]);
    const types = w.cap.events.map((e) => e.eventType);
    expect(types).toEqual(['workflow.instance.started', 'workflow.task.created']);
    expect(w.cap.events[0]).toMatchObject({
      aggregateType: 'workflow_instance',
      aggregateId: s.instanceId,
      eventVersion: 1,
    });
    expect(w.cap.events[1]!.payload).toMatchObject({
      taskId: t.id,
      instanceId: s.instanceId,
      assigneeUserId: U.A1,
      subjectType: 'leave_request',
      summaryKey: `${w.key}.a1`,
      dueAt: null,
    });

    const d = await w.decide(t.id, U.A1, 'APPROVE', t.version, false, 'ok');
    expect(d).toMatchObject({ status: 'COMPLETED', outcome: 'APPROVED' });
    const after = await tasksOf(TA, s.instanceId);
    expect(after[0]).toMatchObject({
      status: 'DECIDED',
      decision: 'APPROVE',
      decided_by: U.A1,
      decided_on_behalf_of: null,
      version: 2,
    });
    const inst = await instOf(TA, s.instanceId);
    expect(inst).toMatchObject({ status: 'COMPLETED', outcome: 'APPROVED', active_nodes: [] });
    expect(inst.completed_at).not.toBeNull();
    const evs = w.cap.events.map((e) => e.eventType);
    expect(evs).toContain('workflow.task.completed');
    expect(w.cap.events.at(-1)).toMatchObject({
      eventType: 'workflow.instance.completed',
      payload: { instanceId: s.instanceId, outcome: 'APPROVED', subjectId: w.subjectId },
    });
    expect(await kinds(TA, s.instanceId)).toEqual(
      expect.arrayContaining([
        'STARTED',
        'NODE_ACTIVATED',
        'APPROVER_RESOLVED',
        'DECIDED',
        'COMPLETED',
      ]),
    );
  });

  it('REJECT follows the REJECT edge to a REJECTED outcome', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    const s = await w.start();
    const d = await w.decide((await openTask(TA, s.instanceId)).id, U.A1, 'REJECT');
    expect(d).toMatchObject({ status: 'COMPLETED', outcome: 'REJECTED' });
  });

  it('slaHours sets due_at, arms one SLA timer and schedules it post-commit', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1), { slaHours: 2 }));
    const s = await w.start();
    const t = await openTask(TA, s.instanceId);
    const timer = await scheduledTimer(TA, s.instanceId, 'SLA');
    expect(timer.task_id).toBe(t.id);
    expect(timer.secs).toBeGreaterThan(2 * 3600 - 30);
    expect(timer.secs).toBeLessThanOrEqual(2 * 3600);
    expect(w.cap.scheduled).toHaveLength(1);
    expect(w.cap.scheduled[0]).toMatchObject({ tenantId: TA, id: timer.id });
    expect(w.cap.events[1]!.payload.dueAt).toEqual(expect.any(String));
  });

  it('timeline order: STARTED first and COMPLETED last for every instance (instance events share a tx timestamp)', async () => {
    // Events of one transaction share `at = now()`; the timeline sorts by (at, id) and the ids are random
    // within a millisecond, so the order must come from a monotonic id or a sequence. Repeated to catch flakiness.
    const bad: string[][] = [];
    for (let i = 0; i < 25; i++) {
      const w = await setup(simpleApprovalGraph(user(U.A1)));
      const s = await w.start();
      await w.decide((await openTask(TA, s.instanceId)).id, U.A1, 'APPROVE');
      const k = await kinds(TA, s.instanceId);
      if (k[0] !== 'STARTED' || k.at(-1) !== 'COMPLETED') bad.push(k);
    }
    expect(bad, `timelines out of order: ${JSON.stringify(bad[0])}`).toEqual([]);
  });
});

describe('WF-01 start negatives and idempotency', () => {
  it('no published version -> NO_PUBLISHED_VERSION', async () => {
    const h = harness();
    expect(
      await codeOf(
        stack.inTenant(TA, (tx) =>
          h.rt.start(tx, ctxOf(TA), {
            definitionKey: 'custom.nonexistent',
            subjectType: 's',
            subjectId: newUuid(),
            requesterUserId: U.R,
          }),
        ),
      ),
    ).toBe('NO_PUBLISHED_VERSION');
  });

  it('a second open instance for the same subject+definition -> ALREADY_OPEN; allowed again once terminal', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    const s = await w.start();
    expect(await codeOf(w.start())).toBe('ALREADY_OPEN');
    await w.decide((await openTask(TA, s.instanceId)).id, U.A1, 'APPROVE');
    expect(await codeOf(w.start())).toBe('NO_THROW');
  });

  it('concurrent starts for one subject: exactly one wins', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    const r = await Promise.allSettled([w.start(), w.start(), w.start()]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    for (const x of r)
      if (x.status === 'rejected') expect((x.reason as WorkflowError).code).toBe('ALREADY_OPEN');
  });

  it('failed start leaves no partial state and schedules no timer (post-commit hooks never run on rollback)', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1), { slaHours: 1 }));
    const boom = new Error('boom');
    await expect(
      stack.inTenant(TA, async (tx) => {
        await w.rt.start(tx, ctxOf(TA), {
          definitionKey: w.key,
          subjectType: 'leave_request',
          subjectId: w.subjectId,
          requesterUserId: U.R,
        });
        throw boom;
      }),
    ).rejects.toBe(boom);
    expect(w.cap.scheduled).toEqual([]);
    expect(await codeOf(w.start())).toBe('NO_THROW'); // subject not blocked
  });

  it('a timer-scheduling failure after commit is non-fatal and reported to onScheduleError', async () => {
    const w = await setup(
      simpleApprovalGraph(user(U.A1), { slaHours: 1 }),
      harness({ failSchedule: true }),
    );
    const s = await w.start();
    expect(s.status).toBe('WAITING');
    expect(w.cap.scheduleErrors).toHaveLength(1);
    expect(await scheduledTimer(TA, s.instanceId, 'SLA')).toBeTruthy(); // durable row remains for JOB-012
  });
});

describe('WF-03 decide: authorization, SoD, step-up, optimistic concurrency, idempotency', () => {
  it('unknown task -> NOT_FOUND', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    expect(await codeOf(w.decide(newUuid(), U.A1, 'APPROVE'))).toBe('NOT_FOUND');
  });

  it('a stranger is FORBIDDEN_ACTOR and the task stays OPEN', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    const s = await w.start();
    const t = await openTask(TA, s.instanceId);
    expect(await codeOf(w.decide(t.id, U.A2, 'APPROVE'))).toBe('FORBIDDEN_ACTOR');
    expect((await openTask(TA, s.instanceId)).id).toBe(t.id);
  });

  it('wrong expectedVersion -> STALE_VERSION', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    const s = await w.start();
    const t = await openTask(TA, s.instanceId);
    expect(await codeOf(w.decide(t.id, U.A1, 'APPROVE', 7))).toBe('STALE_VERSION');
  });

  it('deciding a decided task again -> INVALID_STATE (no double effect)', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    const s = await w.start();
    const t = await openTask(TA, s.instanceId);
    await w.decide(t.id, U.A1, 'APPROVE');
    expect(await codeOf(w.decide(t.id, U.A1, 'REJECT'))).toBe('INVALID_STATE');
    expect(w.cap.events.filter((e) => e.eventType === 'workflow.instance.completed')).toHaveLength(
      1,
    );
  });

  it('concurrent decisions on one task: exactly one succeeds', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    const s = await w.start();
    const t = await openTask(TA, s.instanceId);
    const r = await Promise.allSettled([
      w.decide(t.id, U.A1, 'APPROVE'),
      w.decide(t.id, U.A1, 'REJECT'),
    ]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const lost = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
    expect(['INVALID_STATE', 'STALE_VERSION']).toContain((lost.reason as WorkflowError).code);
    expect((await tasksOf(TA, s.instanceId))[0]!.version).toBe(2);
  });

  it('comment of 2000 chars is accepted, 2001 -> INVALID_REQUEST (task stays OPEN)', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    const s = await w.start();
    const t = await openTask(TA, s.instanceId);
    expect(await codeOf(w.decide(t.id, U.A1, 'APPROVE', 1, false, 'x'.repeat(2001)))).toBe(
      'INVALID_REQUEST',
    );
    expect(await codeOf(w.decide(t.id, U.A1, 'APPROVE', 1, false, 'x'.repeat(2000)))).toBe(
      'NO_THROW',
    );
  });

  it('step-up: requiresStepUp node rejects without step-up (STEP_UP_REQUIRED) and accepts with it', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1), { requiresStepUp: true }));
    const s = await w.start();
    const t = await openTask(TA, s.instanceId);
    expect(await codeOf(w.decide(t.id, U.A1, 'APPROVE', 1, false))).toBe('STEP_UP_REQUIRED');
    expect((await openTask(TA, s.instanceId)).status).toBe('OPEN');
    expect((await w.decide(t.id, U.A1, 'APPROVE', 1, true)).outcome).toBe('APPROVED');
  });

  it('a node without requiresStepUp ignores stepUpSatisfied=false', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    const s = await w.start();
    expect(
      (await w.decide((await openTask(TA, s.instanceId)).id, U.A1, 'APPROVE', 1, false)).outcome,
    ).toBe('APPROVED');
  });

  it('SoD: the requester is never assigned (USER rule naming the requester falls back to the HR queue with a REQUESTER trace)', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A2)));
    const s = await w.start(U.A2);
    const t = await openTask(TA, s.instanceId);
    expect(t.assignee_user_id).toBeNull();
    expect(t.assignee_queue).toBe('HR');
    expect(t.resolution_trace[0]).toMatchObject({
      rule: 'PRIMARY',
      candidate: U.A2,
      result: 'REQUESTER',
    });
    expect(t.resolution_trace.at(-1)).toMatchObject({ rule: 'HR_QUEUE', result: 'SELECTED' });
  });

  it('SoD: a requester who is a member of the HR queue cannot decide their own request (SOD_VIOLATION)', async () => {
    const hrRequester = await seedUser(stack, TA);
    await assignRole(stack, TA, hrRequester, rolesA.hr);
    const w = await setup(simpleApprovalGraph(queue('HR')));
    const s = await w.start(hrRequester);
    const t = await openTask(TA, s.instanceId);
    expect(await codeOf(w.decide(t.id, hrRequester, 'APPROVE'))).toBe('SOD_VIOLATION');
    // a different HR member can
    expect((await w.decide(t.id, U.H, 'APPROVE')).outcome).toBe('APPROVED');
  });

  it('SoD: a requester acting as delegate of the assignee is blocked (SOD_VIOLATION)', async () => {
    const x = await seedUser(stack, TA);
    const reqAsDelegate = await seedUser(stack, TA);
    const w = await setup(simpleApprovalGraph(user(x)));
    await stack.inTenant(TA, (tx) =>
      new DelegationService(new SqlApproverDirectory()).create(tx, TA, {
        delegatorUserId: x,
        delegateUserId: reqAsDelegate,
        startsAt: new Date(Date.now() - 60_000),
        endsAt: new Date(Date.now() + 3_600_000),
      }),
    );
    const s = await w.start(reqAsDelegate);
    const t = await openTask(TA, s.instanceId);
    expect(t.assignee_user_id).toBe(x);
    expect(await codeOf(w.decide(t.id, reqAsDelegate, 'APPROVE'))).toBe('SOD_VIOLATION');
  });

  it('distinctFromPrevious: the same user cannot decide two consecutive nodes', async () => {
    const g = graph(
      'a1',
      [
        gApproval('a1', queue('HR')),
        gApproval('a2', queue('HR'), { distinctFromPrevious: true }),
        gEnd('ok', 'APPROVED'),
        gEnd('no', 'REJECTED'),
      ],
      [
        { from: 'a1', to: 'a2', when: 'APPROVE' },
        { from: 'a1', to: 'no', when: 'REJECT' },
        { from: 'a2', to: 'ok', when: 'APPROVE' },
        { from: 'a2', to: 'no', when: 'REJECT' },
      ],
    );
    const h2 = await seedUser(stack, TA);
    await assignRole(stack, TA, h2, rolesA.hr);
    const w = await setup(g);
    const s = await w.start();
    await w.decide((await openTask(TA, s.instanceId, 'a1')).id, U.H, 'APPROVE');
    const t2 = await openTask(TA, s.instanceId, 'a2');
    expect(await codeOf(w.decide(t2.id, U.H, 'APPROVE'))).toBe('SOD_VIOLATION');
    expect((await w.decide(t2.id, h2, 'APPROVE')).outcome).toBe('APPROVED');
  });
});

describe('API-053 delegation at decision time', () => {
  const mkDelegation = (
    delegator: string,
    delegate: string,
    o: { startsOffsetMs?: number; endsOffsetMs?: number; keys?: string[]; status?: string } = {},
  ) =>
    stack.inTenant(TA, async (tx) => {
      await tx.$executeRaw`
        INSERT INTO app.delegations (tenant_id, id, delegator_user_id, delegate_user_id, definition_keys, starts_at, ends_at, status)
        VALUES (${TA}::uuid, ${newUuid()}::uuid, ${delegator}::uuid, ${delegate}::uuid, ${o.keys ?? null}::text[],
                now() + (${o.startsOffsetMs ?? -3_600_000}::int * interval '1 millisecond'),
                now() + (${o.endsOffsetMs ?? 3_600_000}::int * interval '1 millisecond'), ${o.status ?? 'ACTIVE'})`;
    });

  it('an active delegate decides: decided_by = delegate, decided_on_behalf_of = delegator, EVT-016 carries onBehalfOf', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    await mkDelegation(U.A1, U.D);
    const s = await w.start();
    const t = await openTask(TA, s.instanceId);
    await w.decide(t.id, U.D, 'APPROVE');
    expect((await tasksOf(TA, s.instanceId))[0]).toMatchObject({
      decided_by: U.D,
      decided_on_behalf_of: U.A1,
    });
    expect(
      w.cap.events.find((e) => e.eventType === 'workflow.task.completed')!.payload,
    ).toMatchObject({ decidedBy: U.D, onBehalfOf: U.A1 });
  });

  it.each([
    ['revoked', { status: 'REVOKED' }],
    ['expired window', { startsOffsetMs: -7_200_000, endsOffsetMs: -3_600_000 }],
    ['future window', { startsOffsetMs: 3_600_000, endsOffsetMs: 7_200_000 }],
    ['other definition only', { keys: ['custom.something_else'] }],
  ])('a %s delegation does not authorise the delegate (FORBIDDEN_ACTOR)', async (_l, o) => {
    const delegate = await seedUser(stack, TA);
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    await mkDelegation(U.A1, delegate, o);
    const s = await w.start();
    expect(await codeOf(w.decide((await openTask(TA, s.instanceId)).id, delegate, 'APPROVE'))).toBe(
      'FORBIDDEN_ACTOR',
    );
  });

  it('a delegation scoped to this definition key authorises', async () => {
    const delegate = await seedUser(stack, TA);
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    await mkDelegation(U.A1, delegate, { keys: [w.key] });
    const s = await w.start();
    expect(await codeOf(w.decide((await openTask(TA, s.instanceId)).id, delegate, 'APPROVE'))).toBe(
      'NO_THROW',
    );
  });

  it('delegation never lets a delegate act on a queue task', async () => {
    const delegate = await seedUser(stack, TA);
    await mkDelegation(U.H, delegate);
    const w = await setup(simpleApprovalGraph(queue('HR')));
    const s = await w.start();
    expect(await codeOf(w.decide((await openTask(TA, s.instanceId)).id, delegate, 'APPROVE'))).toBe(
      'FORBIDDEN_ACTOR',
    );
  });
});

describe('TEST-033 approver fallback chain (SqlApproverDirectory)', () => {
  it('ROLE_IN_SCOPE: skips a deactivated holder and picks the next ACTIVE one (deterministic order)', async () => {
    const t = newUuid();
    const role = await ensureRole(stack, t, 'HR_ADMIN');
    const dead = await seedUser(stack, t, 'DEACTIVATED');
    const live = await seedUser(stack, t);
    const req = await seedUser(stack, t);
    await assignRole(stack, t, dead, role);
    await assignRole(stack, t, live, role);
    const h = harness();
    const key = nextKey();
    await publishGraph(
      stack,
      t,
      key,
      simpleApprovalGraph({ rule: 'ROLE_IN_SCOPE', roleCode: 'HR_ADMIN', scopeFrom: 'TENANT' }),
    );
    const s = await stack.inTenant(t, (tx) =>
      h.rt.start(tx, ctxOf(t), {
        definitionKey: key,
        subjectType: 'x',
        subjectId: newUuid(),
        requesterUserId: req,
      }),
    );
    const task = (await tasksOf(t, s.instanceId))[0]!;
    expect(task.assignee_user_id).toBe(live);
    // holders are tried in id order and resolution stops at the first eligible one: the trace is the prefix of
    // [dead, live] (sorted by id) up to and including `live`
    const ordered = [dead, live].sort();
    const expected = ordered
      .slice(0, ordered.indexOf(live) + 1)
      .map((u) => `${u}:${u === live ? 'SELECTED' : 'INACTIVE'}`);
    expect(task.resolution_trace.map((x) => `${x.candidate}:${x.result}`)).toEqual(expected);
  });

  it('deactivated primary -> no delegation/manager -> HR queue, with full trace and an EVT-017 APPROVER_UNAVAILABLE', async () => {
    const dead = await seedUser(stack, TA, 'DEACTIVATED');
    const w = await setup(simpleApprovalGraph(user(dead)));
    const s = await w.start();
    const t = await openTask(TA, s.instanceId);
    expect(t).toMatchObject({ assignee_user_id: null, assignee_queue: 'HR' });
    expect(t.resolution_trace).toEqual([
      { rule: 'PRIMARY', candidate: dead, result: 'INACTIVE' },
      { rule: 'MANAGERS_MANAGER', result: 'NONE' },
      { rule: 'HR_QUEUE', result: 'SELECTED' },
    ]);
    const esc = w.cap.events.find((e) => e.eventType === 'workflow.task.escalated')!;
    expect(esc.payload).toMatchObject({
      reason: 'APPROVER_UNAVAILABLE',
      taskId: t.id,
      newQueue: 'HR',
    });
    expect(await kinds(TA, s.instanceId)).toContain('APPROVER_RESOLVED');
  });

  it('SUSPENDED / INVITED primary also fall back to the HR queue', async () => {
    for (const st of ['SUSPENDED', 'INVITED'] as const) {
      const u = await seedUser(stack, TA, st);
      const w = await setup(simpleApprovalGraph(user(u)));
      const s = await w.start();
      expect((await openTask(TA, s.instanceId)).assignee_queue).toBe('HR');
    }
  });

  it('primary on leave (AvailabilityPort) with an active delegation -> task goes to the delegate (DELEGATE trace)', async () => {
    const primary = await seedUser(stack, TA);
    const delegate = await seedUser(stack, TA);
    await stack.inTenant(TA, (tx) =>
      new DelegationService(new SqlApproverDirectory()).create(tx, TA, {
        delegatorUserId: primary,
        delegateUserId: delegate,
        startsAt: new Date(Date.now() - 60_000),
        endsAt: new Date(Date.now() + 3_600_000),
      }),
    );
    const w = await setup(
      simpleApprovalGraph(user(primary)),
      harness({ availability: { isAvailable: async (_tx, u) => u !== primary } }),
    );
    const s = await w.start();
    const t = await openTask(TA, s.instanceId);
    expect(t.assignee_user_id).toBe(delegate);
    expect(t.resolution_trace).toEqual([
      { rule: 'PRIMARY', candidate: primary, result: 'ON_LEAVE' },
      { rule: 'DELEGATE', candidate: primary, delegate, result: 'SELECTED' },
    ]);
  });
});

describe('WF-04 / JOB-011 timers', () => {
  it('AUTO_APPROVE: firing the SLA timer decides as the system actor (nil UUID) and completes the instance', async () => {
    const w = await setup(
      simpleApprovalGraph(user(U.A1), { slaHours: 1, onTimeout: 'AUTO_APPROVE' }),
    );
    const s = await w.start();
    const timer = await scheduledTimer(TA, s.instanceId, 'SLA');
    expect(await w.fire(timer.id)).toBe('FIRED');
    expect(await instOf(TA, s.instanceId)).toMatchObject({
      status: 'COMPLETED',
      outcome: 'APPROVED',
    });
    const t = (await tasksOf(TA, s.instanceId))[0]!;
    expect(t).toMatchObject({ status: 'DECIDED', decision: 'APPROVE', decided_by: NIL });
    const ev = (await eventsOf(TA, s.instanceId)).find((e) => e.kind === 'DECIDED')!;
    expect(ev.detail).toMatchObject({ auto: true, decision: 'APPROVE' });
    expect(await kinds(TA, s.instanceId)).toContain('TIMER_FIRED');
  });

  it('AUTO_REJECT: REJECT outcome', async () => {
    const w = await setup(
      simpleApprovalGraph(user(U.A1), { slaHours: 1, onTimeout: 'AUTO_REJECT' }),
    );
    const s = await w.start();
    await w.fire((await scheduledTimer(TA, s.instanceId, 'SLA')).id);
    expect(await instOf(TA, s.instanceId)).toMatchObject({
      status: 'COMPLETED',
      outcome: 'REJECTED',
    });
  });

  it('a timer fires exactly once: second fire / unknown id / cancelled timer are SKIPPED (idempotent, JOB-011 status predicate)', async () => {
    const w = await setup(
      simpleApprovalGraph(user(U.A1), { slaHours: 1, onTimeout: 'AUTO_APPROVE' }),
    );
    const s = await w.start();
    const timer = await scheduledTimer(TA, s.instanceId, 'SLA');
    expect(await w.fire(timer.id)).toBe('FIRED');
    expect(await w.fire(timer.id)).toBe('SKIPPED');
    expect(await w.fire(newUuid())).toBe('SKIPPED');
    expect(w.cap.events.filter((e) => e.eventType === 'workflow.instance.completed')).toHaveLength(
      1,
    );
  });

  it('concurrent fires of one timer: exactly one FIRED', async () => {
    const w = await setup(
      simpleApprovalGraph(user(U.A1), { slaHours: 1, onTimeout: 'AUTO_APPROVE' }),
    );
    const s = await w.start();
    const timer = await scheduledTimer(TA, s.instanceId, 'SLA');
    const r = await Promise.all([w.fire(timer.id), w.fire(timer.id), w.fire(timer.id)]);
    expect(r.filter((x) => x === 'FIRED')).toHaveLength(1);
    expect(await tasksOf(TA, s.instanceId)).toHaveLength(1);
  });

  it('a decision cancels the SLA timer, so a late fire is SKIPPED', async () => {
    const w = await setup(
      simpleApprovalGraph(user(U.A1), { slaHours: 1, onTimeout: 'AUTO_REJECT' }),
    );
    const s = await w.start();
    const timer = await scheduledTimer(TA, s.instanceId, 'SLA');
    await w.decide((await openTask(TA, s.instanceId)).id, U.A1, 'APPROVE');
    expect((await timersOf(TA, s.instanceId))[0]!.status).toBe('CANCELLED');
    expect(await w.fire(timer.id)).toBe('SKIPPED');
    expect(await instOf(TA, s.instanceId)).toMatchObject({ outcome: 'APPROVED' });
  });

  it('onTimeout NONE: the timer fires but the task stays OPEN', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1), { slaHours: 1, onTimeout: 'NONE' }));
    const s = await w.start();
    expect(await w.fire((await scheduledTimer(TA, s.instanceId, 'SLA')).id)).toBe('FIRED');
    expect((await openTask(TA, s.instanceId)).assignee_user_id).toBe(U.A1);
    expect((await instOf(TA, s.instanceId)).status).toBe('WAITING');
  });

  it('ESCALATE chain: user -> HR queue (SLA re-armed) -> TENANT_ADMIN queue (terminal, no new timer); queue members decide', async () => {
    // fresh approver: earlier tests leave active delegations for the shared U.A1, which the fallback chain would pick
    const a1 = await seedUser(stack, TA);
    const w = await setup(simpleApprovalGraph(user(a1), { slaHours: 1, onTimeout: 'ESCALATE' }));
    const s = await w.start();
    const t1 = await openTask(TA, s.instanceId);
    await w.fire((await scheduledTimer(TA, s.instanceId, 'SLA')).id);
    expect((await tasksOf(TA, s.instanceId)).find((t) => t.id === t1.id)!.status).toBe('ESCALATED');
    const t2 = await openTask(TA, s.instanceId);
    expect(t2).toMatchObject({ activation_no: 2, assignee_queue: 'HR', assignee_user_id: null });
    const esc = w.cap.events.filter((e) => e.eventType === 'workflow.task.escalated').at(-1)!;
    expect(esc.payload).toMatchObject({ reason: 'SLA', taskId: t1.id, newQueue: 'HR' });
    // old SLA timer cancelled, new one armed and scheduled post-commit
    const timer2 = await scheduledTimer(TA, s.instanceId, 'SLA');
    expect(timer2.task_id).toBe(t2.id);
    expect(w.cap.scheduled.map((x) => x.id)).toContain(timer2.id);
    // the escalated task can no longer be decided
    expect(await codeOf(w.decide(t1.id, a1, 'APPROVE', t1.version + 1))).toBe('INVALID_STATE');

    await w.fire(timer2.id);
    const t3 = await openTask(TA, s.instanceId);
    expect(t3).toMatchObject({ activation_no: 3, assignee_queue: 'TENANT_ADMIN' });
    expect((await timersOf(TA, s.instanceId)).filter((x) => x.status === 'SCHEDULED')).toEqual([]);
    // HR member is no longer authorised; a TENANT_ADMIN member is
    expect(await codeOf(w.decide(t3.id, U.H, 'APPROVE', t3.version))).toBe('FORBIDDEN_ACTOR');
    expect((await w.decide(t3.id, U.TAD, 'APPROVE', t3.version)).outcome).toBe('APPROVED');
  });

  it('ESCALATE re-resolution excludes the assignee: an active delegation of the escalated user receives the task', async () => {
    const a = await seedUser(stack, TA);
    const del = await seedUser(stack, TA);
    await stack.inTenant(TA, (tx) =>
      new DelegationService(new SqlApproverDirectory()).create(tx, TA, {
        delegatorUserId: a,
        delegateUserId: del,
        startsAt: new Date(Date.now() - 60_000),
        endsAt: new Date(Date.now() + 3_600_000),
      }),
    );
    const w = await setup(simpleApprovalGraph(user(a), { slaHours: 1 }));
    const s = await w.start();
    await w.fire((await scheduledTimer(TA, s.instanceId, 'SLA')).id);
    const t2 = await openTask(TA, s.instanceId);
    expect(t2.assignee_user_id).toBe(del);
    expect(t2.resolution_trace.map((x) => x.result)).toEqual(['EXCLUDED', 'SELECTED']);
  });

  it('wait_timer: WAITING with a WAIT timer; firing continues to the end node', async () => {
    const g = graph(
      'w',
      [{ id: 'w', type: 'wait_timer', durationHours: 3 }, gEnd('done', 'COMPLETED')],
      [{ from: 'w', to: 'done' }],
    );
    const w = await setup(g);
    const s = await w.start();
    expect(s.status).toBe('WAITING');
    const timer = await scheduledTimer(TA, s.instanceId, 'WAIT');
    expect(timer.secs).toBeGreaterThan(3 * 3600 - 30);
    expect(await w.fire(timer.id)).toBe('FIRED');
    expect(await instOf(TA, s.instanceId)).toMatchObject({
      status: 'COMPLETED',
      outcome: 'COMPLETED',
    });
  });

  it('firing a timer of a cancelled instance is SKIPPED', async () => {
    const w = await setup(
      simpleApprovalGraph(user(U.A1), { slaHours: 1, onTimeout: 'AUTO_APPROVE' }),
    );
    const s = await w.start();
    const timer = await scheduledTimer(TA, s.instanceId, 'SLA');
    await stack.inTenant(TA, (tx) =>
      w.rt.cancel(tx, ctxOf(TA), { instanceId: s.instanceId, actorId: U.R }),
    );
    expect(await w.fire(timer.id)).toBe('SKIPPED');
  });
});

describe('TEST-034 / JOB-012 sweep', () => {
  const ago = (t: string, sql: 'timer' | 'progress', id: string, interval: string) =>
    stack.inTenant(t, (tx) =>
      sql === 'timer'
        ? tx.$executeRaw`UPDATE app.workflow_timers SET due_at = now() - ${interval}::interval WHERE tenant_id = ${t}::uuid AND id = ${id}::uuid`
        : tx.$executeRaw`UPDATE app.workflow_instances SET last_progress_at = now() - ${interval}::interval WHERE tenant_id = ${t}::uuid AND id = ${id}::uuid`,
    );
  const sweep = (t = TA) => stack.inTenant(t, (tx) => harness().rt.sweep(tx, ctxOf(t)));

  it('lists SCHEDULED timers more than 60 s overdue, not fresher ones, not fired ones; the job re-publishes and fires once', async () => {
    const w = await setup(
      simpleApprovalGraph(user(U.A1), { slaHours: 1, onTimeout: 'AUTO_APPROVE' }),
    );
    const s = await w.start();
    const timer = await scheduledTimer(TA, s.instanceId, 'SLA');
    expect((await sweep()).dueTimerIds).not.toContain(timer.id);
    await ago(TA, 'timer', timer.id, '30 seconds');
    expect((await sweep()).dueTimerIds).not.toContain(timer.id);
    await ago(TA, 'timer', timer.id, '2 minutes');
    expect((await sweep()).dueTimerIds).toContain(timer.id);
    // dropped delayed job: the sweeper fires it, once
    expect(await w.fire(timer.id)).toBe('FIRED');
    expect(await w.fire(timer.id)).toBe('SKIPPED');
    expect((await sweep()).dueTimerIds).not.toContain(timer.id);
  });

  it('stuck instances: no progress beyond the largest SLA of the graph (default 72 h without SLA)', async () => {
    const noSla = await setup(simpleApprovalGraph(user(U.A1)));
    const shortSla = await setup(
      simpleApprovalGraph(user(U.A1), { slaHours: 24, onTimeout: 'NONE' }),
    );
    const longSla = await setup(
      simpleApprovalGraph(user(U.A1), { slaHours: 200, onTimeout: 'NONE' }),
    );
    const a = await noSla.start();
    const b = await shortSla.start();
    const c = await longSla.start();
    for (const i of [a, b, c]) await ago(TA, 'progress', i.instanceId, '100 hours');
    let r = await sweep();
    expect(r.stuckInstanceIds).toContain(a.instanceId);
    expect(r.stuckInstanceIds).toContain(b.instanceId);
    expect(r.stuckInstanceIds).not.toContain(c.instanceId);
    await ago(TA, 'progress', a.instanceId, '50 hours');
    r = await sweep();
    expect(r.stuckInstanceIds).not.toContain(a.instanceId);
  });

  it('terminal instances are never stuck; the sweep is tenant-scoped', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    const s = await w.start();
    await w.decide((await openTask(TA, s.instanceId)).id, U.A1, 'APPROVE');
    await ago(TA, 'progress', s.instanceId, '500 hours');
    expect((await sweep()).stuckInstanceIds).not.toContain(s.instanceId);
    const w2 = await setup(simpleApprovalGraph(user(U.A1)));
    const s2 = await w2.start();
    await ago(TA, 'progress', s2.instanceId, '500 hours');
    expect((await sweep(TB)).stuckInstanceIds).toEqual([]);
  });
});

describe('WF-06 cancel', () => {
  it('cancels the instance, its open tasks and timers, emits EVT-018 CANCELLED; a second cancel is INVALID_STATE', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1), { slaHours: 1 }));
    const s = await w.start();
    const r = await stack.inTenant(TA, (tx) =>
      w.rt.cancel(tx, ctxOf(TA), { instanceId: s.instanceId, actorId: U.R, reason: 'withdrawn' }),
    );
    expect(r).toMatchObject({ status: 'CANCELLED', outcome: 'CANCELLED' });
    expect((await tasksOf(TA, s.instanceId))[0]!.status).toBe('CANCELLED');
    expect((await timersOf(TA, s.instanceId))[0]!.status).toBe('CANCELLED');
    expect(await instOf(TA, s.instanceId)).toMatchObject({
      status: 'CANCELLED',
      outcome: 'CANCELLED',
    });
    expect(w.cap.events.at(-1)).toMatchObject({
      eventType: 'workflow.instance.completed',
      payload: { outcome: 'CANCELLED' },
    });
    const cancelled = (await eventsOf(TA, s.instanceId)).find((e) => e.kind === 'CANCELLED')!;
    expect(cancelled).toMatchObject({ actor_id: U.R, detail: { reason: 'withdrawn' } });
    expect(
      await codeOf(
        stack.inTenant(TA, (tx) =>
          w.rt.cancel(tx, ctxOf(TA), { instanceId: s.instanceId, actorId: U.R }),
        ),
      ),
    ).toBe('INVALID_STATE');
    expect(await codeOf(w.decide(newUuid(), U.A1, 'APPROVE'))).toBe('NOT_FOUND');
  });

  it('a task of a cancelled instance cannot be decided (INVALID_STATE)', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    const s = await w.start();
    const t = await openTask(TA, s.instanceId);
    await stack.inTenant(TA, (tx) =>
      w.rt.cancel(tx, ctxOf(TA), { instanceId: s.instanceId, actorId: U.R }),
    );
    expect(await codeOf(w.decide(t.id, U.A1, 'APPROVE', t.version + 1))).toBe('INVALID_STATE');
    expect(await codeOf(w.decide(t.id, U.A1, 'APPROVE', t.version))).toBe('INVALID_STATE');
  });

  it('cancel of an unknown instance -> NOT_FOUND', async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    expect(
      await codeOf(
        stack.inTenant(TA, (tx) =>
          w.rt.cancel(tx, ctxOf(TA), { instanceId: newUuid(), actorId: U.R }),
        ),
      ),
    ).toBe('NOT_FOUND');
  });
});

describe('graph nodes: condition, notify, action, parallel / join', () => {
  const condGraph = (expression: string) =>
    graph(
      'c1',
      [
        { id: 'c1', type: 'condition', language: 'JSONLOGIC', expression },
        gApproval('a1', user(U.A1)),
        gEnd('ok', 'APPROVED'),
        gEnd('no', 'REJECTED'),
        gEnd('done', 'COMPLETED'),
      ],
      [
        { from: 'c1', to: 'a1', when: 'TRUE' },
        { from: 'c1', to: 'done', when: 'FALSE' },
        { from: 'a1', to: 'ok', when: 'APPROVE' },
        { from: 'a1', to: 'no', when: 'REJECT' },
      ],
    );
  const gt3 = JSON.stringify({ '>': [{ var: 'days' }, 3] });

  it('condition TRUE routes to the approval, FALSE to the end (context persisted)', async () => {
    const w = await setup(condGraph(gt3));
    const hi = await w.start(U.R, { days: 5 });
    expect(hi.status).toBe('WAITING');
    const lo = await setup(condGraph(gt3));
    const l = await lo.start(U.R, { days: 1 });
    expect(l).toMatchObject({ status: 'COMPLETED', outcome: 'COMPLETED' });
    const node = (await eventsOf(TA, l.instanceId)).find(
      (e) => e.kind === 'NODE_ACTIVATED' && e.node_id === 'c1',
    )!;
    expect(node.detail).toEqual({ result: false });
  });

  it('a condition that fails to evaluate FAILS the instance (CONDITION_ERROR), closing open work', async () => {
    const w = await setup(condGraph(JSON.stringify({ map: [] }))); // forbidden operator smuggled past publish
    const s = await w.start();
    expect(s).toMatchObject({ status: 'FAILED', outcome: 'FAILED' });
    const f = (await eventsOf(TA, s.instanceId)).find((e) => e.kind === 'ACTION_FAILED')!;
    expect(f).toMatchObject({ node_id: 'c1', detail: { error: 'CONDITION_ERROR' } });
    expect(w.cap.events.at(-1)).toMatchObject({
      eventType: 'workflow.instance.completed',
      payload: { outcome: 'FAILED' },
    });
    // FAILED blocks a new instance for the subject until retried
    expect(await codeOf(w.start())).toBe('ALREADY_OPEN');
  });

  it('notify REQUESTER / LAST_APPROVER / QUEUE_HR call the notifier in the same tx with stable dedupe keys', async () => {
    const g = graph(
      'n1',
      [
        { id: 'n1', type: 'notify', templateKey: 'wf.started', to: 'REQUESTER' },
        { id: 'n2', type: 'notify', templateKey: 'wf.hr', to: 'QUEUE_HR' },
        gApproval('a1', user(U.A1)),
        { id: 'n3', type: 'notify', templateKey: 'wf.done', to: 'LAST_APPROVER' },
        gEnd('ok', 'APPROVED'),
        gEnd('no', 'REJECTED'),
      ],
      [
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'a1' },
        { from: 'a1', to: 'n3', when: 'APPROVE' },
        { from: 'a1', to: 'no', when: 'REJECT' },
        { from: 'n3', to: 'ok' },
      ],
    );
    const w = await setup(g);
    const s = await w.start();
    // the HR queue is shared by every test of this tenant: expect exactly its current members, in directory order
    const hrMembers = await stack.inTenant(TA, (tx) =>
      new SqlApproverDirectory().queueMembers(tx, 'HR'),
    );
    expect(hrMembers).toContain(U.H);
    expect(w.cap.notes.map((n) => [n.templateKey, n.recipientUserId])).toEqual([
      ['wf.started', U.R],
      ...hrMembers.map((m) => ['wf.hr', m]),
    ]);
    expect(w.cap.notes[0]!.dedupeKey).toBe(`wf:${s.instanceId}:n1:0:${U.R}`);
    expect(w.cap.notes[0]!.variables).toMatchObject({
      instanceId: s.instanceId,
      subjectId: w.subjectId,
    });
    expect(w.cap.notes.every((n) => n.tenantId === TA)).toBe(true);
    await w.decide((await openTask(TA, s.instanceId)).id, U.A1, 'APPROVE');
    expect(w.cap.notes.at(-1)).toMatchObject({ templateKey: 'wf.done', recipientUserId: U.A1 });
  });

  it('action: runs the registered handler with params and instance context, then continues', async () => {
    const g = graph(
      'x',
      [
        { id: 'x', type: 'action', handler: 'test.do_it', params: { k: 'v' } },
        gEnd('done', 'COMPLETED'),
      ],
      [{ from: 'x', to: 'done' }],
    );
    const w = await setup(g);
    const seen: unknown[] = [];
    w.actions.register('test.do_it', async (_tx, input) => {
      seen.push(input);
    });
    const s = await w.start(U.R, { a: 1 });
    expect(s).toMatchObject({ status: 'COMPLETED', outcome: 'COMPLETED' });
    expect(seen).toEqual([
      {
        handler: 'test.do_it',
        params: { k: 'v' },
        instance: {
          id: s.instanceId,
          subjectType: 'leave_request',
          subjectId: w.subjectId,
          context: { a: 1 },
        },
      },
    ]);
  });

  it('action failures: 5 s * 2^(n-1) backoff through WAIT timers, 8th failure FAILS (WF-07); WF-08 retry resumes only the failed node', async () => {
    const g = graph(
      'x',
      [{ id: 'x', type: 'action', handler: 'test.flaky', params: {} }, gEnd('done', 'COMPLETED')],
      [{ from: 'x', to: 'done' }],
    );
    const w = await setup(g);
    let healthy = false;
    let calls = 0;
    w.actions.register('test.flaky', async () => {
      calls += 1;
      if (!healthy) throw new Error('downstream 503');
    });
    const s = await w.start();
    expect(s.status).toBe('WAITING');
    const expectedDelays = [5, 10, 20, 40, 80, 160, 320];
    for (let n = 0; n < 7; n++) {
      const timer = await scheduledTimer(TA, s.instanceId, 'WAIT');
      expect(timer.secs, `backoff after failure ${n + 1}`).toBeGreaterThan(expectedDelays[n]! / 2);
      expect(timer.secs).toBeLessThanOrEqual(expectedDelays[n]!);
      expect(timer.secs).toBeGreaterThan(expectedDelays[n]! - 20);
      expect(await w.fire(timer.id)).toBe('FIRED');
    }
    expect(calls).toBe(8);
    expect(await instOf(TA, s.instanceId)).toMatchObject({ status: 'FAILED', outcome: 'FAILED' });
    expect((await timersOf(TA, s.instanceId)).filter((t) => t.status === 'SCHEDULED')).toEqual([]);
    const failures = (await eventsOf(TA, s.instanceId)).filter((e) => e.kind === 'ACTION_FAILED');
    expect(failures.map((f) => f.detail.attempt)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(failures[0]!.detail.error).toBe('Error'); // class name only; message (may hold data) is not stored
    expect(JSON.stringify(failures)).not.toContain('503');
    expect(await codeOf(w.start())).toBe('ALREADY_OPEN');

    // WF-08 with a still-broken handler: the failed node is re-activated with a fresh attempt budget (retryNo 1)
    const r = await stack.inTenant(TA, (tx) =>
      w.rt.retry(tx, ctxOf(TA), { instanceId: s.instanceId, actorId: U.TAD }),
    );
    expect(r.status).toBe('WAITING');
    expect((await instOf(TA, s.instanceId)).retry_no).toBe(1);
    const t = await scheduledTimer(TA, s.instanceId, 'WAIT');
    expect(t.secs).toBeLessThanOrEqual(5);
    healthy = true;
    expect(await w.fire(t.id)).toBe('FIRED');
    expect(await instOf(TA, s.instanceId)).toMatchObject({
      status: 'COMPLETED',
      outcome: 'COMPLETED',
    });
  });

  it('retry: only a FAILED instance can be retried (INVALID_STATE otherwise); healthy handler completes it', async () => {
    const g = graph(
      'x',
      [
        { id: 'x', type: 'action', handler: 'test.flaky_two', params: {} },
        gEnd('done', 'COMPLETED'),
      ],
      [{ from: 'x', to: 'done' }],
    );
    const w = await setup(g);
    let healthy = false;
    w.actions.register('test.flaky_two', async () => {
      if (!healthy) throw new Error('x');
    });
    const s = await w.start();
    expect(
      await codeOf(
        stack.inTenant(TA, (tx) =>
          w.rt.retry(tx, ctxOf(TA), { instanceId: s.instanceId, actorId: U.TAD }),
        ),
      ),
    ).toBe('INVALID_STATE'); // WAITING
    for (let n = 0; n < 7; n++) await w.fire((await scheduledTimer(TA, s.instanceId, 'WAIT')).id);
    expect((await instOf(TA, s.instanceId)).status).toBe('FAILED');
    healthy = true;
    const r = await stack.inTenant(TA, (tx) =>
      w.rt.retry(tx, ctxOf(TA), { instanceId: s.instanceId, actorId: U.TAD }),
    );
    expect(r).toMatchObject({ status: 'COMPLETED', outcome: 'COMPLETED' });
    const inst = await instOf(TA, s.instanceId);
    expect(inst.retry_no).toBe(1);
    expect(await kinds(TA, s.instanceId)).toContain('RETRIED');
    expect(
      await codeOf(
        stack.inTenant(TA, (tx) =>
          w.rt.retry(tx, ctxOf(TA), { instanceId: s.instanceId, actorId: U.TAD }),
        ),
      ),
    ).toBe('INVALID_STATE');
  });

  it('an unregistered action handler is a failure (fail closed), not a silent skip', async () => {
    const g = graph(
      'x',
      [{ id: 'x', type: 'action', handler: 'nobody.home', params: {} }, gEnd('done', 'COMPLETED')],
      [{ from: 'x', to: 'done' }],
    );
    const w = await setup(g);
    const s = await w.start();
    expect(s.status).toBe('WAITING'); // retrying with backoff, not completed
    expect(
      (await eventsOf(TA, s.instanceId)).find((e) => e.kind === 'ACTION_FAILED')!.detail.error,
    ).toBe('UnknownWorkflowActionError');
  });

  const parallel = (mode: 'ALL' | 'ANY') =>
    graph(
      'sp',
      [
        { id: 'sp', type: 'parallel_split' },
        gApproval('a1', user(U.A1)),
        gApproval('a2', user(U.A2)),
        { id: 'j', type: 'join', mode },
        gEnd('done', 'COMPLETED'),
      ],
      [
        { from: 'sp', to: 'a1' },
        { from: 'sp', to: 'a2' },
        { from: 'a1', to: 'j', when: 'APPROVE' },
        { from: 'a1', to: 'j', when: 'REJECT' },
        { from: 'a2', to: 'j', when: 'APPROVE' },
        { from: 'a2', to: 'j', when: 'REJECT' },
        { from: 'j', to: 'done' },
      ],
    );

  it('fixture graphs are structurally valid (so runtime behaviour below is for publishable graphs)', () => {
    for (const mode of ['ALL', 'ANY'] as const)
      expect(validateStructure(WorkflowGraph.parse(parallel(mode)))).toEqual([]);
  });

  it('ALL join waits for both branches', async () => {
    const w = await setup(parallel('ALL'));
    const s = await w.start();
    expect((await tasksOf(TA, s.instanceId)).filter((t) => t.status === 'OPEN')).toHaveLength(2);
    expect((await instOf(TA, s.instanceId)).active_nodes.sort()).toEqual(['a1', 'a2']);
    const first = await w.decide((await openTask(TA, s.instanceId, 'a1')).id, U.A1, 'APPROVE');
    expect(first.status).toBe('WAITING');
    expect((await openTask(TA, s.instanceId, 'a2')).assignee_user_id).toBe(U.A2);
    const second = await w.decide((await openTask(TA, s.instanceId, 'a2')).id, U.A2, 'REJECT');
    expect(second).toMatchObject({ status: 'COMPLETED', outcome: 'COMPLETED' });
  });

  it('ANY join fires on the first arrival and cancels the other open task', async () => {
    const w = await setup(parallel('ANY'));
    const s = await w.start();
    const r = await w.decide((await openTask(TA, s.instanceId, 'a1')).id, U.A1, 'APPROVE');
    expect(r).toMatchObject({ status: 'COMPLETED', outcome: 'COMPLETED' });
    const tasks = await tasksOf(TA, s.instanceId);
    expect(tasks.find((t) => t.node_id === 'a2')!.status).toBe('CANCELLED');
  });
});

describe('TEST-032 version pinning, via the definition service', () => {
  it('publishing v2 while a v1 instance is in flight: the instance continues on v1; new instances use v2', async () => {
    const defs = new WorkflowDefinitionService({
      conditions: new SandboxedConditionEvaluator({ now: () => 0 }), // deterministic clock (PERF-R0-02)
      actions: new InProcessWorkflowActionRegistry(),
    });
    const key = nextKey();
    const def = await stack.inTenant(TA, (tx) =>
      defs.createDefinition(tx, TA, { key, name: 'Pinning', subjectType: 'leave_request' }),
    );
    const v1 = await stack.inTenant(TA, async (tx) => {
      const d = await defs.createDraft(tx, TA, def.id);
      await defs.replaceDraftGraph(tx, TA, d.id, simpleApprovalGraph(user(U.A1)));
      return defs.publish(tx, TA, d.id, U.TAD, [2]);
    });
    expect(v1.status).toBe('PUBLISHED');
    const h = harness();
    const subj = newUuid();
    const startOn = (s: string) =>
      stack.inTenant(TA, (tx) =>
        h.rt.start(tx, ctxOf(TA), {
          definitionKey: key,
          subjectType: 'leave_request',
          subjectId: s,
          requesterUserId: U.R,
        }),
      );
    const inFlight = await startOn(subj);
    expect((await instOf(TA, inFlight.instanceId)).version_id).toBe(v1.id);

    // v2: APPROVE leads to REJECTED (observable difference)
    const v2 = await stack.inTenant(TA, async (tx) => {
      const d = await defs.createDraft(tx, TA, def.id, v1.id);
      await defs.replaceDraftGraph(
        tx,
        TA,
        d.id,
        graph(
          'a1',
          [gApproval('a1', user(U.A1)), gEnd('ok', 'APPROVED'), gEnd('no', 'REJECTED')],
          [
            { from: 'a1', to: 'no', when: 'APPROVE' },
            { from: 'a1', to: 'ok', when: 'REJECT' },
          ],
        ),
      );
      return defs.publish(tx, TA, d.id, U.TAD, [2]);
    });
    expect(v2.versionNo).toBe(2);
    const decide = (inst: string) =>
      openTask(TA, inst).then((t) =>
        stack.inTenant(TA, (tx) =>
          h.rt.decide(tx, ctxOf(TA), {
            taskId: t.id,
            actorUserId: U.A1,
            decision: 'APPROVE',
            expectedVersion: t.version,
            stepUpSatisfied: false,
          }),
        ),
      );
    expect((await decide(inFlight.instanceId)).outcome).toBe('APPROVED'); // v1 semantics
    const fresh = await startOn(newUuid());
    expect((await instOf(TA, fresh.instanceId)).version_id).toBe(v2.id);
    expect((await decide(fresh.instanceId)).outcome).toBe('REJECTED'); // v2 semantics
  });
});

describe('JOB-023 onUserDeactivated', () => {
  it('re-resolves OPEN tasks of a deactivated user (-> HR queue), emits EVT-017 USER_DEACTIVATED; replay is a no-op', async () => {
    const a = await seedUser(stack, TA);
    const w = await setup(simpleApprovalGraph(user(a), { slaHours: 1 }));
    const s = await w.start();
    const t1 = await openTask(TA, s.instanceId);
    await setUserStatus(stack, TA, a, 'DEACTIVATED');
    const moved = await stack.inTenant(TA, (tx) => w.rt.onUserDeactivated(tx, ctxOf(TA), a));
    expect(moved).toBe(1);
    const all = await tasksOf(TA, s.instanceId);
    expect(all.find((t) => t.id === t1.id)!.status).toBe('ESCALATED');
    const t2 = await openTask(TA, s.instanceId);
    expect(t2).toMatchObject({ assignee_queue: 'HR', activation_no: 2 });
    const esc = w.cap.events.filter((e) => e.eventType === 'workflow.task.escalated').at(-1)!;
    expect(esc.payload).toMatchObject({
      reason: 'USER_DEACTIVATED',
      taskId: t1.id,
      newQueue: 'HR',
    });
    // the old SLA timer is cancelled and a new one armed for the new task
    expect((await scheduledTimer(TA, s.instanceId, 'SLA')).task_id).toBe(t2.id);
    expect(await stack.inTenant(TA, (tx) => w.rt.onUserDeactivated(tx, ctxOf(TA), a))).toBe(0);
    // the deactivated user can no longer decide the escalated task
    expect(await codeOf(w.decide(t2.id, a, 'APPROVE', t2.version))).toBe('FORBIDDEN_ACTOR');
  });

  it('a user with no open tasks -> 0; tasks of terminal instances are untouched', async () => {
    const a = await seedUser(stack, TA);
    const w = await setup(simpleApprovalGraph(user(a)));
    const s = await w.start();
    await stack.inTenant(TA, (tx) =>
      w.rt.cancel(tx, ctxOf(TA), { instanceId: s.instanceId, actorId: U.R }),
    );
    await setUserStatus(stack, TA, a, 'DEACTIVATED');
    expect(await stack.inTenant(TA, (tx) => w.rt.onUserDeactivated(tx, ctxOf(TA), a))).toBe(0);
    expect(await stack.inTenant(TA, (tx) => w.rt.onUserDeactivated(tx, ctxOf(TA), newUuid()))).toBe(
      0,
    );
  });

  it("only the deactivated user's tasks move; other users' tasks stay", async () => {
    const a = await seedUser(stack, TA);
    const wa = await setup(simpleApprovalGraph(user(a)));
    const wb = await setup(simpleApprovalGraph(user(U.A2)));
    const sa = await wa.start();
    const sb = await wb.start();
    await setUserStatus(stack, TA, a, 'SUSPENDED');
    expect(await stack.inTenant(TA, (tx) => wa.rt.onUserDeactivated(tx, ctxOf(TA), a))).toBe(1);
    expect((await openTask(TA, sb.instanceId)).assignee_user_id).toBe(U.A2);
    expect((await openTask(TA, sa.instanceId)).assignee_queue).toBe('HR');
  });
});

describe('tenant isolation (RLS) at the runtime', () => {
  it("tenant B cannot decide, cancel, retry or fire timers of tenant A, and cannot start A's definitions", async () => {
    const w = await setup(
      simpleApprovalGraph(user(U.A1), { slaHours: 1, onTimeout: 'AUTO_APPROVE' }),
    );
    const s = await w.start();
    const t = await openTask(TA, s.instanceId);
    const timer = await scheduledTimer(TA, s.instanceId, 'SLA');
    const hb = harness();
    const ctx = ctxOf(TB);
    expect(
      await codeOf(
        stack.inTenant(TB, (tx) =>
          hb.rt.decide(tx, ctx, {
            taskId: t.id,
            actorUserId: U.A1,
            decision: 'APPROVE',
            expectedVersion: 1,
            stepUpSatisfied: true,
          }),
        ),
      ),
    ).toBe('NOT_FOUND');
    expect(
      await codeOf(
        stack.inTenant(TB, (tx) =>
          hb.rt.cancel(tx, ctx, { instanceId: s.instanceId, actorId: U.A1 }),
        ),
      ),
    ).toBe('NOT_FOUND');
    expect(
      await codeOf(
        stack.inTenant(TB, (tx) =>
          hb.rt.retry(tx, ctx, { instanceId: s.instanceId, actorId: U.A1 }),
        ),
      ),
    ).toBe('NOT_FOUND');
    expect(await stack.inTenant(TB, (tx) => hb.rt.fireTimer(tx, ctx, timer.id))).toBe('SKIPPED');
    expect(
      await codeOf(
        stack.inTenant(TB, (tx) =>
          hb.rt.start(tx, ctx, {
            definitionKey: w.key,
            subjectType: 'leave_request',
            subjectId: newUuid(),
            requesterUserId: U.R,
          }),
        ),
      ),
    ).toBe('NO_PUBLISHED_VERSION');
    // A's data untouched
    expect((await openTask(TA, s.instanceId)).id).toBe(t.id);
    expect(await w.fire(timer.id)).toBe('FIRED');
  });

  it("a tenant-A context id passed in a tenant-B transaction cannot read A's rows (tenant predicate + RLS)", async () => {
    const w = await setup(simpleApprovalGraph(user(U.A1)));
    const s = await w.start();
    const seen = await stack.inTenant(
      TB,
      (tx) =>
        tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM app.workflow_instances WHERE id = ${s.instanceId}::uuid`,
    );
    expect(seen).toEqual([]);
  });
});
