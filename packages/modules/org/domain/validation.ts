// Pure validation for the org aggregates (R0 LLD §5.4.4 invariants, §6.2 DB-031..035 CHECKs).
import { ProblemError, type FieldError } from '@ems/kernel';

import type { UnitKind } from './model.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const GSTIN = /^[0-9]{2}[A-Z0-9]{13}$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const COUNTRY = /^[A-Z]{2}$/;
export const DEFAULT_TIME_ZONE = 'Asia/Kolkata';
export const MAX_CUSTOM_FIELDS_BYTES = 8192;

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID.test(v);
}

export function isIsoDate(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const m = ISO_DATE.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function isIanaZone(v: unknown): v is string {
  if (typeof v !== 'string' || v === '') return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: v });
    return true;
  } catch {
    return false;
  }
}

/** Collects field errors; `throwIfAny` raises VALIDATION_FAILED with the RFC 9457 `errors[]`. */
export class Violations {
  private readonly list: FieldError[] = [];

  add(path: string, code: string, message: string): void {
    this.list.push({ path, code, message });
  }

  get any(): boolean {
    return this.list.length > 0;
  }

  throwIfAny(): void {
    if (this.list.length > 0)
      throw new ProblemError('VALIDATION_FAILED', { errors: [...this.list] });
  }

  text(path: string, v: unknown, max = 200): void {
    if (typeof v !== 'string' || v.trim() === '' || v.length > max)
      this.add(path, 'invalid', `must be a non-empty string of at most ${String(max)} characters`);
  }

  code(path: string, v: unknown): void {
    if (typeof v !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v))
      this.add(
        path,
        'invalid',
        'must be 1-64 characters: letters, digits, dot, underscore, hyphen',
      );
  }

  uuid(path: string, v: unknown): void {
    if (!isUuid(v)) this.add(path, 'invalid', 'must be a lowercase UUID');
  }

  date(path: string, v: unknown): void {
    if (!isIsoDate(v)) this.add(path, 'invalid', 'must be an ISO date YYYY-MM-DD');
  }

  pan(path: string, v: unknown): void {
    if (typeof v !== 'string' || !PAN.test(v)) this.add(path, 'invalid', 'invalid PAN format');
  }

  gstin(path: string, v: unknown): void {
    if (typeof v !== 'string' || !GSTIN.test(v)) this.add(path, 'invalid', 'invalid GSTIN format');
  }

  month(path: string, v: unknown): void {
    if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 12)
      this.add(path, 'invalid', 'must be an integer 1..12');
  }

  zone(path: string, v: unknown): void {
    if (!isIanaZone(v)) this.add(path, 'invalid', 'must be an IANA time zone');
  }

  country(path: string, v: unknown): void {
    if (typeof v !== 'string' || !COUNTRY.test(v))
      this.add(path, 'invalid', 'must be an ISO 3166-1 alpha-2 code');
  }

  customFields(path: string, v: unknown): void {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      this.add(path, 'invalid', 'must be an object');
      return;
    }
    if (Buffer.byteLength(JSON.stringify(v), 'utf8') > MAX_CUSTOM_FIELDS_BYTES)
      this.add(path, 'too_large', `must be at most ${String(MAX_CUSTOM_FIELDS_BYTES)} bytes`);
  }
}

export function assertUuid(path: string, v: unknown): void {
  const x = new Violations();
  x.uuid(path, v);
  x.throwIfAny();
}

/** Throws unless every key of `patch` is in `allowed` (strict merge-patch; no silent drops). */
export function assertKnownKeys(patch: object, allowed: readonly string[], v: Violations): void {
  for (const k of Object.keys(patch))
    if (!allowed.includes(k)) v.add(k, 'unknown_field', 'unknown field');
}

/** §5.4.4: a team's parent is a department or team; a department's parent can only be a department. */
export function parentKindAllowed(child: UnitKind, parent: UnitKind): boolean {
  return child === 'TEAM' || parent === 'DEPARTMENT';
}

export function invariant(rule: string): ProblemError {
  return new ProblemError('DOMAIN_INVARIANT_VIOLATED', {
    params: { rule },
    detail: `Business rule violated: ${rule}`,
  });
}

export function notFound(what: string): ProblemError {
  return new ProblemError('NOT_FOUND_RESOURCE', { detail: `${what} not found` });
}

export function activeAt(
  row: { readonly effectiveFrom: string; readonly effectiveTo: string | null },
  date: string,
): boolean {
  return row.effectiveFrom <= date && (row.effectiveTo === null || row.effectiveTo > date);
}
