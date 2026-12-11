// Optimistic-concurrency HTTP contract (REQ-R0-027) [BP §11.1 "resources expose ETag; updates use
// If-Match, and mismatch returns 412"]; R0 LLD §6.1 (ETag = `W/"{version}"`), §7.1 catalog column
// ETag (`R` returned, `IM` If-Match required), §7.4 codes, §8 CAS pattern
// (`UPDATE … WHERE … AND version = $n`; 0 rows → 412 CONFLICT_VERSION_MISMATCH).
//
// Route usage (from S02 on, as catalog routes land):
//   R   — `setEtag(reply, row.version)` on the response.
//   IM  — `const expected = requireIfMatch(request.headers)` before the command; pass `expected` to
//         the CAS UPDATE (`version = ANY($n)`); 0 rows → `throw versionMismatch()`. When the handler loads the row first,
//         `assertVersion(expected, row.version)` gives the same 412 without a write.
//
// [DERIVED] Accepted If-Match forms: `W/"<n>"` and `"<n>"` (a weak and a strong spelling of the same
// version; the contract defines only the weak one, and clients copying a stripped ETag must not be
// turned away), comma-separated lists. `*` and any other value carry no version, so they are treated
// as an absent precondition (428), never as "match anything": `*` would bypass the concurrency check
// the contract requires on every IM route.
import { ProblemError } from '@ems/kernel';

const MAX_VERSION = 2_147_483_647; // `version int` (PostgreSQL int4)
const ENTITY_TAG = /^\s*(?:W\/)?"(0|[1-9]\d{0,9})"\s*$/;

export function formatEtag(version: number): string {
  if (!Number.isInteger(version) || version < 0 || version > MAX_VERSION)
    throw new RangeError(`version must be an int4 >= 0, got ${String(version)}`);
  return `W/"${version}"`;
}

/** Versions listed in an If-Match header; empty when absent or when no member carries a version. */
export function parseIfMatch(header: string | readonly string[] | undefined): number[] {
  if (header === undefined) return [];
  const raw = typeof header === 'string' ? header : header.join(',');
  if (raw.length > 1_024) return []; // a real precondition is a handful of short tags
  const versions: number[] = [];
  for (const member of raw.split(',')) {
    const m = ENTITY_TAG.exec(member);
    if (m === null) continue;
    const v = Number(m[1]);
    if (v <= MAX_VERSION) versions.push(v);
  }
  return versions;
}

export function preconditionRequired(): ProblemError {
  return new ProblemError('VALIDATION_PRECONDITION_REQUIRED', {
    detail: 'Send If-Match with the ETag from your last read, e.g. If-Match: W/"7".',
  });
}

export function versionMismatch(): ProblemError {
  return new ProblemError('CONFLICT_VERSION_MISMATCH', {
    detail: 'The resource changed since you read it. Fetch it again and retry.',
  });
}

/**
 * IM routes: the version(s) the client accepts, for the CAS UPDATE
 * (`… AND version = ANY($n::int[])`). Throws 428 when no usable precondition is present. RFC 9110
 * §13.1.1: the precondition holds if ANY listed tag matches.
 */
export function requireIfMatch(headers: Readonly<Record<string, unknown>>): readonly number[] {
  const value = headers['if-match'];
  const versions = parseIfMatch(
    typeof value === 'string' || Array.isArray(value) ? (value as string | string[]) : undefined,
  );
  if (versions.length === 0) throw preconditionRequired();
  return [...new Set(versions)];
}

/** 412 when the loaded row's version is not one the client accepts. */
export function assertVersion(expected: readonly number[], current: number): void {
  if (!expected.includes(current)) throw versionMismatch();
}

/** `R` routes: expose the row version as the ETag. */
export function setEtag(
  reply: { header(name: string, value: string): unknown },
  version: number,
): void {
  reply.header('etag', formatEtag(version));
}
