// RFC 9457 Problem Details — R0 LLD §7.4 envelope [BP] §11.1:
//   {type: "https://api.ems.example/problems/<kebab-code>", title, status, code, detail, instance,
//    correlationId, errors?: [{path, code, message}]}
// Never includes SQL, stack traces, secrets, other tenants' identifiers or Class A/B values.
// Enforcement here: `toProblem` only ever emits fields of this envelope; an error that is not a
// `ProblemError` becomes SYSTEM_INTERNAL with a fixed detail, so nothing from a driver/runtime error
// (message, stack, SQL, cause) reaches the client. Domain code chooses `detail`; it must not put
// Class A/B values in it (code review + the TEST-024 fuzz, S01-C4).
import { ERROR_CATALOG, isErrorCode, type ErrorCode } from './catalog.js';

export { ERROR_CATALOG, isErrorCode } from './catalog.js';
export type { ErrorCode, ErrorDefinition, LogLevel, Retryable } from './catalog.js';

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';
export const PROBLEM_TYPE_BASE = 'https://api.ems.example/problems/';

export interface FieldError {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

export interface ProblemDocument {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly code: ErrorCode;
  readonly detail: string;
  readonly instance: string;
  readonly correlationId: string;
  readonly errors?: readonly FieldError[];
}

export interface ProblemErrorOptions {
  /** Human-readable, client-safe explanation. Defaults to the catalog title. */
  readonly detail?: string;
  /** Values for `{placeholder}` tokens in the catalog title, e.g. `{ status: 'RESTRICTED' }`. */
  readonly params?: Readonly<Record<string, string>>;
  readonly errors?: readonly FieldError[];
  /** Seconds for a `Retry-After` header (retryable codes only). */
  readonly retryAfterSeconds?: number;
  /** Server-side cause; logged, never serialized. */
  readonly cause?: unknown;
}

const FIXED_INTERNAL_DETAIL =
  'An unexpected error occurred. Quote the correlation id when reporting it.';

/** `AUTHZ_SOD_VIOLATION` → `authz-sod-violation`. */
export function problemType(code: ErrorCode): string {
  return PROBLEM_TYPE_BASE + code.toLowerCase().replaceAll('_', '-');
}

function fillTitle(title: string, params: Readonly<Record<string, string>> | undefined): string {
  return title.replace(/\{([a-z]+)\}/g, (whole, key: string) => params?.[key] ?? whole);
}

/** The single error type domain and platform code throws for client-visible failures. */
export class ProblemError extends Error {
  readonly code: ErrorCode;
  readonly status: number | null;
  readonly title: string;
  readonly detail: string;
  readonly errors: readonly FieldError[] | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(code: ErrorCode, options: ProblemErrorOptions = {}) {
    if (!isErrorCode(code)) throw new TypeError(`unknown error code ${String(code)}`);
    const def = ERROR_CATALOG[code];
    const title = fillTitle(def.title, options.params);
    super(
      `${code}: ${options.detail ?? title}`,
      options.cause === undefined ? {} : { cause: options.cause },
    );
    this.name = 'ProblemError';
    this.code = code;
    this.status = def.status;
    this.title = title;
    this.detail = options.detail ?? title;
    this.errors = options.errors;
    if (options.retryAfterSeconds !== undefined && def.retryable === 'no')
      throw new TypeError(`${code} is not retryable; Retry-After is not allowed`);
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export function isProblemError(e: unknown): e is ProblemError {
  return e instanceof ProblemError;
}

export interface ProblemContext {
  /** Request path (RFC 9457 `instance`), without query string. */
  readonly instance: string;
  readonly correlationId: string;
}

/**
 * Serializes any thrown value to the §7.4 envelope. Non-`ProblemError` values (and worker-only codes
 * with no HTTP status) become SYSTEM_INTERNAL with a fixed detail: no message, stack or cause leaks.
 */
export function toProblem(error: unknown, ctx: ProblemContext): ProblemDocument {
  const p =
    isProblemError(error) && error.status !== null
      ? error
      : new ProblemError('SYSTEM_INTERNAL', { detail: FIXED_INTERNAL_DETAIL });
  const doc: ProblemDocument = {
    type: problemType(p.code),
    title: p.title,
    status: p.status ?? 500,
    code: p.code,
    detail: p.detail,
    instance: ctx.instance.split('?')[0] ?? '',
    correlationId: ctx.correlationId,
    ...(p.errors && p.errors.length > 0
      ? { errors: p.errors.map(({ path, code, message }) => ({ path, code, message })) }
      : {}),
  };
  return doc;
}

/** Response headers for a problem: content type, and `Retry-After` when the error carries one. */
export function problemHeaders(error: unknown): Record<string, string> {
  const headers: Record<string, string> = { 'content-type': PROBLEM_CONTENT_TYPE };
  if (isProblemError(error) && error.retryAfterSeconds !== undefined)
    headers['retry-after'] = String(Math.max(0, Math.ceil(error.retryAfterSeconds)));
  return headers;
}
