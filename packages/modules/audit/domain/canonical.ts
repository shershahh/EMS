// Canonical audit row encoding and hash chain — R0 LLD §5.4.5, §13.4 ([BP] §1.4):
//   hash = SHA-256(prev_hash ‖ JCS(row without hash / prev_hash / chained_at)),  genesis prev_hash = 0^32
// The LLD fixes the hash and the excluded columns but is silent on how bytea, timestamptz, text[] and
// null appear inside JCS (open item A1). Decision A1 (CONF-IMPL-R0-12) — one encoding for the tenant
// chain and the platform chain, so an external verifier needs one rule set:
//   * keys are the DB column names (snake_case); every column except the excluded ones is present;
//   * bytea → lowercase hex string; null → JSON null (key present); text[] → JSON array of strings;
//   * timestamptz → ISO-8601 in UTC with exactly six fractional digits (PostgreSQL's microsecond
//     precision), "YYYY-MM-DDTHH:MM:SS.ffffffZ" — produced by PostgreSQL, never by a JS Date (JS has
//     millisecond precision and would silently truncate);
//   * bigint seq → JSON integer (the chain would need 2^53 rows per tenant to overflow it);
//   * inet → its text form; jsonb → the JSON value, canonicalised recursively;
//   * JCS = RFC 8785 for these shapes: object keys sorted by UTF-16 code units, no whitespace, JSON string
//     escaping as JSON.stringify, integers only (no floats appear in any audited column).
import { createHash } from 'node:crypto';

import { canonicalJson } from '@ems/kernel';

export const GENESIS_HASH: Buffer = Buffer.alloc(32);
/** PostgreSQL expression producing the canonical timestamp text (A1). */
export const CANONICAL_TS_SQL = `'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`;

const HEX64 = /^[0-9a-f]{64}$/;
const TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** One tenant-chain row as hashed (`app.audit_events` minus hash, prev_hash, chained_at). */
export interface TenantAuditRow {
  readonly tenant_id: string;
  readonly seq: number;
  readonly actor_type: string;
  readonly actor_id: string;
  readonly action: string;
  readonly resource_type: string;
  readonly resource_id: string;
  readonly before_hash: string | null; // hex
  readonly after_hash: string | null; // hex
  readonly sensitive_read: boolean;
  readonly fields_read: readonly string[] | null;
  readonly reason: string | null;
  readonly correlation_id: string;
  readonly source_channel: string;
  readonly client_ip_enc: string | null; // hex
  readonly user_agent_sha256: string | null; // hex
  readonly at: string; // canonical timestamp
}

/** One platform-chain row as hashed (`control.platform_audit_events` minus hash, prev_hash). */
export interface PlatformAuditRow {
  readonly seq: number;
  readonly actor_type: string;
  readonly actor_id: string;
  readonly action: string;
  readonly target_tenant_id: string | null;
  readonly resource_type: string;
  readonly resource_id: string;
  readonly detail: Readonly<Record<string, unknown>>;
  readonly correlation_id: string;
  readonly source_ip: string | null;
  readonly at: string; // canonical timestamp
}

export class AuditEncodingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuditEncodingError';
  }
}

function assertEncoded(row: TenantAuditRow | PlatformAuditRow): void {
  if (!TS.test(row.at)) throw new AuditEncodingError(`timestamp is not canonical (A1): ${row.at}`);
  if (!Number.isSafeInteger(row.seq) || row.seq < 1)
    throw new AuditEncodingError('seq must be a positive safe integer');
  for (const [k, v] of Object.entries(row)) {
    if (
      /(^|_)(hash|enc|sha256)$/.test(k) &&
      v !== null &&
      !(typeof v === 'string' && /^([0-9a-f]{2})+$/.test(v))
    )
      throw new AuditEncodingError(`${k} must be lowercase hex or null (A1)`);
  }
}

export function canonicalAuditJson(row: TenantAuditRow | PlatformAuditRow): string {
  assertEncoded(row);
  return canonicalJson(row);
}

/** `SHA-256(prev_hash ‖ JCS(row))`. */
export function chainHash(prev: Buffer, row: TenantAuditRow | PlatformAuditRow): Buffer {
  if (prev.length !== 32) throw new AuditEncodingError('prev_hash must be 32 bytes');
  return createHash('sha256').update(prev).update(canonicalAuditJson(row), 'utf8').digest();
}

export const toHex = (b: Uint8Array | null | undefined): string | null =>
  b === null || b === undefined ? null : Buffer.from(b).toString('hex');

export function isHex64(s: string | null): boolean {
  return s !== null && HEX64.test(s);
}

export interface ChainLink<R> {
  readonly row: R;
  readonly prev_hash: string; // hex
  readonly hash: string; // hex
}

export interface ChainVerification {
  readonly ok: boolean;
  readonly checked: number;
  readonly headHash: string;
  /** First seq at which the chain breaks, with the reason. */
  readonly firstBad?: { readonly seq: number; readonly reason: 'GAP' | 'PREV_HASH' | 'HASH' };
}

/**
 * Independent chain verification (API-046 core): recomputes every hash from the rows alone. `startPrev`
 * is the hash before the first row (genesis for a full chain, or the last exported head for a suffix) and
 * `startSeq` the seq expected first.
 */
export function verifyChain<R extends TenantAuditRow | PlatformAuditRow>(
  links: readonly ChainLink<R>[],
  startPrev: Buffer = GENESIS_HASH,
  startSeq = 1,
): ChainVerification {
  let prev = startPrev.toString('hex');
  let expected = startSeq;
  for (const l of links) {
    if (l.row.seq !== expected)
      return {
        ok: false,
        checked: expected - startSeq,
        headHash: prev,
        firstBad: { seq: l.row.seq, reason: 'GAP' },
      };
    if (l.prev_hash !== prev)
      return {
        ok: false,
        checked: expected - startSeq,
        headHash: prev,
        firstBad: { seq: l.row.seq, reason: 'PREV_HASH' },
      };
    const h = chainHash(Buffer.from(prev, 'hex'), l.row).toString('hex');
    if (h !== l.hash)
      return {
        ok: false,
        checked: expected - startSeq,
        headHash: prev,
        firstBad: { seq: l.row.seq, reason: 'HASH' },
      };
    prev = h;
    expected += 1;
  }
  return { ok: true, checked: links.length, headHash: prev };
}
