// Role assignments — API-017 (list), API-018 (grant), API-019 (end-date); EVT-008 on grant/end.
// Rules (§5.4.3, API rows, §13.1): no self-grant; target scope must exist; the scope must be assignable for
// every permission of the role (`ref.permissions.assignable_scopes`); the actor needs
// `authz.assignment.write` covering the target scope; combined permissions must not violate `ref.sod_rules`
// (SOD-002 is allowed for TENANT_ADMIN only); the last active TENANT_ADMIN cannot be removed. Overlaps are
// rejected by the DB exclusion constraint (23P01).
import { ProblemError, sqlStateOf, uuidv7, type TenantContext } from '@ems/kernel';

import { assignableScopesOf, sodViolations, todayUtc } from '../domain/policy.js';
import {
  SCOPE_TYPES,
  type AssignmentFilter,
  type AssignmentRecord,
  type AuthorizationFacade,
  type AuthzAuditPort,
  type AuthzOutboxPort,
  type AuthzRepository,
  type AuthzTenantTx,
  type ResourceRef,
  type ScopeTargetResolver,
  type ScopeType,
  type AuthzTx,
} from '../ports/index.js';
import type { AuthorizationService } from './authorization-service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const ASSIGNMENT_PAGE_DEFAULT = 50;
export const ASSIGNMENT_PAGE_MAX = 200;

export interface AssignmentAdminDeps {
  readonly tenantTx: AuthzTenantTx;
  readonly repo: AuthzRepository;
  readonly authz: AuthorizationService;
  readonly facade: AuthorizationFacade;
  readonly targets: ScopeTargetResolver;
  readonly audit: AuthzAuditPort;
  readonly outbox: AuthzOutboxPort;
  readonly now?: () => Date;
}

export interface GrantInput {
  readonly userId: string;
  readonly roleId: string;
  readonly scopeType: ScopeType;
  readonly scopeId?: string | undefined;
  readonly effectiveFrom: string;
  readonly effectiveTo?: string | undefined;
}

export interface AssignmentPage {
  readonly items: readonly AssignmentRecord[];
  readonly nextCursor: string | null;
}

