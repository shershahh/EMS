// Small request helpers for the org controllers (no framework state).
import { ProblemError } from '@ems/kernel';

export function validationFailed(path: string, message: string, code = 'invalid'): ProblemError {
  return new ProblemError('VALIDATION_FAILED', { errors: [{ path, code, message }] });
}

/** Request body must be a JSON object; field-level validation is the org facade's (it owns the rules). */
export function objectBody(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw validationFailed('$', 'request body must be a JSON object');
  return body as Record<string, unknown>;
}

export function limitOf(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1)
    throw validationFailed('limit', 'limit must be a positive integer');
  return n;
}

export function oneOf<T extends string>(
  name: string,
  v: string | undefined,
  allowed: readonly T[],
): T | undefined {
  if (v === undefined || v === '') return undefined;
  if (!(allowed as readonly string[]).includes(v))
    throw validationFailed(name, `${name} must be one of ${allowed.join(', ')}`);
  return v as T;
}
