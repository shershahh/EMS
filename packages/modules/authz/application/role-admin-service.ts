// Role administration — API-014 (catalog), API-015 (list/create custom role), API-016 (read/edit/archive).
// LLD rules: system roles are immutable; custom roles take catalog permissions only; a role whose
// permission set violates a `ref.sod_rules` pair is rejected (AUTHZ_SOD_VIOLATION); archive is blocked
// while assigned; edits are optimistic (`version`, from If-Match) and emit EVT-008 `ROLE_CHANGED` per
// affected active assignment (consumed by JOB-024).
import { ProblemError, sqlStateOf, uuidv7, type TenantContext } from '@ems/kernel';

import { isPermissionKey, sodViolations, todayUtc } from '../domain/policy.js';
import type {
  AuthzAuditPort,
  AuthzOutboxPort,
  AuthzRepository,
  AuthzTenantTx,
  PermissionDef,
  PermissionKey,
  RoleRecord,
} from '../ports/index.js';
import type { AuthorizationService } from './authorization-service.js';

const ROLE_CODE = /^[A-Z][A-Z0-9_]{1,40}$/;
export const ROLE_PAGE_DEFAULT = 50;
export const ROLE_PAGE_MAX = 200;

export interface RoleAdminDeps {
  readonly tenantTx: AuthzTenantTx;
  readonly repo: AuthzRepository;
  readonly authz: AuthorizationService;
  readonly audit: AuthzAuditPort;
  readonly outbox: AuthzOutboxPort;
  readonly now?: () => Date;
}

export interface RolePage {
  readonly items: readonly RoleRecord[];
  readonly nextCursor: string | null;
}

