// Entitlement bitmap codec (R0 LLD §5.4.8: bitmap `t:{tenantId}:ent`, bit index = `ref.modules.bit_index`).
// ref.modules.bit_index is CHECK 0..255 (LLD-R0-DB-058), so the bitmap is 256 bits.
// [DERIVED] wire encoding (LLD §10 says only "entitlement bitmap + version"): the value is
//   `{64 lowercase hex chars}:{version}`   — bit i is bit (i mod 4) of hex digit (63 - floor(i/4)),
// i.e. the hex string is the big-endian rendering of a 256-bit integer with bit 0 least significant.
// `version` is a non-negative decimal integer (E1: SUM of the tenant's tenant_entitlements.version).

export const BITMAP_BITS = 256;
const HEX_LEN = BITMAP_BITS / 4;
const VALUE = /^([0-9a-f]{64}):(0|[1-9][0-9]{0,18})$/;

export interface EntitlementSnapshot {
  readonly bitmap: bigint;
  readonly version: bigint;
}

/** Fail closed: anything that is not an integer in 0..255 is never enabled / never settable. */
export function isValidBitIndex(bitIndex: number): boolean {
  return Number.isInteger(bitIndex) && bitIndex >= 0 && bitIndex < BITMAP_BITS;
}

export function setBit(bitmap: bigint, bitIndex: number): bigint {
  if (!isValidBitIndex(bitIndex)) throw new RangeError('bit index must be an integer in 0..255');
  return bitmap | (1n << BigInt(bitIndex));
}

export function isEnabled(bitmap: bigint, bitIndex: number): boolean {
  if (!isValidBitIndex(bitIndex)) return false;
  return ((bitmap >> BigInt(bitIndex)) & 1n) === 1n;
}

export function formatEntitlementValue(snapshot: EntitlementSnapshot): string {
  if (snapshot.bitmap < 0n || snapshot.bitmap >> BigInt(BITMAP_BITS) !== 0n)
    throw new RangeError('bitmap must fit in 256 bits');
  if (snapshot.version < 0n) throw new RangeError('version must be non-negative');
  return `${snapshot.bitmap.toString(16).padStart(HEX_LEN, '0')}:${snapshot.version.toString()}`;
}

/** `undefined` for anything malformed (treated as a cache miss by callers). */
export function parseEntitlementValue(value: string): EntitlementSnapshot | undefined {
  const m = VALUE.exec(value);
  if (!m) return undefined;
  const version = BigInt(m[2]!);
  if (version > 0x7fffffffffffffffn) return undefined;
  return { bitmap: BigInt(`0x${m[1]!}`), version };
}

export interface ModuleBit {
  readonly code: string;
  readonly bitIndex: number;
}

export interface EntitlementRow {
  readonly moduleCode: string;
  readonly enabled: boolean;
  readonly validUntil: Date | null;
  readonly version: number;
}

/** A row is effective at `now` when enabled and not expired (E3: `valid_until <= now` => disabled). */
export function isRowEffective(row: EntitlementRow, now: Date): boolean {
  return row.enabled && (row.validUntil === null || row.validUntil.getTime() > now.getTime());
}

/**
 * Builds the snapshot from the catalogue and a tenant's rows. Rows for module codes absent from the
 * catalogue are ignored (cannot be mapped to a bit). Version = SUM(version) over ALL the tenant's rows
 * (E1, including disabled/expired rows).
 */
export function buildSnapshot(
  modules: ReadonlyMap<string, number>,
  rows: readonly EntitlementRow[],
  now: Date,
): EntitlementSnapshot {
  let bitmap = 0n;
  let version = 0n;
  for (const row of rows) {
    version += BigInt(row.version);
    const bit = modules.get(row.moduleCode);
    if (bit !== undefined && isRowEffective(row, now)) bitmap = setBit(bitmap, bit);
  }
  return { bitmap, version };
}

/** Earliest `valid_until` strictly in the future among enabled rows with a mapped module (E3). */
export function nextExpiryOf(
  modules: ReadonlyMap<string, number>,
  rows: readonly EntitlementRow[],
  now: Date,
): Date | null {
  let min: Date | null = null;
  for (const row of rows) {
    if (!row.enabled || row.validUntil === null || !modules.has(row.moduleCode)) continue;
    if (row.validUntil.getTime() <= now.getTime()) continue;
    if (min === null || row.validUntil.getTime() < min.getTime()) min = row.validUntil;
  }
  return min;
}
