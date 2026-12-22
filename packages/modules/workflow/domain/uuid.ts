// UUIDv7 (RFC 9562) from Node built-ins. The workflow module has no workspace dependency on
// @ems/kernel (not linked into this package); the id shape is identical to kernel `uuidv7`.
import { randomBytes } from 'node:crypto';

export function newUuidV7(now: number = Date.now()): string {
  const b = randomBytes(16);
  b.writeUIntBE(now, 0, 6);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Nil UUID: `decided_by` of an automatic decision (AUTO_APPROVE / AUTO_REJECT) [CONF-IMPL candidate]. */
export const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000';
