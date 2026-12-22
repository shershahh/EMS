// Unit: entitlement bitmap codec and snapshot builder (R0 LLD §5.4.8, §10 `t:{tid}:ent`; ref.modules.bit_index
// CHECK 0..255, LLD-R0-DB-058). OWNER-DECISION E1 (version = SUM over ALL tenant rows), E3 (valid_until <= now
// => disabled; nextExpiry = earliest future valid_until among enabled mapped rows).
import { describe, expect, it } from 'vitest';

import {
  BITMAP_BITS,
  buildSnapshot,
  formatEntitlementValue,
  isEnabled,
  isRowEffective,
  isValidBitIndex,
  nextExpiryOf,
  parseEntitlementValue,
  setBit,
  type EntitlementRow,
} from '../domain/entitlement-bitmap.js';

const NOW = new Date('2026-12-17T10:00:00.000Z');
const at = (ms: number) => new Date(NOW.getTime() + ms);
const row = (over: Partial<EntitlementRow> & { moduleCode: string }): EntitlementRow => ({
  enabled: true,
  validUntil: null,
  version: 1,
  ...over,
});
const CATALOGUE = new Map<string, number>([
  ['CORE_HR', 0],
  ['LEAVE', 1],
  ['PAYROLL_INDIA', 3],
  ['PROCUREMENT_FACILITIES', 255],
]);

describe('bit index bounds', () => {
  it('is 256 bits; only integers 0..255 are valid', () => {
    expect(BITMAP_BITS).toBe(256);
    for (const ok of [0, 1, 127, 128, 254, 255]) expect(isValidBitIndex(ok)).toBe(true);
    for (const bad of [-1, 256, 1000, 1.5, NaN, Infinity, -Infinity])
      expect(isValidBitIndex(bad)).toBe(false);
  });

  it('setBit rejects out-of-range / non-integer indexes', () => {
    for (const bad of [-1, 256, 0.5, NaN]) expect(() => setBit(0n, bad)).toThrow(RangeError);
  });

  it('isEnabled is false (fail closed) for out-of-range indexes even on a full bitmap', () => {
    const full = (1n << 256n) - 1n;
    expect(isEnabled(full, 255)).toBe(true);
    for (const bad of [-1, 256, 300, 1.2, NaN]) expect(isEnabled(full, bad)).toBe(false);
  });
});

describe('bit order: bit 0 is the least significant bit', () => {
  it('bit 0 => value 1; bit 255 => top bit', () => {
    expect(setBit(0n, 0)).toBe(1n);
    expect(setBit(0n, 255)).toBe(1n << 255n);
    expect(isEnabled(1n, 0)).toBe(true);
    expect(isEnabled(1n, 1)).toBe(false);
  });

  it('encodes to the big-endian 64-hex rendering', () => {
    const fmt = (bitmap: bigint, version: bigint) => formatEntitlementValue({ bitmap, version });
    expect(fmt(1n, 0n)).toBe(`${'0'.repeat(63)}1:0`);
    expect(fmt(1n << 4n, 7n)).toBe(`${'0'.repeat(62)}10:7`);
    expect(fmt(1n << 255n, 1n)).toBe(`8${'0'.repeat(63)}:1`);
  });
});

describe('format / parse round trip', () => {
  it('round-trips every single bit 0..255 and a mixed bitmap', () => {
    for (let i = 0; i < 256; i++) {
      const bitmap = setBit(0n, i);
      const text = formatEntitlementValue({ bitmap, version: BigInt(i) });
      expect(text).toMatch(/^[0-9a-f]{64}:\d+$/);
      expect(parseEntitlementValue(text)).toEqual({ bitmap, version: BigInt(i) });
    }
    const mixed = setBit(setBit(setBit(0n, 0), 77), 255);
    const text = formatEntitlementValue({ bitmap: mixed, version: 123n });
    expect(parseEntitlementValue(text)).toEqual({ bitmap: mixed, version: 123n });
  });

  it('accepts the maximum int64 version and rejects one above it', () => {
    const z = '0'.repeat(64);
    expect(parseEntitlementValue(`${z}:9223372036854775807`)?.version).toBe(9223372036854775807n);
    expect(parseEntitlementValue(`${z}:9223372036854775808`)).toBeUndefined();
  });

  it('format refuses a bitmap wider than 256 bits, negative bitmap or negative version', () => {
    expect(() => formatEntitlementValue({ bitmap: 1n << 256n, version: 0n })).toThrow(RangeError);
    expect(() => formatEntitlementValue({ bitmap: -1n, version: 0n })).toThrow(RangeError);
    expect(() => formatEntitlementValue({ bitmap: 0n, version: -1n })).toThrow(RangeError);
  });

  it.each([
    ['empty', ''],
    ['no version', '0'.repeat(64)],
    ['no version (colon only)', `${'0'.repeat(64)}:`],
    ['short hex', `${'0'.repeat(63)}:1`],
    ['long hex', `${'0'.repeat(65)}:1`],
    ['uppercase hex', `${'A'.repeat(64)}:1`],
    ['non-hex', `${'g'.repeat(64)}:1`],
    ['negative version', `${'0'.repeat(64)}:-1`],
    ['leading-zero version', `${'0'.repeat(64)}:01`],
    ['decimal version', `${'0'.repeat(64)}:1.5`],
    ['non-numeric version', `${'0'.repeat(64)}:x`],
    ['20-digit version', `${'0'.repeat(64)}:12345678901234567890`],
    ['trailing whitespace', `${'0'.repeat(64)}:1 `],
    ['leading whitespace', ` ${'0'.repeat(64)}:1`],
    ['embedded newline', `${'0'.repeat(64)}:1\n`],
    ['0x prefix', `0x${'0'.repeat(62)}:1`],
    ['legacy JSON', '{"bitmap":"1","version":1}'],
  ])('malformed cached value (%s) parses to undefined (a miss)', (_n, value) => {
    expect(parseEntitlementValue(value)).toBeUndefined();
  });
});

