// Ports and contract types of the authz module (R0 LLD §5.4.3, §13.1; facade signatures §20).
// This file is the published contract surface: `AuthorizationFacade` is what every other module (and
// TenantGuard's `SystemRoleCheck`) compiles against; the implementation is `AuthorizationService`.
import type { TenantContext } from '@ems/kernel';

export const SCOPE_TYPES = [
  'TENANT',
  'LEGAL_ENTITY',
  'ORG_UNIT',
  'LOCATION',
  'COST_CENTRE',
  'SELF',
  'REPORTS',
] as const;
export type ScopeType = (typeof SCOPE_TYPES)[number];

/** `module.resource.action`, lowercase `[a-z_]+` segments (§5.4.3 grammar). */
export type PermissionKey = string;

/** A grant scope: `TENANT`/`SELF`/`REPORTS` carry no id, the others carry the target row id. */
export interface Scope {
  readonly type: ScopeType;
  readonly id?: string;
}

/**
 * Attributes of the thing being accessed, used to test scope containment.
 * - `orgUnitIds`: the unit and all its ancestors as of the evaluation date (supplied by the caller from
 *   OrgFacade), so an `ORG_UNIT:{id}` grant covers descendants.
 * - `subjectUserId`: the user the resource belongs to (SELF scope).
 * - `reportsOfUserIds`: users who manage the subject, direct and indirect (REPORTS scope; empty until R1).
 */
export interface ScopeAttributes {
  readonly legalEntityId?: string;
  readonly orgUnitIds?: readonly string[];
  readonly locationId?: string;
  readonly costCentreId?: string;
  readonly subjectUserId?: string;
  readonly reportsOfUserIds?: readonly string[];
}

export interface ResourceRef {
  readonly scopeAttributes: ScopeAttributes;
}

export type DecisionReason = 'GRANTED' | 'NO_GRANT' | 'OUT_OF_SCOPE' | 'UNKNOWN_PERMISSION';

export interface Decision {
  readonly allowed: boolean;
  readonly reason: DecisionReason;
  /** Catalog `step_up` flag of the permission: the caller must also prove a recent MFA login. */
  readonly stepUpRequired: boolean;
  readonly matchedScope?: Scope;
}

/** Cross-module authorization contract (R0 LLD §20 "Frozen facade signatures"). */
export interface AuthorizationFacade {
  check(ctx: TenantContext, permission: PermissionKey, resource: ResourceRef): Promise<Decision>;
  scopesFor(ctx: TenantContext, userId: string, permission: PermissionKey): Promise<Scope[]>;
  hasSystemRole(ctx: TenantContext, roleCode: string): Promise<boolean>;
}

// --- persistence / infrastructure ports -----------------------------------------------------------

/** Raw-SQL surface of the caller's TenantTx; structurally also an `AuditTx` and an `EventingTx`. */
export interface AuthzTx {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<number>;
  afterCommit(hook: () => void | Promise<void>): void;
}

export interface AuthzTxOptions {
  readonly readOnly?: boolean;
  readonly replica?: boolean;
}
export type AuthzTenantTx = <T>(
  ctx: TenantContext,
  fn: (tx: AuthzTx) => Promise<T>,
  opts?: AuthzTxOptions,
) => Promise<T>;

export interface PermissionDef {
  readonly key: PermissionKey;
  readonly module: string;
  readonly description: string;
  readonly dataClassMax: 'NONE' | 'C' | 'A' | 'B';
  readonly stepUp: boolean;
  readonly assignableScopes: readonly ScopeType[];
}

export interface SodRule {
  readonly id: string;
  readonly permissionA: PermissionKey;
  readonly permissionB: PermissionKey;
  readonly description: string;
}

/** One effective (assignment x role-permission) row of a user. */
export interface GrantRow {
  readonly permissionKey: PermissionKey;
  readonly scopeType: ScopeType;
  readonly scopeId: string | null;
  readonly roleCode: string;
  readonly roleIsSystem: boolean;
}

export interface RoleRecord {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly isSystem: boolean;
  readonly status: 'ACTIVE' | 'ARCHIVED';
  readonly version: number;
  readonly permissions: readonly PermissionKey[];
}

export interface AssignmentRecord {
  readonly id: string;
  readonly userId: string;
  readonly roleId: string;
  readonly roleCode: string;
  readonly scopeType: ScopeType;
  readonly scopeId: string | null;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
  readonly grantedBy: string;
  readonly source: 'ADMIN' | 'SCIM' | 'PROVISIONING';
  readonly version: number;
}

export interface AssignmentFilter {
  readonly userId?: string;
  readonly roleId?: string;
  readonly activeOn?: string;
}