export class RoleAdminService {
  private readonly now: () => Date;
  constructor(private readonly deps: RoleAdminDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** API-014. */
  async listPermissions(ctx: TenantContext, module?: string): Promise<PermissionDef[]> {
    const catalog = [...(await this.deps.authz.permissionCatalog(ctx)).values()];
    return catalog
      .filter((p) => module === undefined || p.module === module)
      .sort((a, b) => a.key.localeCompare(b.key));
  }

  /** API-015 GET. Keyset cursor on role code. */
  async listRoles(
    ctx: TenantContext,
    q: { status?: 'ACTIVE' | 'ARCHIVED'; cursor?: string; limit?: number } = {},
  ): Promise<RolePage> {
    const limit = Math.min(Math.max(q.limit ?? ROLE_PAGE_DEFAULT, 1), ROLE_PAGE_MAX);
    const all = await this.deps.tenantTx(ctx, (tx) => this.deps.repo.listRoles(tx, ctx.tenantId), {
      readOnly: true,
    });
    const rows = all
      .filter((r) => (q.status ? r.status === q.status : true))
      .sort((a, b) => a.code.localeCompare(b.code))
      .filter((r) => (q.cursor ? r.code > q.cursor : true));
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return { items, nextCursor: rows.length > limit && last ? last.code : null };
  }

  /** API-016 GET. */
  async getRole(ctx: TenantContext, roleId: string): Promise<RoleRecord> {
    const role = await this.deps.tenantTx(
      ctx,
      (tx) => this.deps.repo.getRole(tx, ctx.tenantId, roleId),
      { readOnly: true },
    );
    if (!role) throw new ProblemError('NOT_FOUND_RESOURCE');
    return role;
  }

  /** API-015 POST. */
  async createRole(
    ctx: TenantContext,
    input: { code: string; name: string; permissions: readonly PermissionKey[] },
  ): Promise<RoleRecord> {
    if (!ROLE_CODE.test(input.code))
      throw invalid('code', 'code must match ^[A-Z][A-Z0-9_]{1,40}$');
    const name = validName(input.name);
    const permissions = await this.validatePermissions(ctx, input.permissions);
    const id = uuidv7();
    try {
      await this.deps.tenantTx(ctx, async (tx) => {
        await this.deps.repo.insertRole(tx, ctx.tenantId, {
          id,
          code: input.code,
          name,
          permissions,
        });
        await this.deps.audit.record(tx, ctx, {
          action: 'authz.role.create',
          resourceType: 'role',
          resourceId: id,
          sourceChannel: 'API',
        });
      });
    } catch (e) {
      if (sqlStateOf(e) === '23505')
        throw new ProblemError('CONFLICT_DUPLICATE', { detail: 'A role with this code exists' });
      throw e;
    }
    return {
      id,
      code: input.code,
      name,
      isSystem: false,
      status: 'ACTIVE',
      version: 1,
      permissions,
    };
  }

  /** API-016 PATCH (merge-patch). `expectedVersion` comes from If-Match. */
  async updateRole(
    ctx: TenantContext,
    roleId: string,
    expectedVersion: number,
    patch: { name?: string | undefined; permissions?: readonly PermissionKey[] | undefined },
  ): Promise<RoleRecord> {
    if (patch.name === undefined && patch.permissions === undefined)
      throw invalid('body', 'name or permissions is required');
    const name = patch.name === undefined ? undefined : validName(patch.name);
    const permissions =
      patch.permissions === undefined
        ? undefined
        : await this.validatePermissions(ctx, patch.permissions);
    const today = todayUtc(this.now());

    await this.deps.tenantTx(ctx, async (tx) => {
      const role = await this.deps.repo.getRole(tx, ctx.tenantId, roleId);
      if (!role) throw new ProblemError('NOT_FOUND_RESOURCE');
      if (role.isSystem)
        throw new ProblemError('DOMAIN_INVARIANT_VIOLATED', {
          params: { rule: 'system_role_immutable' },
        });
      if (role.status !== 'ACTIVE') throw new ProblemError('CONFLICT_STATE');
      if (role.version !== expectedVersion) throw new ProblemError('CONFLICT_VERSION_MISMATCH');

      const ok = await this.deps.repo.updateRole(tx, ctx.tenantId, roleId, expectedVersion, {
        ...(name !== undefined ? { name } : {}),
        ...(permissions !== undefined ? { permissions } : {}),
      });
      if (!ok) throw new ProblemError('CONFLICT_VERSION_MISMATCH');

      if (permissions !== undefined) {
        const affected = await this.deps.repo.activeAssignmentsOfRole(
          tx,
          ctx.tenantId,
          roleId,
          today,
        );
        for (const a of affected)
          await this.deps.outbox.append(
            tx,
            { tenantId: ctx.tenantId, correlationId: ctx.correlationId },
            {
              aggregateType: 'role_assignment',
              aggregateId: a.assignmentId,
              eventType: 'authz.role_assignment.changed',
              eventVersion: 1,
              payload: {
                userId: a.userId,
                assignmentId: a.assignmentId,
                change: 'ROLE_CHANGED',
                roleId,
              },
            },
          );
      }
      await this.deps.audit.record(tx, ctx, {
        action: 'authz.role.update',
        resourceType: 'role',
        resourceId: roleId,
        sourceChannel: 'API',
      });
    });
    return this.getRole(ctx, roleId);
  }

  /** API-016 DELETE: archive; blocked while assigned (active or future-dated). */
  async archiveRole(ctx: TenantContext, roleId: string, expectedVersion: number): Promise<void> {
    const today = todayUtc(this.now());
    await this.deps.tenantTx(ctx, async (tx) => {
      const role = await this.deps.repo.getRole(tx, ctx.tenantId, roleId);
      if (!role) throw new ProblemError('NOT_FOUND_RESOURCE');
      if (role.isSystem)
        throw new ProblemError('DOMAIN_INVARIANT_VIOLATED', {
          params: { rule: 'system_role_immutable' },
        });
      if (role.status === 'ARCHIVED') return; // idempotent
      if (role.version !== expectedVersion) throw new ProblemError('CONFLICT_VERSION_MISMATCH');
      const assigned = await this.deps.repo.countActiveOrFutureAssignmentsOfRole(
        tx,
        ctx.tenantId,
        roleId,
        today,
      );
      if (assigned > 0)
        throw new ProblemError('CONFLICT_STATE', { detail: 'The role is still assigned' });
      const ok = await this.deps.repo.updateRole(tx, ctx.tenantId, roleId, expectedVersion, {
        status: 'ARCHIVED',
      });
      if (!ok) throw new ProblemError('CONFLICT_VERSION_MISMATCH');
      await this.deps.audit.record(tx, ctx, {
        action: 'authz.role.archive',
        resourceType: 'role',
        resourceId: roleId,
        sourceChannel: 'API',
      });
    });
  }

  private async validatePermissions(
    ctx: TenantContext,
    input: readonly PermissionKey[],
  ): Promise<PermissionKey[]> {
    const unique = [...new Set(input)];
    if (unique.length === 0) throw invalid('permissions', 'at least one permission is required');
    const catalog = await this.deps.authz.permissionCatalog(ctx);
    const bad = unique.filter((p) => !isPermissionKey(p) || !catalog.has(p));
    if (bad.length > 0)
      throw new ProblemError('VALIDATION_FAILED', {
        errors: bad.map((p) => ({
          path: 'permissions',
          code: 'unknown_permission',
          message: `Unknown permission ${p}`,
        })),
      });
    const rules = await this.deps.tenantTx(ctx, (tx) => this.deps.repo.loadSodRules(tx), {
      readOnly: true,
    });
    const violated = sodViolations(unique, rules);
    if (violated.length > 0)
      throw new ProblemError('AUTHZ_SOD_VIOLATION', { detail: `Violates ${violated.join(', ')}` });
    return unique.sort();
  }
}

function validName(name: unknown): string {
  if (typeof name !== 'string' || name.trim().length === 0 || name.length > 200)
    throw invalid('name', 'name must be 1..200 characters');
  return name.trim();
}

function invalid(path: string, message: string): ProblemError {
  return new ProblemError('VALIDATION_FAILED', {
    errors: [{ path, code: 'invalid', message }],
  });
}
