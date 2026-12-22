// Dependencies of the workflow HTTP surface (R0 LLD §7.1 API-033..041, API-053), injected by the composition
// root under `WORKFLOW_DEPS`. Services are the real `@ems/workflow` classes; the tenant pipeline steps that are
// owned elsewhere (JWT -> TenantContext, tenant guard, idempotency, rate limit) run before these controllers.
import type { AuthorizationFacade, RequestPrincipalAccessor } from '@ems/authz';
import type { TenantContext } from '@ems/kernel';
import type {
  ConditionEvaluator,
  DelegationService,
  WorkflowDefinitionService,
  WorkflowQueryService,
  WorkflowRuntime,
  WorkflowTx,
} from '@ems/workflow';

/** The TenantTx function as the workflow module sees it (structurally the kernel `TenantTx`). */
export type WorkflowTenantTx = <T>(
  ctx: TenantContext,
  fn: (tx: WorkflowTx) => Promise<T>,
) => Promise<T>;

/** Structurally satisfied by `AuditFacade.record` (same shape the notification module uses). */
export interface WorkflowAudit {
  record(
    tx: WorkflowTx,
    ctx: TenantContext,
    entry: {
      action: string;
      resourceType: string;
      resourceId: string;
      before?: unknown;
      after?: unknown;
      reason?: string;
      sourceChannel: 'WEB' | 'API' | 'SCIM' | 'WEBHOOK' | 'WORKER' | 'CONSOLE';
      clientIp?: string;
      userAgent?: string;
    },
  ): Promise<unknown>;
}

export interface WorkflowApiDeps {
  /** `AuthzModule.guard` (AuthorizationGuard) and `AuthzModule.facade`. */
  readonly authz: {
    readonly guard: { canActivate(context: never): Promise<boolean> };
    readonly facade: AuthorizationFacade;
  };
  readonly principal: RequestPrincipalAccessor;
  readonly tenantTx: WorkflowTenantTx;
  readonly definitions: WorkflowDefinitionService;
  readonly queries: WorkflowQueryService;
  readonly runtime: WorkflowRuntime;
  readonly delegations: DelegationService;
  /** The sandboxed CEL / JSONLogic evaluator (`SandboxedConditionEvaluator`) used by API-038. */
  readonly conditions: ConditionEvaluator;
  readonly audit: WorkflowAudit;
  /** EntitlementFacade.isEnabled (fail closed on error). Used for `NOCODE_WORKFLOWS` on tenant-authored writes. */
  readonly entitlements: { isEnabled(tenantId: string, moduleCode: string): Promise<boolean> };
  /**
   * API-039: "subject read permission via owning module facade". Optional hook: owning modules (R1+) answer
   * whether the caller may read the instance's subject. Absent = only `workflow.instance.read` grants access.
   */
  readonly canReadSubject?: (
    ctx: TenantContext,
    subject: { subjectType: string; subjectId: string; requesterUserId: string },
  ) => Promise<boolean>;
  /** Now source for tests. */
  readonly now?: () => Date;
}
