// Custom-field registry rules (R0 LLD DB-037, §6.6 "Custom fields", API-032, TEST-041). Pure.
import type { RegexEngine } from '../ports/index.js';

import { isDecimal4, parseDecimal4 } from './decimal.js';

export const CUSTOM_FIELD_ENTITIES = [
  'employees',
  'leave_requests',
  'expense_claims',
  'tickets',
  'assets',
  'legal_entities',
  'org_units',
  'locations',
] as const;
export type CustomFieldEntity = (typeof CUSTOM_FIELD_ENTITIES)[number];

export const CUSTOM_FIELD_TYPES = [
  'TEXT',
  'NUMBER',
  'DATE',
  'BOOLEAN',
  'PICKLIST',
  'MULTI_PICKLIST',
] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export const CUSTOM_FIELD_STATUSES = ['DRAFT', 'ACTIVE', 'RETIRED'] as const;
export type CustomFieldStatus = (typeof CUSTOM_FIELD_STATUSES)[number];

/** ≤ 50 ACTIVE definitions per entity ([BP] §3.3). */
export const MAX_ACTIVE_PER_ENTITY = 50;
/** `custom_fields jsonb` CHECK on the owning tables. */
export const MAX_CUSTOM_FIELDS_BYTES = 8192;
export const KEY_PATTERN = /^[a-z][a-z0-9_]{1,40}$/;
export const LABEL_LANGUAGES = ['en', 'hi'] as const;
/** Hard cap on a TEXT value when the definition carries no `maxLength`. */
export const DEFAULT_MAX_TEXT_LENGTH = 1000;
const MAX_TEXT_LENGTH = 4096;
const MAX_OPTIONS = 100;

/** `validation` jsonb: `{maxLength, regex(RE2 subset), min, max, options[]}`. */
export interface CustomFieldValidation {
  readonly maxLength?: number;
  readonly regex?: string;
  readonly min?: string;
  readonly max?: string;
  readonly options?: readonly string[];
}