export class AssignmentAdminService {
  private readonly now: () => Date;
  constructor(private readonly deps: AssignmentAdminDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** API-017. Keyset cursor on assignment id (UUIDv7, time ordered). */
  async list(
    ctx: TenantContext,
    q: AssignmentFilter & { cursor?: string; limit?: number },
  ): Promise<AssignmentPage> {
    for (const [k, v] of [
      ['userId', q.userId],
      ['roleId', q.roleId],
      ['cursor', q.cursor],
    ] as const)
      if (v !== undefined && !UUID.test(v)) throw invalid(k, `${k} must be a UUID`);
    if (q.activeOn !== undefined) validDate('activeOn', q.activeOn);
    const limit = Math.min(Math.max(q.limit ?? ASSIGNMENT_PAGE_DEFAULT, 1), ASSIGNMENT_PAGE_MAX);
    const { cursor, ...filter } = q;
    const rows = await this.deps.tenantTx(
      ctx,
      (tx) => this.deps.repo.listAssignments(tx, ctx.tenantId, filter, cursor ?? null, limit + 1),
      { readOnly: true },
    );
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return { items, nextCursor: rows.length > limit && last ? last.id : null };
  }

  /** API-018. */
  async grant(ctx: TenantContext, input: GrantInput): Promise<AssignmentRecord> {
    const g = this.validateGrant(ctx, input);
    const today = todayUtc(this.now());
    const id = uuidv7();
    try {
      await this.deps.tenantTx(ctx, async (tx) => {
        if (!(await this.deps.repo.userExists(tx, ctx.tenantId, g.userId)))
          throw new ProblemError('NOT_FOUND_RESOURCE', { detail: 'User not found' });
        const role = await this.deps.repo.getRole(tx, ctx.tenantId, g.roleId);
        if (!role || role.status !== 'ACTIVE') throw new ProblemError('NOT_FOUND_RESOURCE');

        const target = await this.targetResource(
          tx,
          ctx,
          g.scopeType,
          g.scopeId ?? undefined,
          today,
        );
        await this.assertActorMayAssignIn(ctx, target);

        const catalog = await this.deps.authz.permissionCatalog(ctx);
        const allowed = assignableScopesOf(role.permissions, catalog);
        if (!allowed || !allowed.has(g.scopeType))
          throw new ProblemError('DOMAIN_INVARIANT_VIOLATED', {
            params: { rule: 'scope_not_assignable' },
          });

        await this.assertNoSodViolation(tx, ctx, g.userId, role.code, role.permissions, today);

        await this.deps.repo.insertAssignment(tx, ctx.tenantId, {
          id,
          userId: g.userId,
          roleId: g.roleId,
          scopeType: g.scopeType,
          scopeId: g.scopeId,
          effectiveFrom: g.effectiveFrom,
          effectiveTo: g.effectiveTo,
          grantedBy: ctx.actor.id,
        });
        await this.emit(tx, ctx, id, g.userId, g.roleId, 'GRANTED');
        await this.deps.audit.record(tx, ctx, {
          action: 'authz.assignment.grant',
          resourceType: 'role_assignment',
          resourceId: id,
          sourceChannel: 'API',
        });
      });
    } catch (e) {
      throw mapDbError(e);
    }
    return this.read(ctx, id);
  }

  /** API-019. `expectedVersion` is optional: absent means "end whatever the current version is". */
  async end(
    ctx: TenantContext,
    assignmentId: string,
    effectiveTo: string,
    expectedVersion?: number,
  ): Promise<AssignmentRecord> {
    if (!UUID.test(assignmentId)) throw new ProblemError('NOT_FOUND_RESOURCE');
    validDate('effectiveTo', effectiveTo);
    const today = todayUtc(this.now());
    try {
      await this.deps.tenantTx(ctx, async (tx) => {
        const a = await this.deps.repo.getAssignment(tx, ctx.tenantId, assignmentId);
        if (!a) throw new ProblemError('NOT_FOUND_RESOURCE');
        if (expectedVersion !== undefined && a.version !== expectedVersion)
          throw new ProblemError('CONFLICT_VERSION_MISMATCH');
        if (effectiveTo <= a.effectiveFrom)
          throw invalid('effectiveTo', 'effectiveTo must be after effectiveFrom');
        if (a.effectiveTo !== null && a.effectiveTo <= effectiveTo)
          throw new ProblemError('CONFLICT_STATE', {
            detail: 'The assignment already ends on or before this date',
          });

        const target = await this.targetResource(
          tx,
          ctx,
          a.scopeType,
          a.scopeId ?? undefined,
          today,
        );
        await this.assertActorMayAssignIn(ctx, target);

        if (a.roleCode === 'TENANT_ADMIN' && a.scopeType === 'TENANT') {
          const others = await this.deps.repo.countOtherTenantAdmins(
            tx,
            ctx.tenantId,
            a.id,
            effectiveTo,
          );
          if (others === 0) throw new ProblemError('DOMAIN_LAST_ADMIN');
        }
        if (!(await this.deps.repo.endAssignment(tx, ctx.tenantId, a.id, effectiveTo, a.version)))
          throw new ProblemError('CONFLICT_VERSION_MISMATCH');
        await this.emit(tx, ctx, a.id, a.userId, a.roleId, 'ENDED');
        await this.deps.audit.record(tx, ctx, {
          action: 'authz.assignment.end',
          resourceType: 'role_assignment',
          resourceId: a.id,
          sourceChannel: 'API',
        });
      });
    } catch (e) {
      throw mapDbError(e);
    }
    return this.read(ctx, assignmentId);
  }

  private async read(ctx: TenantContext, id: string): Promise<AssignmentRecord> {
    const a = await this.deps.tenantTx(
      ctx,
      (tx) => this.deps.repo.getAssignment(tx, ctx.tenantId, id),
      { readOnly: true },
    );
    if (!a) throw new ProblemError('NOT_FOUND_RESOURCE');
    return a;
  }

  private validateGrant(ctx: TenantContext, i: GrantInput) {
    if (!UUID.test(i.userId)) throw invalid('userId', 'userId must be a UUID');
    if (!UUID.test(i.roleId)) throw invalid('roleId', 'roleId must be a UUID');
    if (!SCOPE_TYPES.includes(i.scopeType)) throw invalid('scopeType', 'unknown scope type');
    const needsId = !['TENANT', 'SELF', 'REPORTS'].includes(i.scopeType);
    if (needsId !== (i.scopeId !== undefined))
      throw invalid('scopeId', needsId ? 'scopeId is required' : 'scopeId must be absent');
    if (i.scopeId !== undefined && !UUID.test(i.scopeId))
      throw invalid('scopeId', 'scopeId must be a UUID');
    validDate('effectiveFrom', i.effectiveFrom);
    if (i.effectiveTo !== undefined) {
      validDate('effectiveTo', i.effectiveTo);
      if (i.effectiveTo <= i.effectiveFrom)
        throw invalid('effectiveTo', 'effectiveTo must be after effectiveFrom');
    }
    // SoD (DB CHECK granted_by <> user_account_id is the backstop): no self-grant.
    if (i.userId.toLowerCase() === ctx.actor.id.toLowerCase())
      throw new ProblemError('AUTHZ_SOD_VIOLATION', {
        detail: 'You cannot grant a role to yourself',
      });
    return {
      userId: i.userId,
      roleId: i.roleId,
      scopeType: i.scopeType,
      scopeId: i.scopeId ?? null,
      effectiveFrom: i.effectiveFrom,
      effectiveTo: i.effectiveTo ?? null,
    };
  }

  private async targetResource(
    tx: AuthzTx,
    ctx: TenantContext,
    type: ScopeType,
    id: string | undefined,
    onDate: string,
  ): Promise<ResourceRef> {
    if (id === undefined) return { scopeAttributes: {} };
    const attrs = await this.deps.targets.attributesOf(tx, ctx.tenantId, type, id, onDate);
    if (!attrs)
      throw new ProblemError('VALIDATION_FAILED', {
        errors: [{ path: 'scopeId', code: 'not_found', message: 'Scope target does not exist' }],
      });
    return { scopeAttributes: attrs };
  }

  /** `authz.assignment.write` must cover the target scope (TENANT-scope targets need a TENANT grant). */
  private async assertActorMayAssignIn(ctx: TenantContext, target: ResourceRef): Promise<void> {
    const d = await this.deps.facade.check(ctx, 'authz.assignment.write', target);
    if (!d.allowed) throw new ProblemError('AUTHZ_FORBIDDEN');
  }

  private async assertNoSodViolation(
    tx: AuthzTx,
    ctx: TenantContext,
    userId: string,
    newRoleCode: string,
    newRolePermissions: readonly string[],
    today: string,
  ): Promise<void> {
    const [rows, rules] = await Promise.all([
      this.deps.repo.loadGrants(tx, ctx.tenantId, userId, today),
      this.deps.repo.loadSodRules(tx),
    ]);
    const held = new Set<string>(rows.map((r) => r.permissionKey));
    for (const p of newRolePermissions) held.add(p);
    const holdsAdmin =
      newRoleCode === 'TENANT_ADMIN' ||
      rows.some((r) => r.roleCode === 'TENANT_ADMIN' && r.roleIsSystem);
    const violated = sodViolations(held, rules).filter(
      (id) => !(id === 'SOD-002' && holdsAdmin), // SOD-002: allowed together only for TENANT_ADMIN (§13.1)
    );
    if (violated.length > 0)
      throw new ProblemError('AUTHZ_SOD_VIOLATION', { detail: `Violates ${violated.join(', ')}` });
  }

  private async emit(
    tx: AuthzTx,
    ctx: TenantContext,
    assignmentId: string,
    userId: string,
    roleId: string,
    change: 'GRANTED' | 'ENDED',
  ): Promise<void> {
    await this.deps.outbox.append(
      tx,
      { tenantId: ctx.tenantId, correlationId: ctx.correlationId },
      {
        aggregateType: 'role_assignment',
        aggregateId: assignmentId,
        eventType: 'authz.role_assignment.changed',
        eventVersion: 1,
        payload: { userId, assignmentId, change, roleId },
      },
    );
  }
}

function validDate(path: string, v: string): void {
  if (
    !ISO_DATE.test(v) ||
    Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ||
    new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v
  )
    throw invalid(path, `${path} must be a calendar date YYYY-MM-DD`);
}

function invalid(path: string, message: string): ProblemError {
  return new ProblemError('VALIDATION_FAILED', { errors: [{ path, code: 'invalid', message }] });
}

function mapDbError(e: unknown): unknown {
  switch (sqlStateOf(e)) {
    case '23P01': // exclusion_violation: overlapping assignment
      return new ProblemError('CONFLICT_DUPLICATE', {
        detail: 'An overlapping assignment already exists',
        cause: e,
      });
    case '23514': // check_violation (self-grant backstop, scope/date shape)
      return new ProblemError('AUTHZ_SOD_VIOLATION', { cause: e });
    case '23503': // foreign_key_violation
      return new ProblemError('NOT_FOUND_RESOURCE', { cause: e });
    default:
      return e;
  }
}
