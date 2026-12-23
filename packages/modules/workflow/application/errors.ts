// Domain errors of the workflow runtime. `status` is the HTTP status the API layer maps them to via
// Problem+JSON (R0 LLD §5.2.5 error column, §7); the controllers (wave 2) own the mapping to catalog codes.
export type WorkflowErrorCode =
  | 'NO_PUBLISHED_VERSION' // WF-01: 422
  | 'ALREADY_OPEN' // unique open instance per subject: 409
  | 'NOT_FOUND' // 404
  | 'STALE_VERSION' // WF-03: 409
  | 'INVALID_STATE' // 409 (task not OPEN / instance not in the required state)
  | 'FORBIDDEN_ACTOR' // not assignee, active delegate or queue member: 403
  | 'SOD_VIOLATION' // requester = approver or distinctFromPrevious: 403
  | 'STEP_UP_REQUIRED' // node requiresStepUp: 403
  | 'INVALID_REQUEST' // 422
  | 'GRAPH_INVALID' // stored version failed to parse (never for validated versions)
  | 'DUPLICATE' // definition key already exists: 409 (CONFLICT_DUPLICATE)
  | 'VERSION_MISMATCH' // If-Match does not match the row version: 412
  | 'PUBLISH_VALIDATION_FAILED'; // publish blocked by §11.1 validation: 422 (DOMAIN_WORKFLOW_INVALID)

const STATUS: Record<WorkflowErrorCode, number> = {
  NO_PUBLISHED_VERSION: 422,
  ALREADY_OPEN: 409,
  NOT_FOUND: 404,
  STALE_VERSION: 409,
  INVALID_STATE: 409,
  FORBIDDEN_ACTOR: 403,
  SOD_VIOLATION: 403,
  STEP_UP_REQUIRED: 403,
  INVALID_REQUEST: 422,
  GRAPH_INVALID: 500,
  DUPLICATE: 409,
  VERSION_MISMATCH: 412,
  PUBLISH_VALIDATION_FAILED: 422,
};

export class WorkflowError extends Error {
  readonly status: number;
  constructor(
    readonly code: WorkflowErrorCode,
    message: string,
    /** Optional machine-readable detail (e.g. the validation issues of a blocked publish). */
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'WorkflowError';
    this.status = STATUS[code];
  }
}
