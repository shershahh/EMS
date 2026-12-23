// Operational feature flags (R0 LLD DB-014/DB-015, §5.4.8 "Feature flags"): evaluated
// L0 registry default -> GLOBAL -> PLAN_TIER -> TENANT override (later wins). Pure: no I/O.

export const FLAG_VALUE_TYPES = ['BOOLEAN', 'STRING', 'INTEGER'] as const;
export type FlagValueType = (typeof FLAG_VALUE_TYPES)[number];

export const FLAG_SCOPES = ['GLOBAL', 'PLAN_TIER', 'TENANT'] as const;
export type FlagScope = (typeof FLAG_SCOPES)[number];

export type FlagValue = boolean | string | number;

/** `control.feature_flags.key` CHECK (DB-014). */
export const FLAG_KEY = /^[a-z][a-z0-9_.]{2,80}$/;
/** `control.tenants.plan_tier` CHECK (DB-001). */
export const PLAN_TIERS = ['FREE', 'STANDARD', 'ENTERPRISE'] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface FeatureFlagDefinition {
  readonly key: string;
  readonly description: string;
  readonly valueType: FlagValueType;
  readonly defaultValue: FlagValue;
  readonly ownerModule: string;
  /** ISO date (YYYY-MM-DD) or null. */
  readonly expiresAt: string | null;
  readonly version: number;
  readonly updatedAt: Date;
}

export interface FeatureFlagOverride {
  readonly flagKey: string;
  readonly scope: FlagScope;
  readonly scopeRef: string;
  readonly value: FlagValue;
  readonly updatedBy: string;
  readonly updatedAt: Date;
}

export interface FlagEvaluationContext {
  readonly tenantId?: string;
  readonly planTier?: PlanTier;
}

/** True when `value` is a valid value of `type` (INTEGER = JSON safe integer). */
export function valueMatchesType(type: FlagValueType, value: unknown): value is FlagValue {
  switch (type) {
    case 'BOOLEAN':
      return typeof value === 'boolean';
    case 'STRING':
      return typeof value === 'string';
    case 'INTEGER':
      return typeof value === 'number' && Number.isSafeInteger(value);
  }
}

/**
 * Validates `(scope, ref)` for an override: GLOBAL -> '*'; PLAN_TIER -> a plan tier; TENANT -> a
 * lowercase uuid. Returns an error message or null.
 */
export function validateScopeRef(scope: string, ref: string): string | null {
  if (!(FLAG_SCOPES as readonly string[]).includes(scope))
    return `scope must be one of ${FLAG_SCOPES.join(', ')}`;
  if (scope === 'GLOBAL') return ref === '*' ? null : "GLOBAL ref must be '*'";
  if (scope === 'PLAN_TIER')
    return (PLAN_TIERS as readonly string[]).includes(ref)
      ? null
      : `PLAN_TIER ref must be one of ${PLAN_TIERS.join(', ')}`;
  return UUID.test(ref) ? null : 'TENANT ref must be a lowercase tenant uuid';
}

export interface ResolvedFlag {
  readonly value: FlagValue;
  readonly source: 'DEFAULT' | FlagScope;
}

/** Precedence per LLD §5.4.8: default -> GLOBAL -> PLAN_TIER -> TENANT (most specific wins). */
export function resolveFlag(
  def: Pick<FeatureFlagDefinition, 'defaultValue'>,
  overrides: readonly FeatureFlagOverride[],
  ctx: FlagEvaluationContext,
): ResolvedFlag {
  const find = (scope: FlagScope, ref: string | undefined) =>
    ref === undefined ? undefined : overrides.find((o) => o.scope === scope && o.scopeRef === ref);
  const hit =
    find('TENANT', ctx.tenantId) ?? find('PLAN_TIER', ctx.planTier) ?? find('GLOBAL', '*');
  return hit
    ? { value: hit.value, source: hit.scope }
    : { value: def.defaultValue, source: 'DEFAULT' };
}
