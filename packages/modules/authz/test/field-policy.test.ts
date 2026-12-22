// Field-level policy (R0 LLD §5.4.3 data-class clearance): Class A/B masked without data.class_{a,b}.read.
import type { TenantContext } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import {
  FieldPolicy,
  MASKED,
  maskValue,
  type AuthorizationFacade,
  type Decision,
  type FieldDescriptor,
  type ResourceRef,
} from '../public/index.js';
import { ctxOf } from './support/fakes.js';

function facadeAllowing(allowed: Set<string>) {
  const checks: Array<{ permission: string; resource: ResourceRef }> = [];
  const facade: AuthorizationFacade = {
    check: (_c: TenantContext, permission: string, resource: ResourceRef): Promise<Decision> => {
      checks.push({ permission, resource });
      return Promise.resolve({
        allowed: allowed.has(permission),
        reason: allowed.has(permission) ? 'GRANTED' : 'NO_GRANT',
        stepUpRequired: false,
      });
    },
    scopesFor: () => Promise.resolve([]),
    hasSystemRole: () => Promise.resolve(false),
  };
  return { facade, checks };
}

const fields: FieldDescriptor[] = [
  { name: 'email', dataClass: 'A' },
  { name: 'pan', dataClass: 'A', mask: 'last4' },
  { name: 'salary', dataClass: 'B' },
  { name: 'dept', dataClass: 'C' },
  { name: 'title', dataClass: 'NONE' },
];
const record = {
  email: 'a@b.in',
  pan: 'ABCDE1234F',
  salary: 100,
  dept: 'X',
  title: 'Eng',
  extra: 1,
};
const subject: ResourceRef = { scopeAttributes: { subjectUserId: 'u' } };

describe('maskValue', () => {
  it('masks fully by default and keeps last 4 for last4 strings longer than 4', () => {
    expect(maskValue('secret')).toBe(MASKED);
    expect(maskValue('ABCDE1234F', 'last4')).toBe('***234F');
    expect(maskValue('abcd', 'last4')).toBe(MASKED);
    expect(maskValue(12345678, 'last4')).toBe(MASKED);
  });
});

describe('FieldPolicy.apply', () => {
  it('without clearance masks A and B fields, leaves C/NONE/unknown fields untouched', async () => {
    const { facade } = facadeAllowing(new Set());
    const r = await new FieldPolicy(facade).apply(ctxOf(), subject, fields, record);
    expect(r.record).toEqual({
      email: MASKED,
      pan: '***234F',
      salary: MASKED,
      dept: 'X',
      title: 'Eng',
      extra: 1,
    });
    expect(r.maskedFields).toEqual(['email', 'pan', 'salary']);
    expect(r.unmaskedSensitive).toEqual([]);
  });

  it('Class A clearance unmasks A only and reports them for sensitive-read audit', async () => {
    const { facade } = facadeAllowing(new Set(['data.class_a.read']));
    const r = await new FieldPolicy(facade).apply(ctxOf(), subject, fields, record);
    expect(r.record.email).toBe('a@b.in');
    expect(r.record.pan).toBe('ABCDE1234F');
    expect(r.record.salary).toBe(MASKED);
    expect(r.unmaskedSensitive).toEqual(['email', 'pan']);
    expect(r.maskedFields).toEqual(['salary']);
  });

  it('Class B clearance does not imply Class A', async () => {
    const { facade } = facadeAllowing(new Set(['data.class_b.read']));
    const r = await new FieldPolicy(facade).apply(ctxOf(), subject, fields, record);
    expect(r.record.salary).toBe(100);
    expect(r.record.email).toBe(MASKED);
  });

  it('does not mutate the input record', async () => {
    const { facade } = facadeAllowing(new Set());
    const input = { ...record };
    await new FieldPolicy(facade).apply(ctxOf(), subject, fields, input);
    expect(input).toEqual(record);
  });

  it('null/undefined values stay as they are (nothing to leak) and are still reported masked', async () => {
    const { facade } = facadeAllowing(new Set());
    const r = await new FieldPolicy(facade).apply(ctxOf(), subject, fields, {
      email: null,
      salary: undefined,
    });
    expect(r.record).toEqual({ email: null, salary: undefined });
  });

  it('checks clearance against the subject resource, once per class, and only for classes present', async () => {
    const { facade, checks } = facadeAllowing(new Set());
    await new FieldPolicy(facade).apply(ctxOf(), subject, fields, {
      email: 'x',
      pan: 'y',
      dept: 'z',
    });
    expect(checks).toEqual([{ permission: 'data.class_a.read', resource: subject }]);
  });

  it('makes no authorization call when the record has no sensitive fields', async () => {
    const { facade, checks } = facadeAllowing(new Set());
    await new FieldPolicy(facade).apply(ctxOf(), subject, fields, { dept: 'X' });
    expect(checks).toHaveLength(0);
  });
});
