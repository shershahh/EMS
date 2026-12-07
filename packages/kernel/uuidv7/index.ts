// UUIDv7 (RFC 9562 §5.7) — R0 LLD §6.1: every `id uuid` is an application-generated UUIDv7 from
// `packages/kernel/uuidv7` (PostgreSQL 16 has no native UUIDv7; Phase 0 §F.2 [LLD-DECISION]).
//
// Layout: 48-bit Unix epoch milliseconds | ver=0111 | rand_a 12 bits | var=10 | rand_b 62 bits.
// rand_a is a monotonic counter (RFC 9562 §6.2 method 1, "fixed-length dedicated counter"): within one
// millisecond, and when the clock steps backwards, the counter increments so ids from this process
// always sort strictly ascending. On counter overflow the timestamp advances by 1 ms. The counter
// restarts at a random value below 2^11 each new millisecond, leaving headroom before overflow.
// rand_b is 62 bits from the CSPRNG (node:crypto), never Math.random.
import { randomBytes, randomInt } from 'node:crypto';

const HEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_TIMESTAMP = 2 ** 48 - 1;
const COUNTER_MAX = 0xfff;

let lastMs = -1;
let counter = 0;

function nextTimestampAndCounter(nowMs: number): { ms: number; seq: number } {
  // Compute first, commit state only when valid: a rejected call never moves the clock.
  let ms: number;
  let seq: number;
  if (nowMs > lastMs) {
    ms = nowMs;
    seq = randomInt(0, 0x800);
  } else if (counter < COUNTER_MAX) {
    ms = lastMs;
    seq = counter + 1; // same millisecond, or the clock went backwards: stay monotonic
  } else {
    ms = lastMs + 1; // counter exhausted: borrow the next millisecond
    seq = randomInt(0, 0x800);
  }
  if (ms > MAX_TIMESTAMP) throw new RangeError('UUIDv7 timestamp overflow');
  lastMs = ms;
  counter = seq;
  return { ms, seq };
}

function format(ms: number, seq: number, rand: Uint8Array): string {
  const b = new Uint8Array(16);
  // 48-bit big-endian timestamp (split: JS bitwise ops are 32-bit)
  const high = Math.floor(ms / 2 ** 16);
  const low = ms % 2 ** 16;
  b[0] = (high >>> 24) & 0xff;
  b[1] = (high >>> 16) & 0xff;
  b[2] = (high >>> 8) & 0xff;
  b[3] = high & 0xff;
  b[4] = (low >>> 8) & 0xff;
  b[5] = low & 0xff;
  b[6] = 0x70 | ((seq >>> 8) & 0x0f); // version 7 + counter high nibble
  b[7] = seq & 0xff;
  b[8] = 0x80 | ((rand[0] ?? 0) & 0x3f); // variant 10 + 6 random bits
  for (let i = 9; i < 16; i++) b[i] = rand[i - 8] ?? 0;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Generates a UUIDv7 for the given clock reading (exposed for deterministic tests). */
export function uuidv7At(nowMs: number): string {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new RangeError('invalid timestamp');
  const { ms, seq } = nextTimestampAndCounter(nowMs);
  return format(ms, seq, randomBytes(8));
}

/** Generates a UUIDv7 from the current wall clock. */
export function uuidv7(): string {
  return uuidv7At(Date.now());
}

/** True for any RFC 9562 UUID in canonical lowercase hyphenated form. */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value);
}

/** True only for a canonical lowercase UUID of version 7 and the RFC variant. */
export function isUuidV7(value: unknown): value is string {
  return typeof value === 'string' && V7.test(value);
}

/** Milliseconds since the Unix epoch encoded in a UUIDv7. */
export function uuidv7Timestamp(id: string): number {
  if (!isUuidV7(id)) throw new TypeError('not a UUIDv7');
  return parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}
