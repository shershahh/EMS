// Wire primitives for EMS contracts (R0 LLD §4.5 DTO rules: UUIDv7 strings, ISO-8601 timestamps with
// offset, camelCase). Decisions that close the S03-C2a open items (CONF-IMPL-R0-11):
//   O2 numeric(20,4) travels as a decimal STRING (same rule as MoneyString, §4.5): JSON numbers lose
//      precision beyond 2^53.
//   O3 sha256 travels as 64 lowercase hex chars (same encoding as the envelope `payloadHash`, §9.2).
import { z } from 'zod';

/** Any RFC 4122 UUID: payload ids reference rows that already exist, whatever generated them. */
export const Uuid = z.uuid();

/** UUIDv7 (version nibble 7, RFC 4122 variant): ids minted by EMS, e.g. the envelope `tenantId`. */
export const Uuid7 = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, 'not a UUIDv7');

export const IsoDateTime = z.iso.datetime({ offset: true });
export const IsoDate = z.iso.date();

/** numeric(20,4): at most 16 integer digits and 4 decimals, as a string (O2). */
export const DecimalString = z
  .string()
  .regex(/^-?\d{1,16}(\.\d{1,4})?$/, 'not a numeric(20,4) string');

/** sha256 digest, lowercase hex (O3). */
export const HexSha256 = z.string().regex(/^[0-9a-f]{64}$/, 'not a lowercase hex sha256');