export interface CustomFieldDefinitionDto {
  readonly id: string;
  readonly entity: CustomFieldEntity;
  readonly key: string;
  readonly type: CustomFieldType;
  readonly version: number;
  readonly piiClass: 'A' | 'B' | null;
  readonly reportable: boolean;
  readonly required: boolean;
  readonly validation: CustomFieldValidation;
  readonly labelI18n: Readonly<Record<string, string>>;
  readonly status: CustomFieldStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** `CustomFieldDefinitionCreate` (API-032 POST). */
export interface CustomFieldDefinitionCreate {
  readonly entity: string;
  readonly key: string;
  readonly type: string;
  readonly piiClass?: string | null;
  readonly reportable?: boolean;
  readonly required?: boolean;
  readonly validation?: Record<string, unknown>;
  readonly labelI18n: Record<string, unknown>;
}

/** API-032 PATCH: DRAFT definitions only; entity, key and type are immutable. */
export interface CustomFieldDefinitionPatch {
  readonly piiClass?: string | null;
  readonly reportable?: boolean;
  readonly required?: boolean;
  readonly validation?: Record<string, unknown>;
  readonly labelI18n?: Record<string, unknown>;
}

export interface DefinitionIssue {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

/** Validates the mutable part of a definition (shared by create and patch). Returns all issues. */
export function validateDefinitionFields(
  type: CustomFieldType,
  f: {
    piiClass?: string | null | undefined;
    reportable?: boolean | undefined;
    validation?: Record<string, unknown> | undefined;
    labelI18n?: Record<string, unknown> | undefined;
  },
  regex: RegexEngine,
): DefinitionIssue[] {
  const issues: DefinitionIssue[] = [];
  const bad = (path: string, code: string, message: string) => issues.push({ path, code, message });

  if (f.piiClass !== undefined && f.piiClass !== null && f.piiClass !== 'A' && f.piiClass !== 'B')
    bad('piiClass', 'INVALID', "piiClass must be 'A', 'B' or null");
  if (f.piiClass !== undefined && f.piiClass !== null && f.reportable === true)
    bad('reportable', 'PII_NOT_REPORTABLE', 'a field with piiClass can never be reportable');

  if (f.labelI18n !== undefined) {
    const en = f.labelI18n['en'];
    if (typeof en !== 'string' || en.trim() === '')
      bad('labelI18n.en', 'REQUIRED', 'en label is required');
    for (const [lang, text] of Object.entries(f.labelI18n)) {
      if (!(LABEL_LANGUAGES as readonly string[]).includes(lang))
        bad(`labelI18n.${lang}`, 'UNKNOWN_LANGUAGE', 'only en and hi labels are supported');
      else if (typeof text !== 'string' || text.trim() === '' || text.length > 200)
        bad(`labelI18n.${lang}`, 'INVALID', 'label must be 1..200 characters');
    }
  }

  const v = f.validation;
  if (v !== undefined) {
    const allowed: Record<CustomFieldType, readonly string[]> = {
      TEXT: ['maxLength', 'regex'],
      NUMBER: ['min', 'max'],
      DATE: ['min', 'max'],
      BOOLEAN: [],
      PICKLIST: ['options'],
      MULTI_PICKLIST: ['options'],
    };
    for (const k of Object.keys(v))
      if (!allowed[type].includes(k))
        bad(`validation.${k}`, 'NOT_APPLICABLE', `${k} does not apply to ${type}`);
    const maxLength = v['maxLength'];
    if (
      maxLength !== undefined &&
      !(
        Number.isInteger(maxLength) &&
        (maxLength as number) >= 1 &&
        (maxLength as number) <= MAX_TEXT_LENGTH
      )
    )
      bad(
        'validation.maxLength',
        'INVALID',
        `maxLength must be an integer 1..${String(MAX_TEXT_LENGTH)}`,
      );
    const pattern = v['regex'];
    if (pattern !== undefined) {
      if (typeof pattern !== 'string') bad('validation.regex', 'INVALID', 'regex must be a string');
      else {
        const why = regex.validate(pattern);
        if (why !== null) bad('validation.regex', 'INVALID_REGEX', why);
      }
    }
    for (const bound of ['min', 'max'] as const) {
      const b = v[bound];
      if (b === undefined) continue;
      if (type === 'NUMBER' && !(typeof b === 'string' && isDecimal4(b)))
        bad(`validation.${bound}`, 'INVALID', `${bound} must be a decimal string`);
      if (type === 'DATE' && !(typeof b === 'string' && isIsoDate(b)))
        bad(`validation.${bound}`, 'INVALID', `${bound} must be YYYY-MM-DD`);
    }
    const options = v['options'];
    if (options !== undefined) {
      if (
        !Array.isArray(options) ||
        options.length === 0 ||
        options.length > MAX_OPTIONS ||
        options.some((o) => typeof o !== 'string' || o === '' || o.length > 100) ||
        new Set(options).size !== options.length
      )
        bad(
          'validation.options',
          'INVALID',
          `options must be 1..${String(MAX_OPTIONS)} unique non-empty strings`,
        );
    }
  }
  return issues;
}

/** Checks that the definition as a whole is publishable (picklists need options). */
export function validateDefinitionComplete(
  type: CustomFieldType,
  validation: CustomFieldValidation,
): DefinitionIssue[] {
  if ((type === 'PICKLIST' || type === 'MULTI_PICKLIST') && !(validation.options?.length ?? 0))
    return [{ path: 'validation.options', code: 'REQUIRED', message: 'a picklist needs options' }];
  return [];
}

export function isIsoDate(s: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s
  );
}

// ---- value validation (CustomFieldFacade.validate) --------------------------------------------------

export interface ValueIssue {
  readonly key: string;
  readonly code: string;
  readonly message: string;
}
export interface ValidationResult {
  readonly valid: boolean;
  readonly errors: readonly ValueIssue[];
}

/** Validates `values` against the ACTIVE `defs` of one entity. Never throws for bad user input. */
export function validateValues(
  defs: readonly CustomFieldDefinitionDto[],
  values: Record<string, unknown>,
  regex: RegexEngine,
): ValidationResult {
  const errors: ValueIssue[] = [];
  const err = (key: string, code: string, message: string) => errors.push({ key, code, message });
  const byKey = new Map(defs.map((d) => [d.key, d] as const));

  for (const key of Object.keys(values))
    if (!byKey.has(key)) err(key, 'UNKNOWN_FIELD', 'no active custom field with this key');

  let bytes = 0;
  try {
    bytes = Buffer.byteLength(JSON.stringify(values), 'utf8');
  } catch {
    err('*', 'INVALID', 'values are not JSON serialisable');
  }
  if (bytes > MAX_CUSTOM_FIELDS_BYTES)
    err('*', 'TOO_LARGE', `custom fields exceed ${String(MAX_CUSTOM_FIELDS_BYTES)} bytes`);

  for (const def of defs) {
    const value = values[def.key];
    if (value === undefined || value === null) {
      if (def.required) err(def.key, 'REQUIRED', 'value is required');
      continue;
    }
    const rule = def.validation;
    switch (def.type) {
      case 'TEXT': {
        if (typeof value !== 'string') {
          err(def.key, 'TYPE', 'expected a string');
          break;
        }
        if (value.length > (rule.maxLength ?? DEFAULT_MAX_TEXT_LENGTH))
          err(def.key, 'MAX_LENGTH', 'value is too long');
        else if (rule.regex !== undefined && !regex.test(rule.regex, value))
          err(def.key, 'PATTERN', 'value does not match the required pattern');
        break;
      }
      case 'NUMBER': {
        if (typeof value !== 'string' || !isDecimal4(value)) {
          err(def.key, 'TYPE', 'expected a decimal string');
          break;
        }
        const n = parseDecimal4(value);
        if (rule.min !== undefined && n < parseDecimal4(rule.min))
          err(def.key, 'MIN', 'below minimum');
        if (rule.max !== undefined && n > parseDecimal4(rule.max))
          err(def.key, 'MAX', 'above maximum');
        break;
      }
      case 'DATE': {
        if (typeof value !== 'string' || !isIsoDate(value)) {
          err(def.key, 'TYPE', 'expected YYYY-MM-DD');
          break;
        }
        if (rule.min !== undefined && value < rule.min) err(def.key, 'MIN', 'before minimum');
        if (rule.max !== undefined && value > rule.max) err(def.key, 'MAX', 'after maximum');
        break;
      }
      case 'BOOLEAN':
        if (typeof value !== 'boolean') err(def.key, 'TYPE', 'expected a boolean');
        break;
      case 'PICKLIST':
        if (typeof value !== 'string' || !(rule.options ?? []).includes(value))
          err(def.key, 'OPTION', 'value is not one of the options');
        break;
      case 'MULTI_PICKLIST':
        if (
          !Array.isArray(value) ||
          new Set(value).size !== value.length ||
          value.some((x) => typeof x !== 'string' || !(rule.options ?? []).includes(x))
        )
          err(def.key, 'OPTION', 'values must be unique and among the options');
        break;
    }
  }
  return { valid: errors.length === 0, errors };
}
