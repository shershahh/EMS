// Runtime ports of the workflow module (R0 LLD §5.4.8 LLD-R0-DOM-012, §11.1). The composition roots
// bind them; the module itself has no workspace dependency, so adapters (OutboxFacade, NotificationFacade,
// AuthorizationFacade, org/identity readers, BullMQ) stay in the apps.

/** Raw-SQL surface of the caller's TenantTx (Prisma interactive transaction client). */
export interface WorkflowTx {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<number>;
  afterCommit(hook: () => void | Promise<void>): void;
}

/** The tenant transaction function (kernel TenantTx) as the jobs and the facade see it. */
export interface RuntimeContext {
  readonly tenantId: string;
  /** Originating request id (§9.1 correlation = request). */
  readonly correlationId: string;
}

/** EVT-014..018 producer: bind to `OutboxFacade.append` (same signature). Runs in the business tx. */
export interface WorkflowEventSink {
  append(
    tx: WorkflowTx,
    ctx: RuntimeContext,
    event: {
      aggregateType: string;
      aggregateId: string;
      eventType: string;
      eventVersion: number;
      payload: unknown;
    },
  ): Promise<string>;
}

/** §11.1 conditions: CEL (cel-js) / JSONLogic (json-logic-js) with the 10 ms / 1 000 step budget. */
export interface ConditionEvaluator {
  /** Throws when the expression fails or exceeds its budget. */
  evaluate(input: {
    language: 'CEL' | 'JSONLOGIC';
    expression: string;
    context: Record<string, unknown>;
  }): boolean;
}

/** `action` nodes: executes a registered handler (§11.1 WorkflowActionRegistry). Throws on failure. */
export interface WorkflowActionRunner {
  run(
    tx: WorkflowTx,
    input: {
      handler: string;
      params: Record<string, string>;
      instance: {
        id: string;
        subjectType: string;
        subjectId: string;
        context: Record<string, unknown>;
      };
    },
  ): Promise<void>;
}

export type UserState = 'ACTIVE' | 'INVITED' | 'SUSPENDED' | 'DEACTIVATED';

/** Reads owned by identity / authz / org, used by approver resolution (§11.1). */
export interface ApproverDirectory {
  /** Users holding `roleCode` in the scope derived from the subject; deterministic order. */
  roleHolders(
    tx: WorkflowTx,
    input: {
      roleCode: string;
      scopeFrom: 'SUBJECT_ORG_UNIT' | 'SUBJECT_LEGAL_ENTITY' | 'TENANT';
      subjectType: string;
      subjectId: string;
      context: Record<string, unknown>;
    },
  ): Promise<string[]>;
  /** `ApproverResolverPort.manager`: R0 returns []; R1 implements (§11.1). Chain of `levels` managers. */
  managers(
    tx: WorkflowTx,
    input: { subjectType: string; subjectId: string; levels: number },
  ): Promise<string[]>;
  /** Missing users are returned absent from the map and treated as unavailable. */
  userStates(tx: WorkflowTx, userIds: readonly string[]): Promise<Map<string, UserState>>;
  /** Members of a role-backed queue (HR / TENANT_ADMIN), for queue authorization and QUEUE_HR notify. */
  queueMembers(tx: WorkflowTx, queue: 'HR' | 'TENANT_ADMIN'): Promise<string[]>;
}

/** §11.1 `AvailabilityPort` (R1); R0 always available. */
export interface AvailabilityPort {
  isAvailable(tx: WorkflowTx, userId: string, at: Date): Promise<boolean>;
}
export const ALWAYS_AVAILABLE: AvailabilityPort = { isAvailable: async () => true };

/** `notify` nodes: bind to `NotificationFacade.request` (same tx). */
export interface WorkflowNotifier {
  notify(
    tx: WorkflowTx,
    tenantId: string,
    input: {
      recipientUserId: string;
      templateKey: string;
      variables: Record<string, unknown>;
      dedupeKey: string;
    },
  ): Promise<void>;
}

/** Post-commit BullMQ delayed job `workflow.timer.fire` (JOB-011, jobId = timer id). */
export interface TimerScheduler {
  schedule(tenantId: string, timer: { id: string; dueAt: Date }): Promise<void>;
}
