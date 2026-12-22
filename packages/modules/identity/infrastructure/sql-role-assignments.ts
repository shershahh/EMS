// Interim `RoleAssignments` adapter over app.roles / app.role_assignments (LLD-R0-DB-028/030, owned by authz S08).
// Used for invitations, SCIM groups and deactivation until the authz module publishes its own writer; runs inside
// the caller's TenantTx. [DERIVED, CONF-IMPL candidate] ending an assignment sets
// `effective_to = greatest(CURRENT_DATE, effective_from + 1)`: the DB CHECK requires `effective_to > effective_from`
// and `app_rw` has no DELETE, so an assignment that started today stays dated through today; a deactivated or
// suspended account is already refused at request-principal resolution (ACTIVE required), so this grants no access.
import { uuidv7, ProblemError } from '@ems/kernel';

import type { IdentityTx, RoleAssignments, RoleGrant, ScopeType } from '../ports/index.js';

export class SqlRoleAssignments implements RoleAssignments {
  constructor(private readonly newId: () => string = uuidv7) {}

  async assertRolesExist(
    tx: IdentityTx,
    tenantId: string,
    roleIds: readonly string[],
  ): Promise<void> {
    if (roleIds.length === 0) return;
    const ids = [...roleIds];
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM app.roles
       WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${ids}::uuid[]) AND status = 'ACTIVE'`;
    const found = new Set(rows.map((r) => r.id));
    const missing = ids.filter((i) => !found.has(i));
    if (missing.length > 0)
      throw new ProblemError('VALIDATION_FAILED', {
        errors: missing.map((m) => ({
          path: 'roleAssignments.roleId',
          code: 'unknown_role',
          message: `role ${m} does not exist`,
        })),
      });
  }

  async grant(
    tx: IdentityTx,
    tenantId: string,
    userId: string,
    g: RoleGrant,
    meta: { grantedBy: string; source: 'ADMIN' | 'SCIM' | 'PROVISIONING' },
  ): Promise<{ id: string; created: boolean }> {
    const scopeId = g.scopeId ?? null;
    const existing = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM app.role_assignments
       WHERE tenant_id = ${tenantId}::uuid AND user_account_id = ${userId}::uuid AND role_id = ${g.roleId}::uuid
         AND scope_type = ${g.scopeType} AND scope_id IS NOT DISTINCT FROM ${scopeId}::uuid
         AND (effective_to IS NULL OR effective_to > CURRENT_DATE) LIMIT 1`;
    if (existing[0]) return { id: existing[0].id, created: false };
    const id = this.newId();
    const from = g.effectiveFrom ?? null;
    const to = g.effectiveTo ?? null;
    await tx.$executeRaw`
      INSERT INTO app.role_assignments
        (tenant_id, id, user_account_id, role_id, scope_type, scope_id, effective_from, effective_to, granted_by, source)
      VALUES (${tenantId}::uuid, ${id}::uuid, ${userId}::uuid, ${g.roleId}::uuid, ${g.scopeType}, ${scopeId}::uuid,
              coalesce(${from}::date, CURRENT_DATE), ${to}::date, ${meta.grantedBy}, ${meta.source})`;
    return { id, created: true };
  }

  async endAll(tx: IdentityTx, tenantId: string, userId: string): Promise<number> {
    return tx.$executeRaw`
      UPDATE app.role_assignments
         SET effective_to = greatest(CURRENT_DATE, effective_from + 1), version = version + 1
       WHERE tenant_id = ${tenantId}::uuid AND user_account_id = ${userId}::uuid
         AND (effective_to IS NULL OR effective_to > CURRENT_DATE)`;
  }

  async endScimRole(
    tx: IdentityTx,
    tenantId: string,
    userId: string,
    roleId: string,
    scope: { scopeType: ScopeType; scopeId: string | null },
  ): Promise<string[]> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      UPDATE app.role_assignments
         SET effective_to = greatest(CURRENT_DATE, effective_from + 1), version = version + 1
       WHERE tenant_id = ${tenantId}::uuid AND user_account_id = ${userId}::uuid AND role_id = ${roleId}::uuid
         AND scope_type = ${scope.scopeType} AND scope_id IS NOT DISTINCT FROM ${scope.scopeId}::uuid
         AND source = 'SCIM' AND (effective_to IS NULL OR effective_to > CURRENT_DATE)
      RETURNING id`;
    return rows.map((r) => r.id);
  }

  async scimMembers(
    tx: IdentityTx,
    tenantId: string,
    roleId: string,
    scope: { scopeType: ScopeType; scopeId: string | null },
  ): Promise<string[]> {
    const rows = await tx.$queryRaw<{ user_account_id: string }[]>`
      SELECT DISTINCT user_account_id FROM app.role_assignments
       WHERE tenant_id = ${tenantId}::uuid AND role_id = ${roleId}::uuid AND scope_type = ${scope.scopeType}
         AND scope_id IS NOT DISTINCT FROM ${scope.scopeId}::uuid AND source = 'SCIM'
         AND (effective_to IS NULL OR effective_to > CURRENT_DATE)
       ORDER BY user_account_id`;
    return rows.map((r) => r.user_account_id);
  }

  async isLastActiveTenantAdmin(
    tx: IdentityTx,
    tenantId: string,
    userId: string,
  ): Promise<boolean> {
    const rows = await tx.$queryRaw<{ total: number; me: boolean | null }[]>`
      SELECT count(DISTINCT ra.user_account_id)::int AS total, bool_or(ra.user_account_id = ${userId}::uuid) AS me
        FROM app.role_assignments ra
        JOIN app.roles r ON r.tenant_id = ra.tenant_id AND r.id = ra.role_id AND r.code = 'TENANT_ADMIN' AND r.is_system
        JOIN app.user_accounts u ON u.tenant_id = ra.tenant_id AND u.id = ra.user_account_id AND u.status = 'ACTIVE'
       WHERE ra.tenant_id = ${tenantId}::uuid AND ra.effective_from <= CURRENT_DATE
         AND (ra.effective_to IS NULL OR ra.effective_to > CURRENT_DATE)`;
    const r = rows[0];
    return r?.me === true && Number(r.total) === 1;
  }
}
