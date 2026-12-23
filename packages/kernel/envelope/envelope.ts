// Signed job envelope — R0 LLD §9.2 ([BP] §1.1 + [LLD-DECISION] additions), verified at every worker
// (§7 "Workers (all queues)" row, TEST-017). Minted only by EnqueueService / the relay.
//
//   hmac = HMAC-SHA256(envelopeKey[kid], JCS(envelope without hmac))
//   payloadHash = SHA-256 hex of JCS(payload)                       [DERIVED: §9.2 names the field only]
//   keys: held by the secret store, two active kids, 90-day rotation, 48 h overlap (> the 24 h expiry);
//   this module sees them only through `EnvelopeKeyring` (D-3 closed as a port: no vendor assumed).
//
// Verification fails permanently (the job goes to the DLQ and raises SYSTEM_ENVELOPE_INVALID): missing,
// malformed, expired (`iat` older than 24 h), unknown kid, bad HMAC, payload hash mismatch, tenant ≠ event
// tenant. `iat` more than 60 s in the future is also refused [DERIVED: clock-skew bound].
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import { JobEnvelope, type UnsignedJobEnvelope } from '@ems/contracts';

export const ENVELOPE_MAX_AGE_SECONDS = 24 * 60 * 60;
export const ENVELOPE_MAX_FUTURE_SKEW_SECONDS = 60;

/** Reads envelope keys from the secret store (or, in tests, from memory). */
export interface EnvelopeKeyring {
  /** The kid new envelopes are signed with. */
  activeKid(): string;
  /** Key bytes for a kid, `undefined` when the kid is unknown/retired. */
  key(kid: string): Buffer | undefined;
}

export class StaticEnvelopeKeyring implements EnvelopeKeyring {
  readonly #keys: ReadonlyMap<string, Buffer>;
  readonly #active: string;
  constructor(active: string, keys: Readonly<Record<string, Buffer>>) {
    this.#keys = new Map(Object.entries(keys));
    this.#active = active;
    const k = this.#keys.get(active);
    if (!k) throw new Error(`active envelope kid ${active} has no key`);
    for (const [kid, key] of this.#keys) {
      if (key.length < 32) throw new Error(`envelope key ${kid} is shorter than 32 bytes`);
    }
  }
  activeKid(): string {
    return this.#active;
  }
  key(kid: string): Buffer | undefined {
    return this.#keys.get(kid);
  }
}

/**
 * Keyring from a secret-store-injected JSON document `{"active":"k1","keys":{"k1":"<base64>"}}`
 * (for example mounted as an environment variable or file). Never logged; errors never echo it.
 */
export function envelopeKeyringFromJson(json: string): EnvelopeKeyring {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('envelope keyring document is not valid JSON');
  }
  const doc = parsed as { active?: unknown; keys?: Record<string, unknown> };
  if (typeof doc.active !== 'string' || typeof doc.keys !== 'object' || doc.keys === null) {
    throw new Error('envelope keyring document must be {"active": kid, "keys": {kid: base64}}');
  }
  const keys: Record<string, Buffer> = {};
  for (const [kid, b64] of Object.entries(doc.keys)) {
    if (typeof b64 !== 'string') throw new Error(`envelope key ${kid} must be a base64 string`);
    keys[kid] = Buffer.from(b64, 'base64');
  }
  return new StaticEnvelopeKeyring(doc.active, keys);
}

/** RFC 8785-style canonical JSON for the value shapes used here (no floats beyond JSON integers). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(',')}}`;
}

export function payloadHash(payload: unknown): string {
  return createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

function mac(key: Buffer, unsigned: UnsignedJobEnvelope): string {
  return createHmac('sha256', key).update(canonicalJson(unsigned)).digest('hex');
}

export interface MintInput {
  readonly tenantId: string;
  readonly actorId: string;
  readonly actorType: UnsignedJobEnvelope['actorType'];
  readonly jobName: string;
  readonly payload: unknown;
  /** Seconds since epoch; injectable for tests. */
  readonly nowSeconds?: number;
}

export function mintEnvelope(keyring: EnvelopeKeyring, input: MintInput): JobEnvelope {
  const kid = keyring.activeKid();
  const key = keyring.key(kid);
  if (!key) throw new Error(`active envelope kid ${kid} has no key`);
  const unsigned: UnsignedJobEnvelope = {
    v: 1,
    kid,
    tenantId: input.tenantId,
    actorId: input.actorId,
    actorType: input.actorType,
    iat: input.nowSeconds ?? Math.floor(Date.now() / 1000),
    nonce: randomBytes(16).toString('base64url'), // 16 bytes -> 22 chars, no padding
    jobName: input.jobName,
    payloadHash: payloadHash(input.payload),
  };
  return JobEnvelope.parse({ ...unsigned, hmac: mac(key, unsigned) });
}

export type EnvelopeFailure =
  | 'MISSING'
  | 'MALFORMED'
  | 'UNKNOWN_KID'
  | 'BAD_HMAC'
  | 'EXPIRED'
  | 'NOT_YET_VALID'
  | 'PAYLOAD_HASH_MISMATCH'
  | 'TENANT_MISMATCH'
  | 'JOB_NAME_MISMATCH';

/** Permanent failure: never retried; the job goes to `{queue}.dlq` and alerts `SYSTEM_ENVELOPE_INVALID`. */
export class EnvelopeInvalidError extends Error {
  readonly code = 'SYSTEM_ENVELOPE_INVALID';
  constructor(readonly reason: EnvelopeFailure) {
    super(`job envelope invalid: ${reason}`);
    this.name = 'EnvelopeInvalidError';
  }
}

export interface VerifyInput {
  readonly envelope: unknown;
  readonly payload: unknown;
  /** The event/job tenant the envelope must be bound to. */
  readonly tenantId: string;
  /** When given, the envelope must have been minted for this job name (a consumer cannot be fed another consumer's job). */
  readonly jobName?: string;
  readonly nowSeconds?: number;
}

/** Returns the verified envelope or throws {@link EnvelopeInvalidError}. */
export function verifyEnvelope(keyring: EnvelopeKeyring, input: VerifyInput): JobEnvelope {
  if (input.envelope === undefined || input.envelope === null)
    throw new EnvelopeInvalidError('MISSING');
  const parsed = JobEnvelope.safeParse(input.envelope);
  if (!parsed.success) throw new EnvelopeInvalidError('MALFORMED');
  const env = parsed.data;
  const key = keyring.key(env.kid);
  if (!key) throw new EnvelopeInvalidError('UNKNOWN_KID');

  const { hmac, ...unsigned } = env;
  const expected = Buffer.from(mac(key, unsigned), 'hex');
  const given = Buffer.from(hmac, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new EnvelopeInvalidError('BAD_HMAC');
  }

  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (now - env.iat > ENVELOPE_MAX_AGE_SECONDS) throw new EnvelopeInvalidError('EXPIRED');
  if (env.iat - now > ENVELOPE_MAX_FUTURE_SKEW_SECONDS)
    throw new EnvelopeInvalidError('NOT_YET_VALID');
  if (env.payloadHash !== payloadHash(input.payload))
    throw new EnvelopeInvalidError('PAYLOAD_HASH_MISMATCH');
  if (env.tenantId !== input.tenantId) throw new EnvelopeInvalidError('TENANT_MISMATCH');
  if (input.jobName !== undefined && env.jobName !== input.jobName)
    throw new EnvelopeInvalidError('JOB_NAME_MISMATCH');
  return env;
}
