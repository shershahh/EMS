// Unit: pure org validation (R0 LLD §5.4.4 invariants; DB-031..035 CHECKs mirrored in the domain).
import { ProblemError } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import {
  MAX_CUSTOM_FIELDS_BYTES,
  Violations,
  activeAt,
  assertKnownKeys,
  assertUuid,
  invariant,
  isIanaZone,
  isIsoDate,
  isUuid,
  parentKindAllowed,
} from '../domain/validation.js';

const errorsOf = (fn: (v: Violations) => void) => {
  const v = new Violations();
  fn(v);
  try {
    v.throwIfAny();
  } catch (e) {
    expect(e).toBeInstanceOf(ProblemError);
    expect((e as ProblemError).code).toBe('VALIDATION_FAILED');
    return ((e as ProblemError).errors ?? []).map((x) => x.path);
  }
  return [];
};

describe('isIsoDate', () => {
  it.each(['2026-01-01', '2024-02-29', '2026-12-31'])('accepts %s', (d) => {
    expect(isIsoDate(d)).toBe(true);
  });
  it.each(['2026-02-30', '2025-02-29', '2026-13-01', '26-01-01', '2026-1-1', '', 20260101, null])(
    'rejects %s',
    (d) => {
      expect(isIsoDate(d)).toBe(false);
    },
  );
});

describe('isUuid / isIanaZone', () => {
  it('requires lowercase canonical uuid', () => {
    expect(isUuid('00000000-0000-7000-8000-00000000000a')).toBe(true);
    expect(isUuid('00000000-0000-7000-8000-00000000000A')).toBe(false);
    expect(isUuid('nope')).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });
  it('validates IANA zones', () => {
    expect(isIanaZone('Asia/Kolkata')).toBe(true);
    expect(isIanaZone('Mars/Olympus')).toBe(false);
    expect(isIanaZone('')).toBe(false);
    expect(isIanaZone(5)).toBe(false);
  });
});

describe('Violations', () => {
  it('collects every violation with its path', () => {
    const paths = errorsOf((v) => {
      v.code('code', 'bad code!');
      v.text('name', '   ');
      v.pan('pan', 'abcde1234f');
      v.gstin('gstin', 'short');
      v.month('m', 13);
      v.month('m2', 1.5);
      v.country('c', 'in');
      v.zone('z', 'Nope/Zone');
      v.date('d', '2026-02-30');
      v.uuid('u', 'x');
    });
    expect(paths).toEqual(['code', 'name', 'pan', 'gstin', 'm', 'm2', 'c', 'z', 'd', 'u']);
  });

  it('accepts valid values', () => {
    expect(
      errorsOf((v) => {
        v.code('code', 'ENG-1.a_b');
        v.text('name', 'Engineering');
        v.pan('pan', 'ABCDE1234F');
        v.gstin('gstin', '29ABCDE1234F1Z5');
        v.month('m', 4);
        v.country('c', 'IN');
        v.zone('z', 'Asia/Kolkata');
        v.date('d', '2026-02-28');
      }),
    ).toEqual([]);
  });

  it('boundaries: code length 64 ok / 65 bad; text 200 ok / 201 bad', () => {
    expect(errorsOf((v) => v.code('c', 'a'.repeat(64)))).toEqual([]);
    expect(errorsOf((v) => v.code('c', 'a'.repeat(65)))).toEqual(['c']);
    expect(errorsOf((v) => v.code('c', '-a'))).toEqual(['c']);
    expect(errorsOf((v) => v.text('t', 'a'.repeat(200)))).toEqual([]);
    expect(errorsOf((v) => v.text('t', 'a'.repeat(201)))).toEqual(['t']);
  });

  it('customFields: object only and size capped at 8192 bytes', () => {
    expect(errorsOf((v) => v.customFields('cf', { a: 1 }))).toEqual([]);
    expect(errorsOf((v) => v.customFields('cf', []))).toEqual(['cf']);
    expect(errorsOf((v) => v.customFields('cf', null))).toEqual(['cf']);
    expect(errorsOf((v) => v.customFields('cf', 'x'))).toEqual(['cf']);
    const big = { k: 'x'.repeat(MAX_CUSTOM_FIELDS_BYTES) };
    expect(errorsOf((v) => v.customFields('cf', big))).toEqual(['cf']);
  });

  it('assertKnownKeys flags unknown patch fields (no silent drops)', () => {
    const paths = errorsOf((v) => assertKnownKeys({ name: 'x', code: 'y', foo: 1 }, ['name'], v));
    expect(paths).toEqual(['code', 'foo']);
  });

  it('assertUuid throws VALIDATION_FAILED', () => {
    expect(() => assertUuid('id', 'zzz')).toThrowError(ProblemError);
  });
});

describe('hierarchy rules', () => {
  it('parentKindAllowed: department only under department; team under either', () => {
    expect(parentKindAllowed('DEPARTMENT', 'DEPARTMENT')).toBe(true);
    expect(parentKindAllowed('DEPARTMENT', 'TEAM')).toBe(false);
    expect(parentKindAllowed('TEAM', 'DEPARTMENT')).toBe(true);
    expect(parentKindAllowed('TEAM', 'TEAM')).toBe(true);
  });

  it('activeAt is half-open [from, to)', () => {
    const r = { effectiveFrom: '2026-01-01', effectiveTo: '2026-06-01' };
    expect(activeAt(r, '2025-12-31')).toBe(false);
    expect(activeAt(r, '2026-01-01')).toBe(true);
    expect(activeAt(r, '2026-05-31')).toBe(true);
    expect(activeAt(r, '2026-06-01')).toBe(false);
    expect(activeAt({ effectiveFrom: '2026-01-01', effectiveTo: null }, '2999-01-01')).toBe(true);
  });

  it('invariant() yields DOMAIN_INVARIANT_VIOLATED carrying the rule', () => {
    const e = invariant('some rule');
    expect(e.code).toBe('DOMAIN_INVARIANT_VIOLATED');
    expect(e.detail ?? '').toContain('some rule');
  });
});
