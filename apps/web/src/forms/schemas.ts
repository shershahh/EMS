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
