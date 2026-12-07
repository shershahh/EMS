// S01-C3 unit: RFC 9457 Problem Details — R0 LLD §7.4 envelope and taxonomy (frozen, §20).
import { describe, expect, it } from 'vitest';

import {
  ERROR_CATALOG,
  PROBLEM_CONTENT_TYPE,
  ProblemError,
  problemHeaders,
  problemType,
  toProblem,
  type ErrorCode,
} from '../problem/index.js';

const CTX = { instance: '/api/v1/org-units/x?cursor=abc', correlationId: 'corr-1' };

// R0 LLD §7.4 table, code → HTTP status (worker-only SYSTEM_ENVELOPE_INVALID has none).
const LLD_STATUS: Record<string, number | null> = {
  AUTH_TOKEN_MISSING: 401, AUTH_TOKEN_INVALID: 401, AUTH_STEP_UP_REQUIRED: 401, AUTH_SESSION_REVOKED: 401,
  AUTH_CSRF_FAILED: 403, AUTHZ_FORBIDDEN: 403, AUTHZ_SOD_VIOLATION: 403, TENANT_CAPABILITY_DENIED: 403,
  TENANT_LOCKED: 423, TENANT_STATUS_UNAVAILABLE: 503, ENTITLEMENT_MODULE_DISABLED: 403, QUOTA_EXCEEDED: 403,
  VALIDATION_FAILED: 422, VALIDATION_UNKNOWN_FIELD: 422, VALIDATION_PRECONDITION_REQUIRED: 428,
  DOMAIN_INVARIANT_VIOLATED: 422, DOMAIN_LAST_ADMIN: 422, DOMAIN_ORG_CYCLE: 422, DOMAIN_WORKFLOW_INVALID: 422,
  CONFLICT_VERSION_MISMATCH: 412, CONFLICT_STATE: 409, CONTROL_TRANSITION_INVALID: 409,
  CONTROL_TRANSITION_NOT_AVAILABLE: 409, CONFLICT_DUPLICATE: 409, NOT_FOUND_RESOURCE: 404, NOT_FOUND_OBJECT: 404,
  IDEMPOTENCY_KEY_REQUIRED: 428, IDEMPOTENCY_IN_PROGRESS: 409, IDEMPOTENCY_BODY_MISMATCH: 422,
  INTEGRATION_PROVIDER_UNAVAILABLE: 503, INTEGRATION_SIGNATURE_INVALID: 401, RATE_LIMIT_EXCEEDED: 429,
  SYSTEM_INTERNAL: 500, SYSTEM_TIMEOUT: 503, SYSTEM_IO_IN_TRANSACTION: 500, SYSTEM_ENVELOPE_INVALID: null,
  CRYPTO_UNAVAILABLE: 503, CRYPTO_SHRED_NOT_AVAILABLE: 501, STORAGE_UPLOAD_INCOMPLETE: 409,
  STORAGE_OBJECT_NOT_READY: 409, STORAGE_OBJECT_REJECTED: 422,
}; // prettier-ignore

describe('error catalog', () => {
  it('holds exactly the §7.4 codes with their HTTP statuses', () => {
    expect(Object.keys(ERROR_CATALOG).sort()).toEqual(Object.keys(LLD_STATUS).sort());
    for (const [code, def] of Object.entries(ERROR_CATALOG))
      expect(def.status).toBe(LLD_STATUS[code]);
  });

  it('uses only the frozen code families (R0 LLD §20)', () => {
    const families =
      /^(AUTH|AUTHZ|TENANT|ENTITLEMENT|QUOTA|VALIDATION|DOMAIN|CONFLICT|CONTROL|NOT_FOUND|IDEMPOTENCY|INTEGRATION|RATE_LIMIT|SYSTEM|CRYPTO|STORAGE)_/;
    for (const code of Object.keys(ERROR_CATALOG)) expect(code).toMatch(families);
  });
});