export interface NewAssignment {
  readonly id: string;
  readonly userId: string;
  readonly roleId: string;
  readonly scopeType: ScopeType;
  readonly scopeId: string | null;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
  readonly grantedBy: string;
}

/** All SQL of the module (tenant tables under RLS; `ref.*` catalog read-only). */
export interface AuthzRepository {
  loadGrants(tx: AuthzTx, tenantId: string, userId: string, onDate: string): Promise<GrantRow[]>;
  loadCatalog(tx: AuthzTx): Promise<PermissionDef[]>;
  loadSodRules(tx: AuthzTx): Promise<SodRule[]>;

  listRoles(tx: AuthzTx, tenantId: string): Promise<RoleRecord[]>;
  getRole(tx: AuthzTx, tenantId: string, roleId: string): Promise<RoleRecord | null>;
  insertRole(
    tx: AuthzTx,
    tenantId: string,
    role: { id: string; code: string; name: string; permissions: readonly PermissionKey[] },
  ): Promise<void>;
  /** Optimistic update; returns false when `expectedVersion` no longer matches. */
  updateRole(
    tx: AuthzTx,
    tenantId: string,
    roleId: string,
    expectedVersion: number,
    patch: { name?: string; permissions?: readonly PermissionKey[]; status?: 'ARCHIVED' },
  ): Promise<boolean>;
  countActiveOrFutureAssignmentsOfRole(
    tx: AuthzTx,
    tenantId: string,
    roleId: string,
    onDate: string,
  ): Promise<number>;
  activeAssignmentsOfRole(
    tx: AuthzTx,
    tenantId: string,
    roleId: string,
    onDate: string,
  ): Promise<Array<{ assignmentId: string; userId: string }>>;

  listAssignments(
    tx: AuthzTx,
    tenantId: string,
    filter: AssignmentFilter,
    after: string | null,
    limit: number,
  ): Promise<AssignmentRecord[]>;
  getAssignment(tx: AuthzTx, tenantId: string, id: string): Promise<AssignmentRecord | null>;
  insertAssignment(tx: AuthzTx, tenantId: string, a: NewAssignment): Promise<void>;
  endAssignment(
    tx: AuthzTx,
    tenantId: string,
    id: string,
    effectiveTo: string,
    expectedVersion: number,
  ): Promise<boolean>;
  /** ACTIVE users holding TENANT_ADMIN at TENANT scope on `onDate`, excluding one assignment. */
  countOtherTenantAdmins(
    tx: AuthzTx,
    tenantId: string,
    excludingAssignmentId: string | null,
    onDate: string,
  ): Promise<number>;
  userExists(tx: AuthzTx, tenantId: string, userId: string): Promise<boolean>;
}

/**
 * Resolves an org-owned scope target to the attributes a grant on it would be tested against; `null` when
 * the target does not exist (backed by OrgFacade once S09 ships; see CONF-IMPL candidate). For
 * `ORG_UNIT` the attributes carry the unit and its ancestors as of `onDate`.
 */
export interface ScopeTargetResolver {
  attributesOf(
    tx: AuthzTx,
    tenantId: string,
    type: ScopeType,
    id: string,
    onDate: string,
  ): Promise<ScopeAttributes | null>;
}

/** `t:{tenantId}:authzver` — bumped by JOB-024, read on every request (§10 cache table). */
export interface AuthzVersionStore {
  read(tenantId: string): Promise<string>;
  bump(tenantId: string): Promise<string>;
}

export interface AuthzAuditEntry {
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly reason?: string;
  readonly sourceChannel: 'WEB' | 'API' | 'SCIM' | 'WEBHOOK' | 'WORKER' | 'CONSOLE';
}
/** Structurally satisfied by `AuditFacade` from `@ems/audit`. */
export interface AuthzAuditPort {
  record(tx: AuthzTx, ctx: TenantContext, entry: AuthzAuditEntry): Promise<string>;
}

export interface AuthzOutboxEvent {
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventType: string;
  readonly eventVersion: number;
  readonly payload: unknown;
}
/** Structurally satisfied by `OutboxFacade` from `@ems/eventing`. */
export interface AuthzOutboxPort {
  append(
    tx: AuthzTx,
    ctx: { readonly tenantId: string; readonly correlationId: string },
    event: AuthzOutboxEvent,
  ): Promise<string>;
}

/** What the HTTP layer knows about the authenticated request (bound by the API composition root). */
export interface RequestPrincipalAccessor<Req = unknown> {
  /** The verified tenant context of the request, or undefined when none was established. */
  contextOf(req: Req): TenantContext | undefined;
  /** Authentication facts of the verified token, for step-up (`auth_time` epoch seconds, `amr`). */
  authenticationOf(req: Req): { readonly authTime?: number; readonly amr?: readonly string[] };
}
