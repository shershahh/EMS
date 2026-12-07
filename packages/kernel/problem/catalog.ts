// R0 LLD §7.4 RFC 9457 error taxonomy, verbatim (code, HTTP status, title, retryable, log level).
// Frozen (R0 LLD §20 "Frozen Errors / API Paths"): every code here is a contract; add, never rename.
// `status: null` = not an HTTP error (worker-only: SYSTEM_ENVELOPE_INVALID).
// `retryable` encodes the §7.4 Retryable column: 'yes' | 'no' | 'conditional' (after refresh/re-auth/
// refetch/upload, or "maybe").

export type LogLevel = 'info' | 'warn' | 'error';
export type Retryable = 'yes' | 'no' | 'conditional';

export interface ErrorDefinition {
  readonly status: number | null;
  readonly title: string;
  readonly retryable: Retryable;
  readonly logLevel: LogLevel;
}

export const ERROR_CATALOG = {
  AUTH_TOKEN_MISSING: { status: 401, title: 'Authentication required', retryable: 'no', logLevel: 'info' },
  AUTH_TOKEN_INVALID: { status: 401, title: 'Invalid or expired token', retryable: 'conditional', logLevel: 'info' },
  AUTH_STEP_UP_REQUIRED: { status: 401, title: 'Recent multi-factor sign-in required', retryable: 'conditional', logLevel: 'info' },
  AUTH_SESSION_REVOKED: { status: 401, title: 'Session revoked', retryable: 'no', logLevel: 'warn' },
  AUTH_CSRF_FAILED: { status: 403, title: 'Request verification failed', retryable: 'no', logLevel: 'warn' },
  AUTHZ_FORBIDDEN: { status: 403, title: 'You do not have permission for this action', retryable: 'no', logLevel: 'info' },
  AUTHZ_SOD_VIOLATION: { status: 403, title: 'Separation-of-duties rule prevents this action', retryable: 'no', logLevel: 'warn' },
  TENANT_CAPABILITY_DENIED: { status: 403, title: 'This action is unavailable while the account is {status}', retryable: 'no', logLevel: 'info' },
  TENANT_LOCKED: { status: 423, title: 'Account is locked', retryable: 'no', logLevel: 'warn' },
  TENANT_STATUS_UNAVAILABLE: { status: 503, title: 'Account status temporarily unavailable', retryable: 'yes', logLevel: 'error' },
  ENTITLEMENT_MODULE_DISABLED: { status: 403, title: 'Module not enabled for this account', retryable: 'no', logLevel: 'info' },
  QUOTA_EXCEEDED: { status: 403, title: 'Quota {code} exhausted', retryable: 'no', logLevel: 'warn' },
  VALIDATION_FAILED: { status: 422, title: 'Request validation failed', retryable: 'no', logLevel: 'info' },
  VALIDATION_UNKNOWN_FIELD: { status: 422, title: 'Unknown field', retryable: 'no', logLevel: 'info' },
  VALIDATION_PRECONDITION_REQUIRED: { status: 428, title: 'If-Match header required', retryable: 'no', logLevel: 'info' },
  DOMAIN_INVARIANT_VIOLATED: { status: 422, title: 'Business rule violated: {rule}', retryable: 'no', logLevel: 'info' },
  DOMAIN_LAST_ADMIN: { status: 422, title: 'At least one active Tenant Admin is required', retryable: 'no', logLevel: 'info' },
  DOMAIN_ORG_CYCLE: { status: 422, title: 'Org hierarchy cycle', retryable: 'no', logLevel: 'info' },
  DOMAIN_WORKFLOW_INVALID: { status: 422, title: 'Workflow graph invalid', retryable: 'no', logLevel: 'info' },
  CONFLICT_VERSION_MISMATCH: { status: 412, title: 'Resource changed; reload', retryable: 'conditional', logLevel: 'info' },
  CONFLICT_STATE: { status: 409, title: 'Action not allowed in current state', retryable: 'no', logLevel: 'info' },
  CONTROL_TRANSITION_INVALID: { status: 409, title: 'Status transition not allowed', retryable: 'no', logLevel: 'warn' },
  CONTROL_TRANSITION_NOT_AVAILABLE: { status: 409, title: 'Transition not available in this release', retryable: 'no', logLevel: 'warn' },
  CONFLICT_DUPLICATE: { status: 409, title: 'Duplicate (unique key)', retryable: 'no', logLevel: 'info' },
  NOT_FOUND_RESOURCE: { status: 404, title: 'Not found', retryable: 'no', logLevel: 'info' },
  NOT_FOUND_OBJECT: { status: 404, title: 'File not found or not available', retryable: 'no', logLevel: 'info' },
  IDEMPOTENCY_KEY_REQUIRED: { status: 428, title: 'Idempotency-Key header required', retryable: 'no', logLevel: 'info' },
  IDEMPOTENCY_IN_PROGRESS: { status: 409, title: 'Same request is still being processed', retryable: 'yes', logLevel: 'info' },
  IDEMPOTENCY_BODY_MISMATCH: { status: 422, title: 'Idempotency key reused with a different request', retryable: 'no', logLevel: 'warn' },
  INTEGRATION_PROVIDER_UNAVAILABLE: { status: 503, title: 'Upstream provider unavailable ({provider})', retryable: 'yes', logLevel: 'error' },
  INTEGRATION_SIGNATURE_INVALID: { status: 401, title: 'Signature invalid', retryable: 'no', logLevel: 'warn' },
  RATE_LIMIT_EXCEEDED: { status: 429, title: 'Too many requests', retryable: 'yes', logLevel: 'info' },
  SYSTEM_INTERNAL: { status: 500, title: 'Unexpected error', retryable: 'conditional', logLevel: 'error' },
  SYSTEM_TIMEOUT: { status: 503, title: 'Operation timed out', retryable: 'yes', logLevel: 'error' },
  SYSTEM_IO_IN_TRANSACTION: { status: 500, title: 'Internal guard violation', retryable: 'no', logLevel: 'error' },
  SYSTEM_ENVELOPE_INVALID: { status: null, title: 'Job envelope invalid', retryable: 'no', logLevel: 'error' },
  CRYPTO_UNAVAILABLE: { status: 503, title: 'Encryption service unavailable', retryable: 'yes', logLevel: 'error' },
  CRYPTO_SHRED_NOT_AVAILABLE: { status: 501, title: 'Not available in this release', retryable: 'no', logLevel: 'warn' },
  STORAGE_UPLOAD_INCOMPLETE: { status: 409, title: 'Upload not received', retryable: 'conditional', logLevel: 'info' },
  STORAGE_OBJECT_NOT_READY: { status: 409, title: 'File is still being scanned', retryable: 'yes', logLevel: 'info' },
  STORAGE_OBJECT_REJECTED: { status: 422, title: 'File rejected ({reason})', retryable: 'no', logLevel: 'warn' },
} as const satisfies Record<string, ErrorDefinition>; // prettier-ignore

export type ErrorCode = keyof typeof ERROR_CATALOG;

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && Object.hasOwn(ERROR_CATALOG, value);
}
