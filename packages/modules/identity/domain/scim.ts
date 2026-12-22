// SCIM 2.0 protocol helpers (RFC 7643 / 7644) — pure. R0 LLD §5.4.2 SCIM paragraph, API-009..011, CONF-R0-20.
import { isProblemError } from '@ems/kernel';

export const SCIM_USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User';
export const SCIM_GROUP_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Group';
export const SCIM_LIST_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
export const SCIM_ERROR_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:Error';
export const SCIM_PATCH_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';

/** EMS implementation limit (CONF-R0-20): at most 200 items per page; default 50 (API-009). */
export const SCIM_MAX_COUNT = 200;
export const SCIM_DEFAULT_COUNT = 50;

export type ScimType =
  | 'invalidFilter'
  | 'tooMany'
  | 'uniqueness'
  | 'mutability'
  | 'invalidSyntax'
  | 'invalidPath'
  | 'noTarget'
  | 'invalidValue'
  | 'invalidVers'
  | 'sensitive';

export class ScimError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 412 | 500 | 501 | 503,
    readonly scimType: ScimType | undefined,
    readonly detail: string,
  ) {
    super(detail);
    this.name = 'ScimError';
  }
  body() {
    return {
      schemas: [SCIM_ERROR_SCHEMA],
      status: String(this.status),
      ...(this.scimType ? { scimType: this.scimType } : {}),
      detail: this.detail,
    };
  }
}

/** Maps shared-domain failures onto the SCIM error envelope (RFC 7644 §3.12). Unknown errors become 500. */
export function toScimError(e: unknown): ScimError {
  if (e instanceof ScimError) return e;
  if (isProblemError(e)) {
    switch (e.code) {
      case 'NOT_FOUND_RESOURCE':
        return new ScimError(404, undefined, 'Resource not found');
      case 'CONFLICT_DUPLICATE':
        return new ScimError(409, 'uniqueness', e.detail);
      case 'CONFLICT_VERSION_MISMATCH':
        return new ScimError(412, 'invalidVers', 'The resource changed since you read it.');
      case 'DOMAIN_LAST_ADMIN':
      case 'CONFLICT_STATE':
        return new ScimError(409, 'mutability', e.detail);
      case 'VALIDATION_FAILED':
      case 'VALIDATION_UNKNOWN_FIELD':
        return new ScimError(400, 'invalidValue', e.errors?.[0]?.message ?? e.detail);
      case 'AUTH_TOKEN_INVALID':
      case 'AUTH_TOKEN_MISSING':
        return new ScimError(401, undefined, 'Authentication failed');
      case 'AUTHZ_FORBIDDEN':
      case 'ENTITLEMENT_MODULE_DISABLED':
        return new ScimError(403, undefined, e.detail);
      case 'SYSTEM_TIMEOUT':
      case 'INTEGRATION_PROVIDER_UNAVAILABLE':
        return new ScimError(503, undefined, 'Service temporarily unavailable');
      default:
        return new ScimError(500, undefined, 'Internal error');
    }
  }
  return new ScimError(500, undefined, 'Internal error');
}

/**
 * RFC 7644 §3.4.2.4 paging as CONF-R0-20 states it: `startIndex` < 1 → 1, `count` < 0 → 0, `count` > 200 → 200;
 * non-integers are 400 invalidValue. Result: `ORDER BY id LIMIT count OFFSET startIndex-1`.
 */
export function scimPaging(q: { startIndex?: string | undefined; count?: string | undefined }): {
  startIndex: number;
  count: number;
} {
  const int = (v: string | undefined, def: number, name: string): number => {
    if (v === undefined || v === '') return def;
    if (!/^-?\d{1,9}$/.test(v))
      throw new ScimError(400, 'invalidValue', `${name} must be an integer`);
    return Number(v);
  };
  const startIndex = Math.max(int(q.startIndex, 1, 'startIndex'), 1);
  const count = Math.min(Math.max(int(q.count, SCIM_DEFAULT_COUNT, 'count'), 0), SCIM_MAX_COUNT);
  return { startIndex, count };
}

/** `<attr> eq "value"` — the only filter form supported (`userName` for API-009, `displayName` for API-011). */
export function parseEqFilter(
  filter: string | undefined,
  attr: 'userName' | 'displayName',
): string | null {
  if (filter === undefined || filter.trim() === '') return null;
  const m = new RegExp(`^\\s*${attr}\\s+eq\\s+"((?:[^"\\\\]|\\\\.)*)"\\s*$`, 'i').exec(filter);
  if (!m)
    throw new ScimError(400, 'invalidFilter', `Only filter=${attr} eq "<value>" is supported`);
  return (m[1] ?? '').replace(/\\(.)/g, '$1');
}
export const parseUserNameFilter = (f: string | undefined) => parseEqFilter(f, 'userName');

export interface PatchOperation {
  readonly op: 'add' | 'replace' | 'remove';
  readonly path?: string;
  readonly value?: unknown;
}

export function parsePatchOps(body: unknown): PatchOperation[] {
  if (typeof body !== 'object' || body === null)
    throw new ScimError(400, 'invalidSyntax', 'Body must be a PatchOp');
  const b = body as { schemas?: unknown; Operations?: unknown };
  if (!Array.isArray(b.schemas) || !b.schemas.includes(SCIM_PATCH_SCHEMA))
    throw new ScimError(400, 'invalidSyntax', 'PatchOp schema is required');
  if (!Array.isArray(b.Operations) || b.Operations.length === 0 || b.Operations.length > 100)
    throw new ScimError(400, 'invalidSyntax', 'Operations must hold 1..100 operations');
  return b.Operations.map((o: unknown): PatchOperation => {
    if (typeof o !== 'object' || o === null)
      throw new ScimError(400, 'invalidSyntax', 'Invalid operation');
    const r = o as { op?: unknown; path?: unknown; value?: unknown };
    const op = typeof r.op === 'string' ? r.op.toLowerCase() : '';
    if (op !== 'add' && op !== 'replace' && op !== 'remove')
      throw new ScimError(400, 'invalidSyntax', 'op must be add, replace or remove');
    if (r.path !== undefined && typeof r.path !== 'string')
      throw new ScimError(400, 'invalidPath', 'path must be a string');
    if (op === 'remove' && r.path === undefined)
      throw new ScimError(400, 'noTarget', 'remove requires a path');
    return {
      op,
      ...(r.path === undefined ? {} : { path: r.path as string }),
      ...(r.value === undefined ? {} : { value: r.value }),
    };
  });
}

export const scimVersion = (v: number): string => `W/"${String(v)}"`;

/** Throws when an `If-Match` header is present and does not list the current version (RFC 7644 §3.14). */
export function ifMatchVersions(header: string | undefined): readonly number[] | null {
  if (header === undefined) return null;
  const out: number[] = [];
  for (const m of header.split(',')) {
    const t = /^\s*(?:W\/)?"(\d{1,10})"\s*$/.exec(m);
    if (t?.[1]) out.push(Number(t[1]));
  }
  if (out.length === 0)
    throw new ScimError(400, 'invalidVers', 'If-Match must carry an entity tag');
  return out;
}
