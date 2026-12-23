// Feature-flag registry in code (R0 LLD §6.5 row "Feature flags", D-07 / CONF-IMPL-R0-23).
// The registry is the L0 source of truth for operational flags; `syncFlagRegistry` copies it into
// `control.feature_flags` at worker start / deploy. Modules add entries here when their LLD defines a flag.
import { FLAG_KEY, valueMatchesType, type FlagValue, type FlagValueType } from './feature-flag.js';

export interface FlagRegistration {
  readonly key: string;
  readonly description: string;
  readonly valueType: FlagValueType;
  /** Used only when the flag row is first created; never overwritten afterwards. */
  readonly defaultValue: FlagValue;
  readonly ownerModule: string;
  /** YYYY-MM-DD; release flags must expire (CI warns past expiry). */
  readonly expiresAt?: string | null;
}

export const FLAG_REGISTRY: readonly FlagRegistration[] = [
  {
    // LLD §5.4.2 / API-009 / API-012 / API-013 / §12 SCIM row / §11 L1 row: the tenant flag that gates SAML, SCIM
    // protocol calls and SCIM token issuance. Default off (fail closed): the L1 row shows it turned on per plan
    // tier or tenant through `feature_flag_overrides`, i.e. an explicit operator action in the console.
    key: 'identity.enterprise_sso',
    description: 'Enterprise SSO (SAML) and SCIM provisioning for the tenant',
    valueType: 'BOOLEAN',
    defaultValue: false,
    ownerModule: 'identity',
  },
];

/** Returns a list of problems with `registry` (empty = valid). */
export function validateFlagRegistry(registry: readonly FlagRegistration[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const f of registry) {
    if (!FLAG_KEY.test(f.key)) problems.push(`${f.key}: key violates control.feature_flags CHECK`);
    if (seen.has(f.key)) problems.push(`${f.key}: duplicate key`);
    seen.add(f.key);
    if (f.description.trim() === '') problems.push(`${f.key}: description is empty`);
    if (f.ownerModule.trim() === '') problems.push(`${f.key}: ownerModule is empty`);
    if (!valueMatchesType(f.valueType, f.defaultValue))
      problems.push(`${f.key}: defaultValue does not match valueType ${f.valueType}`);
    if (
      f.expiresAt !== undefined &&
      f.expiresAt !== null &&
      !/^\d{4}-\d{2}-\d{2}$/.test(f.expiresAt)
    )
      problems.push(`${f.key}: expiresAt must be YYYY-MM-DD`);
  }
  return problems;
}
