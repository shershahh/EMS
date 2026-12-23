// Client-side form schemas (R0 LLD §12: React Hook Form + Zod). `@ems/contracts` holds only event/job schemas in R0
// (no API DTO schemas; recorded as CONF-R0-WEB-01), so these mirror only the rules the server states unambiguously:
// required fields and the shape of dates, e-mail addresses and ids. Everything else (uniqueness, effective-dating,
// permissions) stays with the server, whose 4xx responses are still shown. Messages are i18n keys (`form.*`).
import { z } from 'zod';

const required = z.string().trim().min(1, 'form.required');
const optional = z.string().trim();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'form.date');
const email = z.string().trim().min(1, 'form.required').email('form.email');

export const inviteUserSchema = z.object({
  email,
  displayName: optional,
  locale: z.enum(['en', 'hi']),
});

export const legalEntitySchema = z.object({
  code: required,
  legalName: required,
  pan: optional,
  gstin: optional,
  registeredStateCode: optional,
  fiscalYearStartMonth: z.string().regex(/^(?:[1-9]|1[0-2])$/, 'form.integer'),
  effectiveFrom: date,
});

export const locationSchema = z.object({
  entity: required,
  code: required,
  name: required,
  timeZone: required,
  stateCode: optional,
  address: optional,
});

export const costCentreSchema = z.object({
  entity: required,
  code: required,
  name: required,
  effectiveFrom: date,
});

export const provisionTenantSchema = z
  .object({
    slug: required,
    legalName: required,
    adminEmail: email,
    planTier: z.enum(['FREE', 'STANDARD', 'ENTERPRISE']),
    entityType: z.enum(['', 'DOMAIN', 'GSTIN', 'PAN']),
    entityRef: optional,
  })
  .superRefine((v, ctx) => {
    if (v.entityType && !v.entityRef)
      ctx.addIssue({ code: 'custom', path: ['entityRef'], message: 'form.required' });
  });

export const workflowDefinitionSchema = z.object({
  key: required,
  name: required,
  subjectType: required,
});

// --- Forms migrated from plain state (GAP-R0-WEB-02). Same rule as above: mirror only unambiguous shape rules. ---

/** Any 8-4-4-4-12 hex id (v4 and v7 alike); deliberately not Zod's stricter uuid() so server-issued ids never fail. */
const uuidLike = z
  .string()
  .trim()
  .regex(
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/,
    'form.uuid',
  );
const optionalUuid = z.union([z.literal(''), uuidLike]);

/** A JSON object typed into a textarea (the value stays a string; callers JSON.parse it after validation). */
const jsonObject = z.string().superRefine((v, ctx) => {
  try {
    const parsed: unknown = JSON.parse(v);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
      ctx.addIssue({ code: 'custom', message: 'form.json_object' });
  } catch {
    ctx.addIssue({ code: 'custom', message: 'form.json' });
  }
});

export const orgUnitSchema = z.object({
  entity: required,
  kind: z.enum(['DEPARTMENT', 'TEAM']),
  code: required,
  name: required,
  parentId: optionalUuid,
  effectiveFrom: date,
});

export const unitLoadSchema = z.object({ id: uuidLike });
export const unitMoveSchema = z.object({ newParentId: uuidLike, effectiveFrom: date });
export const unitCloseSchema = z.object({ effectiveTo: date });

export const customFieldSchema = z.object({ definition: jsonObject });

export const ssoSchema = z
  .object({
    samlMetadataUrl: optional,
    samlMetadataXml: optional,
    enforceSso: z.boolean(),
    mfaRequired: z.boolean(),
    version: z.union([z.literal(''), z.string().trim().regex(/^\d+$/, 'form.integer')]),
  })
  .superRefine((v, ctx) => {
    if (v.samlMetadataUrl && !/^https:\/\//i.test(v.samlMetadataUrl))
      ctx.addIssue({ code: 'custom', path: ['samlMetadataUrl'], message: 'form.https' });
  });

export const scimTokenSchema = z.object({ name: required, expiresAt: optional });
export const scimRevokeSchema = z.object({ tokenId: required });

export const channelConfigSchema = z.object({
  channel: z.enum(['EMAIL', 'PUSH_WEB', 'IN_APP']),
  enabled: z.boolean(),
  senderName: optional,
  replyTo: optional,
});

export const templateOverrideSchema = z.object({
  subject: optional,
  body: required,
  variables: jsonObject,
});

export const transitionSchema = z.object({
  target: z.enum([
    'TRIAL',
    'ACTIVE',
    'PAST_DUE',
    'RESTRICTED',
    'SECURITY_LOCK',
    'OFFBOARDING',
    'UNLOCK',
  ]),
  reason: required,
  emergency: z.boolean(),
});

export const entitlementSchema = z.object({
  module: required,
  source: z.enum(['CONSOLE', 'PLAN', 'TRIAL', 'BILLING']),
  enabled: z.boolean(),
});

export const quotaSchema = z.object({
  quota: required,
  limit: z
    .string()
    .trim()
    .regex(/^\d+(?:\.\d+)?$/, 'form.decimal'),
});

export const flagOverrideSchema = z
  .object({
    key: required,
    scope: z.enum(['', 'GLOBAL', 'PLAN_TIER', 'TENANT']),
    ref: optional,
    value: optional,
  })
  .superRefine((v, ctx) => {
    if (!v.scope) ctx.addIssue({ code: 'custom', path: ['scope'], message: 'form.required' });
    else if (v.scope === 'PLAN_TIER' && !v.ref)
      ctx.addIssue({ code: 'custom', path: ['ref'], message: 'form.required' });
    else if (v.scope === 'TENANT' && !uuidLike.safeParse(v.ref ?? '').success)
      ctx.addIssue({ code: 'custom', path: ['ref'], message: 'form.uuid' });
  });
