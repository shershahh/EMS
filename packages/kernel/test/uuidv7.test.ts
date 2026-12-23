// S01-C3 unit: UUIDv7 (RFC 9562 §5.7, §6.2 method 1) — R0 LLD §6.1 application-generated ids.
import { describe, expect, it } from 'vitest';

import { isUuid, isUuidV7, uuidv7, uuidv7At, uuidv7Timestamp } from '../uuidv7/index.js';

describe('uuidv7', () => {
  it('emits canonical lowercase version-7, RFC-variant UUIDs', () => {
    for (let i = 0; i < 1000; i++) {
      const id = uuidv7();
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(isUuidV7(id)).toBe(true);
    }
  });

  it('is strictly monotonic within a millisecond and across a backwards clock step', () => {
    const base = Date.now() + 60_000;
    const ids = [uuidv7At(base)];
    for (let i = 0; i < 5000; i++) ids.push(uuidv7At(base)); // same ms: counter, then borrowed ms
    ids.push(uuidv7At(base - 5_000)); // clock stepped back
    for (let i = 1; i < ids.length; i++) expect(ids[i]! > ids[i - 1]!).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(uuidv7Timestamp(ids.at(-1)!)).toBeGreaterThanOrEqual(base);
  });

  // Same assertion; the per-test timeout only absorbs a CPU-starved CI runner (it timed out at the 5 s default).
  it('generates 100 000 unique ids', { timeout: 30_000 }, () => {
    const set = new Set<string>();
    for (let i = 0; i < 100_000; i++) set.add(uuidv7());
    expect(set.size).toBe(100_000);
  });

  it('rejects invalid timestamps', () => {
    expect(() => uuidv7At(-1)).toThrow(RangeError);
    expect(() => uuidv7At(1.5)).toThrow(RangeError);
    expect(() => uuidv7At(2 ** 48)).toThrow(RangeError);
  });

  it('validators accept canonical forms only', () => {
    expect(isUuid('0193a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5b')).toBe(true); // v4: a UUID, not v7
    expect(isUuidV7('0193a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5b')).toBe(false);
    for (const bad of [
      '0193A1B2-C3D4-7E5F-8A9B-0C1D2E3F4A5B', // uppercase
      '0193a1b2c3d47e5f8a9b0c1d2e3f4a5b', // no hyphens
      '0193a1b2-c3d4-7e5f-7a9b-0c1d2e3f4a5b', // wrong variant
      "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'; --",
      '',
      42,
      null,
    ]) {
      expect(isUuidV7(bad)).toBe(false);
    }
    expect(() => uuidv7Timestamp('nope')).toThrow(TypeError);
  });

  // Last: it moves the process-wide monotonic clock into the future (year 2039).
  it('encodes the millisecond timestamp in the first 48 bits', () => {
    const ms = 0x0200_0000_0000;
    expect(uuidv7At(ms).slice(0, 13)).toBe('02000000-0000');
    expect(uuidv7Timestamp(uuidv7At(ms + 10_000))).toBe(ms + 10_000);
  });
});
