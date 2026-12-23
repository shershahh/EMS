// Approver resolution at activation — R0 LLD §11.1 / [BP] §3.3.
//  candidates from the node rule (ROLE_IN_SCOPE / MANAGER / USER / QUEUE); each candidate is skipped when
//  DEACTIVATED/SUSPENDED (not ACTIVE), on leave (AvailabilityPort; R0 always available) or the requester
//  (SoD). Fallback chain: active delegation -> manager's manager -> HR queue. Every step lands in the
//  `resolution_trace` (DB-050) and the caller records an APPROVER_RESOLVED instance event.
//
// [DERIVED, CONF-IMPL candidate]: a task has exactly one assignee (DB-050 CHECK), so with several eligible
// holders the first in the directory's deterministic order is chosen; `excludeUserIds` lets re-resolution
// (JOB-023 / escalation) skip a user. The "manager's manager" step asks the directory for a chain of
// `levels + 1` managers and takes the last; for non-MANAGER rules it asks for the requester's 2nd manager.
import type { WorkflowNode } from '../domain/graph-schema.js';
import type {
  ApproverDirectory,
  AvailabilityPort,
  UserState,
  WorkflowTx,
} from '../ports/runtime.js';

type ApprovalNode = Extract<WorkflowNode, { type: 'approval' }>;

export interface TraceEntry {
  rule: 'PRIMARY' | 'DELEGATE' | 'MANAGERS_MANAGER' | 'HR_QUEUE' | 'QUEUE';
  candidate?: string;
  delegate?: string;
  result: 'SELECTED' | 'INACTIVE' | 'ON_LEAVE' | 'REQUESTER' | 'EXCLUDED' | 'NONE';
}

export interface Resolution {
  assigneeUserId?: string;
  assigneeQueue?: 'HR' | 'TENANT_ADMIN';
  trace: TraceEntry[];
}

export interface ResolveInput {
  definitionKey: string;
  subjectType: string;
  subjectId: string;
  requesterUserId: string;
  context: Record<string, unknown>;
  node: ApprovalNode;
  excludeUserIds?: ReadonlySet<string>;
}

export class ApproverResolver {
  constructor(
    private readonly directory: ApproverDirectory,
    private readonly availability: AvailabilityPort,
    private readonly now: () => Date,
  ) {}

  async resolve(tx: WorkflowTx, tenantId: string, i: ResolveInput): Promise<Resolution> {
    const trace: TraceEntry[] = [];
    const rule = i.node.approver;
    if (rule.rule === 'QUEUE') {
      trace.push({ rule: 'QUEUE', result: 'SELECTED' });
      return { assigneeQueue: rule.queue, trace };
    }
    const candidates =
      rule.rule === 'USER'
        ? [rule.userId]
        : rule.rule === 'MANAGER'
          ? await this.directory.managers(tx, {
              subjectType: i.subjectType,
              subjectId: i.subjectId,
              levels: rule.levels,
            })
          : await this.directory.roleHolders(tx, {
              roleCode: rule.roleCode,
              scopeFrom: rule.scopeFrom,
              subjectType: i.subjectType,
              subjectId: i.subjectId,
              context: i.context,
            });

    const states = await this.directory.userStates(tx, candidates);
    const picked = await this.firstEligible(tx, candidates, states, i, trace, 'PRIMARY');
    if (picked) return { assigneeUserId: picked, trace };

    // Fallback 1: an active delegation of a candidate.
    for (const delegator of candidates) {
      // A deactivated/suspended delegator cannot delegate; the requester's delegation would let the
      // requester approve through a delegate (SoD).
      if (states.get(delegator) !== 'ACTIVE' || delegator === i.requesterUserId) continue;
      const delegates = await this.activeDelegates(tx, tenantId, delegator, i.definitionKey);
      if (delegates.length === 0) continue;
      const dStates = await this.directory.userStates(tx, delegates);
      for (const d of delegates) {
        const verdict = await this.verdict(tx, d, dStates, i);
        trace.push({
          rule: 'DELEGATE',
          candidate: delegator,
          delegate: d,
          result: verdict,
        });
        if (verdict === 'SELECTED') return { assigneeUserId: d, trace };
      }
    }

    // Fallback 2: manager's manager.
    const levels = rule.rule === 'MANAGER' ? rule.levels + 1 : 2;
    const chain = await this.directory.managers(tx, {
      subjectType: i.subjectType,
      subjectId: i.subjectId,
      levels,
    });
    const mm = chain.length >= levels ? [chain[levels - 1]!] : [];
    if (mm.length === 0) trace.push({ rule: 'MANAGERS_MANAGER', result: 'NONE' });
    else {
      const mmStates = await this.directory.userStates(tx, mm);
      const m = await this.firstEligible(tx, mm, mmStates, i, trace, 'MANAGERS_MANAGER');
      if (m) return { assigneeUserId: m, trace };
    }

    // Fallback 3: HR queue.
    trace.push({ rule: 'HR_QUEUE', result: 'SELECTED' });
    return { assigneeQueue: 'HR', trace };
  }

  private async verdict(
    tx: WorkflowTx,
    userId: string,
    states: Map<string, UserState>,
    i: ResolveInput,
  ): Promise<TraceEntry['result']> {
    if (states.get(userId) !== 'ACTIVE') return 'INACTIVE';
    if (userId === i.requesterUserId) return 'REQUESTER';
    if (i.excludeUserIds?.has(userId)) return 'EXCLUDED';
    if (!(await this.availability.isAvailable(tx, userId, this.now()))) return 'ON_LEAVE';
    return 'SELECTED';
  }

  private async firstEligible(
    tx: WorkflowTx,
    candidates: readonly string[],
    states: Map<string, UserState>,
    i: ResolveInput,
    trace: TraceEntry[],
    rule: 'PRIMARY' | 'MANAGERS_MANAGER',
  ): Promise<string | undefined> {
    for (const c of candidates) {
      const result = await this.verdict(tx, c, states, i);
      trace.push({ rule, candidate: c, result });
      if (result === 'SELECTED') return c;
    }
    return undefined;
  }

  /** Delegates of `delegator` whose ACTIVE window covers now and that cover the definition key. */
  async activeDelegates(
    tx: WorkflowTx,
    tenantId: string,
    delegator: string,
    definitionKey: string,
  ): Promise<string[]> {
    const rows = await tx.$queryRaw<{ delegate_user_id: string }[]>`
      SELECT delegate_user_id FROM app.delegations
       WHERE tenant_id = ${tenantId}::uuid AND delegator_user_id = ${delegator}::uuid
         AND status = 'ACTIVE' AND starts_at <= ${this.now().toISOString()}::timestamptz
         AND ends_at > ${this.now().toISOString()}::timestamptz
         AND (definition_keys IS NULL OR ${definitionKey} = ANY (definition_keys))
       ORDER BY starts_at, id`;
    return rows.map((r) => r.delegate_user_id);
  }
}
