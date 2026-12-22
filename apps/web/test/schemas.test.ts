// Unit: client form schemas (R0 LLD §12). They mirror only unambiguous server rules; messages are i18n keys.
import { describe, expect, it } from 'vitest';

import { en } from '../src/i18n/en.js';
import {
  costCentreSchema,
  inviteUserSchema,
  legalEntitySchema,
  locationSchema,
  provisionTenantSchema,
  workflowDefinitionSchema,
} from '../src/forms/schemas.js';

const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }): string[] =>
  r.success ? [] : (r.error?.issues.map((i) => i.message) ?? []);

describe('form schemas', () => {
  it('invite: requires a valid e-mail and a supported locale', () => {
    expect(
      inviteUserSchema.safeParse({ email: 'a@b.test', displayName: '', locale: 'hi' }).success,
    ).toBe(true);
    expect(
      messages(inviteUserSchema.safeParse({ email: '', displayName: '', locale: 'en' })),
    ).toContain('form.required');
    expect(
      messages(inviteUserSchema.safeParse({ email: 'nope', displayName: '', locale: 'en' })),
    ).toContain('form.email');
    expect(
      inviteUserSchema.safeParse({ email: 'a@b.test', displayName: '', locale: 'en-IN' }).success,
    ).toBe(false);
  });

  it('legal entity: code, name, month 1-12 and ISO date', () => {
    const ok = {
      code: 'LE1',
      legalName: 'X',
      pan: '',
      gstin: '',
      registeredStateCode: '',
      fiscalYearStartMonth: '4',
      effectiveFrom: '2026-01-01',
    };
    expect(legalEntitySchema.safeParse(ok).success).toBe(true);
    expect(legalEntitySchema.safeParse({ ...ok, code: ' ' }).success).toBe(false);
    expect(messages(legalEntitySchema.safeParse({ ...ok, fiscalYearStartMonth: '13' }))).toContain(
      'form.integer',
    );
    expect(messages(legalEntitySchema.safeParse({ ...ok, effectiveFrom: '01/01/2026' }))).toContain(
      'form.date',
    );
  });

  it('location and cost centre: require the legal entity, code and name', () => {
    expect(
      locationSchema.safeParse({
        entity: '',
        code: 'L',
        name: 'N',
        timeZone: 'Asia/Kolkata',
        stateCode: '',
        address: '',
      }).success,
    ).toBe(false);
    expect(
      costCentreSchema.safeParse({ entity: 'e', code: 'C', name: 'N', effectiveFrom: '2026-01-01' })
        .success,
    ).toBe(true);
  });

  it('provision tenant: the verified-entity reference is required once a type is chosen', () => {
    const base = {
      slug: 's',
      legalName: 'L',
      adminEmail: 'a@b.test',
      planTier: 'STANDARD',
      entityType: '',
      entityRef: '',
    };
    expect(provisionTenantSchema.safeParse(base).success).toBe(true);
    const r = provisionTenantSchema.safeParse({ ...base, entityType: 'DOMAIN' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['entityRef']);
    expect(
      provisionTenantSchema.safeParse({
        ...base,
        entityType: 'DOMAIN',
        entityRef: 'acme.example.com',
      }).success,
    ).toBe(true);
  });

  it('workflow definition: key, name and subject type are required', () => {
    expect(
      workflowDefinitionSchema.safeParse({ key: 'k', name: 'n', subjectType: 's' }).success,
    ).toBe(true);
    expect(
      workflowDefinitionSchema.safeParse({ key: 'k', name: '', subjectType: 's' }).success,
    ).toBe(false);
  });

  it('every message the schemas can produce exists in the catalog', () => {
    for (const k of ['form.required', 'form.email', 'form.date', 'form.integer'] as const)
      expect(en[k]).toBeTruthy();
  });
});