describe('isRowEffective (E3)', () => {
  it('disabled rows are never effective; valid_until <= now is expired; null never expires', () => {
    expect(isRowEffective(row({ moduleCode: 'X', enabled: false }), NOW)).toBe(false);
    expect(isRowEffective(row({ moduleCode: 'X' }), NOW)).toBe(true);
    expect(isRowEffective(row({ moduleCode: 'X', validUntil: at(1) }), NOW)).toBe(true);
    expect(isRowEffective(row({ moduleCode: 'X', validUntil: NOW }), NOW)).toBe(false); // boundary
    expect(isRowEffective(row({ moduleCode: 'X', validUntil: at(-1) }), NOW)).toBe(false);
  });
});

describe('buildSnapshot', () => {
  it('sets the bit of each effective mapped row; empty rows => empty bitmap, version 0', () => {
    expect(buildSnapshot(CATALOGUE, [], NOW)).toEqual({ bitmap: 0n, version: 0n });
    const s = buildSnapshot(
      CATALOGUE,
      [row({ moduleCode: 'CORE_HR' }), row({ moduleCode: 'PROCUREMENT_FACILITIES' })],
      NOW,
    );
    expect(isEnabled(s.bitmap, 0)).toBe(true);
    expect(isEnabled(s.bitmap, 255)).toBe(true);
    expect(isEnabled(s.bitmap, 1)).toBe(false);
    expect(s.bitmap).toBe(1n | (1n << 255n));
  });

  it('E1: version is SUM of version over ALL rows including disabled and expired ones', () => {
    const s = buildSnapshot(
      CATALOGUE,
      [
        row({ moduleCode: 'CORE_HR', version: 2 }),
        row({ moduleCode: 'LEAVE', enabled: false, version: 3 }),
        row({ moduleCode: 'PAYROLL_INDIA', validUntil: at(-5_000), version: 5 }),
      ],
      NOW,
    );
    expect(s.version).toBe(10n);
    expect(s.bitmap).toBe(1n); // only CORE_HR effective
  });

  it('E1: rows for modules absent from the catalogue add to the version but set no bit', () => {
    const s = buildSnapshot(CATALOGUE, [row({ moduleCode: 'GHOST', version: 4 })], NOW);
    expect(s).toEqual({ bitmap: 0n, version: 4n });
  });

  it('E3: a row expiring exactly now is disabled at rebuild; a future one is enabled', () => {
    const s = buildSnapshot(
      CATALOGUE,
      [
        row({ moduleCode: 'CORE_HR', validUntil: NOW }),
        row({ moduleCode: 'LEAVE', validUntil: at(1) }),
      ],
      NOW,
    );
    expect(isEnabled(s.bitmap, 0)).toBe(false);
    expect(isEnabled(s.bitmap, 1)).toBe(true);
  });

  it('a catalogue bit index outside 0..255 cannot be set (throws rather than silently enabling)', () => {
    const build = () => buildSnapshot(new Map([['BAD', 256]]), [row({ moduleCode: 'BAD' })], NOW);
    expect(build).toThrow(RangeError);
  });
});

describe('nextExpiryOf (E3)', () => {
  it('null when there are no rows or no future valid_until', () => {
    expect(nextExpiryOf(CATALOGUE, [], NOW)).toBeNull();
    expect(
      nextExpiryOf(
        CATALOGUE,
        [row({ moduleCode: 'CORE_HR' }), row({ moduleCode: 'LEAVE', validUntil: at(-1) })],
        NOW,
      ),
    ).toBeNull();
  });

  it('is the minimum strictly-future valid_until among enabled, mapped rows', () => {
    const next = nextExpiryOf(
      CATALOGUE,
      [
        row({ moduleCode: 'CORE_HR', validUntil: at(5_000) }),
        row({ moduleCode: 'LEAVE', validUntil: at(2_000) }), // the answer
        row({ moduleCode: 'PAYROLL_INDIA', validUntil: at(1_000), enabled: false }), // disabled: ignored
        row({ moduleCode: 'GHOST', validUntil: at(500) }), // unmapped: ignored
        row({ moduleCode: 'PROCUREMENT_FACILITIES', validUntil: NOW }), // == now: not future
        row({ moduleCode: 'PROCUREMENT_FACILITIES', validUntil: at(-9_000) }), // past
      ],
      NOW,
    );
    expect(next?.getTime()).toBe(at(2_000).getTime());
  });
});