describe('toProblem', () => {
  it('renders the §7.4 envelope for a ProblemError', () => {
    const err = new ProblemError('VALIDATION_FAILED', {
      detail: 'Two fields are invalid',
      errors: [{ path: '/name', code: 'too_long', message: 'At most 120 characters' }],
    });
    expect(toProblem(err, CTX)).toEqual({
      type: 'https://api.ems.example/problems/validation-failed',
      title: 'Request validation failed',
      status: 422,
      code: 'VALIDATION_FAILED',
      detail: 'Two fields are invalid',
      instance: '/api/v1/org-units/x',
      correlationId: 'corr-1',
      errors: [{ path: '/name', code: 'too_long', message: 'At most 120 characters' }],
    });
  });

  it('fills title placeholders and keeps unknown ones literal', () => {
    const p = toProblem(
      new ProblemError('TENANT_CAPABILITY_DENIED', { params: { status: 'RESTRICTED' } }),
      CTX,
    );
    expect(p.title).toBe('This action is unavailable while the account is RESTRICTED');
    expect(toProblem(new ProblemError('QUOTA_EXCEEDED'), CTX).title).toBe('Quota {code} exhausted');
  });

  it('kebab-cases every code into the type URL', () => {
    for (const code of Object.keys(ERROR_CATALOG) as ErrorCode[])
      expect(problemType(code)).toMatch(
        /^https:\/\/api\.ems\.example\/problems\/[a-z]+(-[a-z]+)*$/,
      );
  });

  it('never leaks a non-Problem error: SQL, stack, secrets, cause, other tenants', () => {
    const leaky = Object.assign(
      new Error(
        'duplicate key value violates unique constraint "users_pkey" DETAIL: Key (tenant_id)=(0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b) password=hunter2 SELECT * FROM app.users',
      ),
      { code: '23505', meta: { table: 'app.users' } },
    );
    const p = toProblem(leaky, CTX);
    expect(p.code).toBe('SYSTEM_INTERNAL');
    expect(p.status).toBe(500);
    const json = JSON.stringify(p);
    for (const needle of [
      'users_pkey',
      '0193a1b2',
      'hunter2',
      'SELECT',
      'app.users',
      '23505',
      'at ',
      'Error',
    ])
      expect(json).not.toContain(needle);
    expect(Object.keys(p).sort()).toEqual(
      ['code', 'correlationId', 'detail', 'instance', 'status', 'title', 'type'].sort(),
    );
  });

  it('does not serialize the cause of a ProblemError', () => {
    const p = toProblem(
      new ProblemError('SYSTEM_TIMEOUT', {
        retryAfterSeconds: 1,
        cause: new Error('57014 select pg_sleep(7)'),
      }),
      CTX,
    );
    expect(JSON.stringify(p)).not.toMatch(/57014|pg_sleep/);
  });

  it('maps thrown non-errors and worker-only codes to SYSTEM_INTERNAL', () => {
    expect(toProblem('boom', CTX).code).toBe('SYSTEM_INTERNAL');
    expect(toProblem(undefined, CTX).code).toBe('SYSTEM_INTERNAL');
    expect(toProblem(new ProblemError('SYSTEM_ENVELOPE_INVALID'), CTX).code).toBe(
      'SYSTEM_INTERNAL',
    );
  });

  it('copies only path/code/message from field errors', () => {
    const err = new ProblemError('VALIDATION_FAILED', {
      errors: [{ path: '/a', code: 'c', message: 'm', secret: 'x' } as never],
    });
    expect(toProblem(err, CTX).errors).toEqual([{ path: '/a', code: 'c', message: 'm' }]);
  });
});

describe('ProblemError and headers', () => {
  it('rejects unknown codes and Retry-After on non-retryable codes', () => {
    expect(() => new ProblemError('NOPE' as ErrorCode)).toThrow(TypeError);
    expect(() => new ProblemError('AUTHZ_FORBIDDEN', { retryAfterSeconds: 5 })).toThrow(
      /not retryable/,
    );
  });

  it('emits application/problem+json and Retry-After when set', () => {
    expect(problemHeaders(new ProblemError('SYSTEM_TIMEOUT', { retryAfterSeconds: 1 }))).toEqual({
      'content-type': PROBLEM_CONTENT_TYPE,
      'retry-after': '1',
    });
    expect(problemHeaders(new Error('x'))).toEqual({ 'content-type': 'application/problem+json' });
  });
});
