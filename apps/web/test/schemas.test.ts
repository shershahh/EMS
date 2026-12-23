// Unit: client form schemas (R0 LLD §12). They mirror only unambiguous server rules; messages are i18n keys.
import { describe, expect, it } from 'vitest';

import { en } from '../src/i18n/en.js';
import {
  channelConfigSchema,
  costCentreSchema,
  customFieldSchema,
  entitlementSchema,
  flagOverrideSchema,
  orgUnitSchema,
  quotaSchema,
  scimRevokeSchema,
  scimTokenSchema,
  ssoSchema,
  templateOverrideSchema,
  transitionSchema,
  unitCloseSchema,
  unitLoadSchema,
  unitMoveSchema,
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

describe('form schemas (GAP-R0-WEB-02 batch)', () => {
  const uuid = '0193c1a2-7b3e-7c4d-8a5f-123456789abc';

  it('org unit: requires entity, code, name and a date; parent id optional but id-shaped', () => {
    const ok = {
      entity: 'LE1',
      kind: 'TEAM',
      code: 'T1',
      name: 'Team',
      parentId: '',
      effectiveFrom: '2026-01-01',
    };
    expect(orgUnitSchema.safeParse(ok).success).toBe(true);
    expect(orgUnitSchema.safeParse({ ...ok, parentId: uuid }).success).toBe(true);
    expect(messages(orgUnitSchema.safeParse({ ...ok, parentId: 'x' }))).toContain('form.uuid');
    expect(messages(orgUnitSchema.safeParse({ ...ok, effectiveFrom: '' }))).toContain('form.date');
    expect(messages(orgUnitSchema.safeParse({ ...ok, entity: '' }))).toContain('form.required');
  });

  it('unit actions: ids accept v4 and v7 and are trimmed; dates required', () => {
    expect(unitLoadSchema.parse({ id: ` ${uuid} ` }).id).toBe(uuid);
    expect(messages(unitLoadSchema.safeParse({ id: 'nope' }))).toContain('form.uuid');
    expect(messages(unitMoveSchema.safeParse({ newParentId: uuid, effectiveFrom: '' }))).toContain(
      'form.date',
    );
    expect(unitCloseSchema.safeParse({ effectiveTo: '2026-02-01' }).success).toBe(true);
  });

  it('custom field: the definition must be a JSON object', () => {
    expect(customFieldSchema.safeParse({ definition: '{"a":1}' }).success).toBe(true);
    expect(messages(customFieldSchema.safeParse({ definition: '{nope' }))).toContain('form.json');
    expect(messages(customFieldSchema.safeParse({ definition: '[1]' }))).toContain(
      'form.json_object',
    );
    expect(messages(customFieldSchema.safeParse({ definition: 'null' }))).toContain(
      'form.json_object',
    );
  });

  it('SSO: https URL only, optional whole-number version', () => {
    const base = {
      samlMetadataUrl: '',
      samlMetadataXml: '',
      enforceSso: false,
      mfaRequired: true,
      version: '',
    };
    expect(ssoSchema.safeParse(base).success).toBe(true);
    expect(
      ssoSchema.safeParse({ ...base, samlMetadataUrl: 'https://idp.test/m', version: '3' }).success,
    ).toBe(true);
    expect(
      messages(ssoSchema.safeParse({ ...base, samlMetadataUrl: 'http://idp.test' })),
    ).toContain('form.https');
    expect(messages(ssoSchema.safeParse({ ...base, version: '1.5' }))).toContain('form.integer');
  });

  it('SCIM + channel + template: required fields', () => {
    expect(messages(scimTokenSchema.safeParse({ name: ' ', expiresAt: '' }))).toContain(
      'form.required',
    );
    expect(messages(scimRevokeSchema.safeParse({ tokenId: '' }))).toContain('form.required');
    expect(
      channelConfigSchema.safeParse({
        channel: 'EMAIL',
        enabled: true,
        senderName: '',
        replyTo: '',
      }).success,
    ).toBe(true);
    expect(
      channelConfigSchema.safeParse({ channel: 'SMS', enabled: true, senderName: '', replyTo: '' })
        .success,
    ).toBe(false);
    expect(
      messages(templateOverrideSchema.safeParse({ subject: '', body: '', variables: '{}' })),
    ).toContain('form.required');
    expect(
      messages(templateOverrideSchema.safeParse({ subject: '', body: 'b', variables: '[]' })),
    ).toContain('form.json_object');
  });

  it('platform: transition, entitlement, quota and flag-override scope rules', () => {
    expect(
      messages(transitionSchema.safeParse({ target: 'ACTIVE', reason: '', emergency: false })),
    ).toContain('form.required');
    expect(
      entitlementSchema.safeParse({ module: 'M', source: 'PLAN', enabled: true }).success,
    ).toBe(true);
    expect(messages(quotaSchema.safeParse({ quota: 'storage_gb', limit: 'ten' }))).toContain(
      'form.decimal',
    );
    expect(quotaSchema.safeParse({ quota: 'storage_gb', limit: '2.5' }).success).toBe(true);
    const ov = { key: 'k', scope: 'GLOBAL', ref: '', value: 'true' };
    expect(flagOverrideSchema.safeParse(ov).success).toBe(true);
    expect(messages(flagOverrideSchema.safeParse({ ...ov, scope: '' }))).toContain('form.required');
    expect(messages(flagOverrideSchema.safeParse({ ...ov, scope: 'PLAN_TIER' }))).toContain(
      'form.required',
    );
    expect(
      messages(flagOverrideSchema.safeParse({ ...ov, scope: 'TENANT', ref: 'abc' })),
    ).toContain('form.uuid');
    expect(flagOverrideSchema.safeParse({ ...ov, scope: 'TENANT', ref: uuid }).success).toBe(true);
  });
});
