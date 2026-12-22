// Pure authorization policy (R0 LLD §5.4.3): permission-key grammar, scope containment, evaluation, SoD.
import type {
  Decision,
  GrantRow,
  PermissionDef,
  PermissionKey,
  ResourceRef,
  Scope,
  ScopeType,
  SodRule,
} from '../ports/index.js';

const PERMISSION_KEY = /^[a-z_]+\.[a-z_]+\.[a-z_]+$/;
export const isPermissionKey = (v: unknown): v is PermissionKey =>
  typeof v === 'string' && PERMISSION_KEY.test(v);

/** Does grant scope `scope` contain a resource with these attributes, for principal `userId`? */
export function scopeContains(scope: Scope, resource: ResourceRef, userId: string): boolean {
  const a = resource.scopeAttributes;
  switch (scope.type) {
    case 'TENANT':
      return true;
    case 'LEGAL_ENTITY':
      return scope.id !== undefined && a.legalEntityId === scope.id;
    case 'ORG_UNIT':
      return scope.id !== undefined && (a.orgUnitIds?.includes(scope.id) ?? false);
    case 'LOCATION':
      return scope.id !== undefined && a.locationId === scope.id;
    case 'COST_CENTRE':
      return scope.id !== undefined && a.costCentreId === scope.id;
    case 'SELF':
      return a.subjectUserId !== undefined && a.subjectUserId === userId;
    case 'REPORTS':
      // Empty set until R1 (ReportingLinePort); a caller that has the chain may pass it.
      return a.reportsOfUserIds?.includes(userId) ?? false;
  }
}

/** The effective permission set of one user: permission -> distinct scopes; plus system role codes. */
export interface EffectiveGrants {
  readonly scopes: ReadonlyMap<PermissionKey, readonly Scope[]>;
  readonly systemRoles: ReadonlySet<string>;
  /** UTC date (YYYY-MM-DD) the set was computed for; assignments are date-effective. */
  readonly computedFor: string;
}

export function buildEffectiveGrants(
  rows: readonly GrantRow[],
  computedFor: string,
): EffectiveGrants {
  const scopes = new Map<PermissionKey, Scope[]>();
  const systemRoles = new Set<string>();
  for (const r of rows) {
    if (r.roleIsSystem && r.scopeType === 'TENANT') systemRoles.add(r.roleCode);
    const list = scopes.get(r.permissionKey) ?? [];
    const exists = list.some((s) => s.type === r.scopeType && (s.id ?? null) === r.scopeId);
    if (!exists)
      list.push(r.scopeId === null ? { type: r.scopeType } : { type: r.scopeType, id: r.scopeId });
    scopes.set(r.permissionKey, list);
  }
  return { scopes, systemRoles, computedFor };
}

/** Deny by default; no deny rules in R0 (§5.4.3). */
export function evaluate(
  grants: EffectiveGrants,
  userId: string,
  permission: PermissionKey,
  resource: ResourceRef,
  def: PermissionDef | undefined,
): Decision {
  if (!def) return { allowed: false, reason: 'UNKNOWN_PERMISSION', stepUpRequired: false };
  const held = grants.scopes.get(permission);
  if (!held || held.length === 0)
    return { allowed: false, reason: 'NO_GRANT', stepUpRequired: def.stepUp };
  const matched = held.find((s) => scopeContains(s, resource, userId));
  return matched
    ? { allowed: true, reason: 'GRANTED', stepUpRequired: def.stepUp, matchedScope: matched }
    : { allowed: false, reason: 'OUT_OF_SCOPE', stepUpRequired: def.stepUp };
}

/** Scope types a role's permissions all allow (an assignment scope must be one of them). */
export function assignableScopesOf(
  permissions: readonly PermissionKey[],
  catalog: ReadonlyMap<PermissionKey, PermissionDef>,
): ReadonlySet<ScopeType> | undefined {
  let acc: Set<ScopeType> | undefined;
  for (const p of permissions) {
    const def = catalog.get(p);
    if (!def) return new Set();
    const s = new Set<ScopeType>(def.assignableScopes);
    acc = acc ? new Set([...acc].filter((x) => s.has(x))) : s;
  }
  return acc;
}

/** Ids of the SoD rules that a permission set violates (both sides held). */
export function sodViolations(
  permissions: ReadonlySet<PermissionKey> | readonly PermissionKey[],
  rules: readonly SodRule[],
): string[] {
  const set = permissions instanceof Set ? permissions : new Set(permissions);
  return rules.filter((r) => set.has(r.permissionA) && set.has(r.permissionB)).map((r) => r.id);
}

export const todayUtc = (now: Date): string => now.toISOString().slice(0, 10);
