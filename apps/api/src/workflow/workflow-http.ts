// Request helpers of the workflow controllers: body parsing and WorkflowError -> Problem+JSON mapping.
import type { z } from 'zod';

import { ProblemError, type ErrorCode } from '@ems/kernel';
import { WorkflowError, type WorkflowErrorCode } from '@ems/workflow';

interface FieldErr {
  path: string;
  code: string;
  message: string;
}

export function validationFailed(path: string, message: string, code = 'invalid'): ProblemError {
  return new ProblemError('VALIDATION_FAILED', { errors: [{ path, code, message }] });
}

export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body ?? {});
  if (r.success) return r.data;
  throw new ProblemError(
    r.error.issues.some((i) => i.code === 'unrecognized_keys')
      ? 'VALIDATION_UNKNOWN_FIELD'
      : 'VALIDATION_FAILED',
    {
      errors: r.error.issues.map((i) => ({
        path: i.path.join('.') || '$',
        code: i.code,
        message: i.message,
      })),
    },
  );
}

export function intOf(name: string, v: string | undefined): number | undefined {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1)
    throw validationFailed(name, `${name} must be a positive integer`);
  return n;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (v: string): boolean => UUID.test(v);

/** A malformed path id can never exist: 404 rather than a database cast error. */
export function uuidParam(v: string): string {
  if (!UUID.test(v)) throw new ProblemError('NOT_FOUND_RESOURCE');
  return v;
}

const CODE: Record<WorkflowErrorCode, ErrorCode> = {
  NO_PUBLISHED_VERSION: 'DOMAIN_INVARIANT_VIOLATED',
  ALREADY_OPEN: 'CONFLICT_STATE',
  NOT_FOUND: 'NOT_FOUND_RESOURCE',
  STALE_VERSION: 'CONFLICT_VERSION_MISMATCH',
  INVALID_STATE: 'CONFLICT_STATE',
  FORBIDDEN_ACTOR: 'AUTHZ_FORBIDDEN',
  SOD_VIOLATION: 'AUTHZ_SOD_VIOLATION',
  STEP_UP_REQUIRED: 'AUTH_STEP_UP_REQUIRED',
  INVALID_REQUEST: 'VALIDATION_FAILED',
  GRAPH_INVALID: 'SYSTEM_INTERNAL',
  DUPLICATE: 'CONFLICT_DUPLICATE',
  VERSION_MISMATCH: 'CONFLICT_VERSION_MISMATCH',
  PUBLISH_VALIDATION_FAILED: 'DOMAIN_WORKFLOW_INVALID',
};

function fieldErrors(details: unknown): FieldErr[] | undefined {
  const d = details as { issues?: unknown } | undefined;
  if (!d || !Array.isArray(d.issues)) return undefined;
  return (d.issues as Record<string, unknown>[]).map((i) => ({
    path: String(i['path'] ?? i['nodeId'] ?? '$'),
    code: String(i['code'] ?? 'invalid'),
    message: String(i['message'] ?? ''),
  }));
}

/** Maps module errors to catalog codes; anything else is rethrown for the global problem filter. */
export function mapWorkflowError(e: unknown): unknown {
  if (!(e instanceof WorkflowError)) return e;
  const code = CODE[e.code];
  const errors = fieldErrors(e.details);
  const safeDetail = e.code === 'GRAPH_INVALID' ? undefined : e.message;
  return new ProblemError(code, {
    ...(safeDetail === undefined ? {} : { detail: safeDetail }),
    ...(code === 'DOMAIN_INVARIANT_VIOLATED' ? { params: { rule: e.message } } : {}),
    ...(errors === undefined ? {} : { errors }),
    cause: e,
  });
}
