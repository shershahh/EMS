// PostgreSQL adapter of `AuthzRepository` (R0 LLD §6.2 DB-028..030, DB-054..057). Runs inside the caller's
// TenantTx (RLS binds `app.current_tenant`); every tenant statement also filters on `tenant_id` explicitly.
// Only constant SQL with bound parameters; no `$queryRawUnsafe`.
import type {
  AssignmentFilter,
  AssignmentRecord,
  AuthzRepository,
  AuthzTx,
  GrantRow,
  NewAssignment,
  PermissionDef,
  PermissionKey,
  RoleRecord,
  SodRule,
} from '../ports/index.js';

interface RoleRow {
  id: string;
  code: string;
  name: string;
  isSystem: boolean;
  status: 'ACTIVE' | 'ARCHIVED';
  version: number;
  permissions: string[];
}

const toRole = (r: RoleRow): RoleRecord => ({
  id: r.id,
  code: r.code,
  name: r.name,
  isSystem: r.isSystem,
  status: r.status,
  version: Number(r.version),
  permissions: r.permissions,
});

type AssignmentRow = Omit<AssignmentRecord, 'version'> & { version: number };
const toAssignment = (r: AssignmentRow): AssignmentRecord => ({ ...r, version: Number(r.version) });

export class PgAuthzRepository implements AuthzRepository {
  async loadGrants(
    tx: AuthzTx,
    tenantId: string,
    userId: string,
    onDate: string,
  ): Promise<GrantRow[]> {
    return tx.$queryRaw<GrantRow[]>`
      SELECT rp.permission_key AS "permissionKey", ra.scope_type AS "scopeType",
             ra.scope_id::text AS "scopeId", r.code AS "roleCode", r.is_system AS "roleIsSystem"
        FROM app.role_assignments ra
        JOIN app.roles r ON r.tenant_id = ra.tenant_id AND r.id = ra.role_id AND r.status = 'ACTIVE'
        JOIN app.role_permissions rp ON rp.tenant_id = r.tenant_id AND rp.role_id = r.id
       WHERE ra.tenant_id = ${tenantId}::uuid AND ra.user_account_id = ${userId}::uuid
         AND ra.effective_from <= ${onDate}::date
         AND (ra.effective_to IS NULL OR ra.effective_to > ${onDate}::date)`;
  }

  async loadCatalog(tx: AuthzTx): Promise<PermissionDef[]> {
    return tx.$queryRaw<PermissionDef[]>`
      SELECT key, module, description, data_class_max AS "dataClassMax", step_up AS "stepUp",
             assignable_scopes AS "assignableScopes"
        FROM ref.permissions ORDER BY key`;
  }

  async loadSodRules(tx: AuthzTx): Promise<SodRule[]> {
    return tx.$queryRaw<SodRule[]>`
      SELECT id, permission_a AS "permissionA", permission_b AS "permissionB", description
        FROM ref.sod_rules ORDER BY id`;
  }

  async listRoles(tx: AuthzTx, tenantId: string): Promise<RoleRecord[]> {
    const rows = await tx.$queryRaw<RoleRow[]>`
      SELECT r.id::text AS id, r.code, r.name, r.is_system AS "isSystem", r.status, r.version,
             coalesce(array_agg(rp.permission_key ORDER BY rp.permission_key)
                      FILTER (WHERE rp.permission_key IS NOT NULL), '{}') AS permissions
        FROM app.roles r
        LEFT JOIN app.role_permissions rp ON rp.tenant_id = r.tenant_id AND rp.role_id = r.id
       WHERE r.tenant_id = ${tenantId}::uuid
       GROUP BY r.tenant_id, r.id`;
    return rows.map(toRole);
  }

  async getRole(tx: AuthzTx, tenantId: string, roleId: string): Promise<RoleRecord | null> {
    const rows = await tx.$queryRaw<RoleRow[]>`
      SELECT r.id::text AS id, r.code, r.name, r.is_system AS "isSystem", r.status, r.version,
             coalesce(array_agg(rp.permission_key ORDER BY rp.permission_key)
                      FILTER (WHERE rp.permission_key IS NOT NULL), '{}') AS permissions
        FROM app.roles r
        LEFT JOIN app.role_permissions rp ON rp.tenant_id = r.tenant_id AND rp.role_id = r.id
       WHERE r.tenant_id = ${tenantId}::uuid AND r.id = ${roleId}::uuid
       GROUP BY r.tenant_id, r.id`;
    return rows[0] ? toRole(rows[0]) : null;
  }

  async insertRole(
    tx: AuthzTx,
    tenantId: string,
    role: { id: string; code: string; name: string; permissions: readonly PermissionKey[] },
  ): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO app.roles (tenant_id, id, code, name, is_system)
      VALUES (${tenantId}::uuid, ${role.id}::uuid, ${role.code}, ${role.name}, false)`;
    await tx.$executeRaw`
      INSERT INTO app.role_permissions (tenant_id, role_id, permission_key)
      SELECT ${tenantId}::uuid, ${role.id}::uuid, unnest(${[...role.permissions]}::text[])`;
  }

  async updateRole(
    tx: AuthzTx,
    tenantId: string,
    roleId: string,
    expectedVersion: number,
    patch: { name?: string; permissions?: readonly PermissionKey[]; status?: 'ARCHIVED' },
  ): Promise<boolean> {
    const updated = await tx.$executeRaw`
      UPDATE app.roles
         SET name = coalesce(${patch.name ?? null}::text, name),
             status = coalesce(${patch.status ?? null}::text, status),
             updated_at = now(), version = version + 1
       WHERE tenant_id = ${tenantId}::uuid AND id = ${roleId}::uuid
         AND version = ${expectedVersion}::int AND is_system = false`;
    if (updated !== 1) return false;
    if (patch.permissions !== undefined) {
      await tx.$executeRaw`
        DELETE FROM app.role_permissions
         WHERE tenant_id = ${tenantId}::uuid AND role_id = ${roleId}::uuid`;
      await tx.$executeRaw`
        INSERT INTO app.role_permissions (tenant_id, role_id, permission_key)
        SELECT ${tenantId}::uuid, ${roleId}::uuid, unnest(${[...patch.permissions]}::text[])`;
    }
    return true;
  }

  async countActiveOrFutureAssignmentsOfRole(
    tx: AuthzTx,
    tenantId: string,
    roleId: string,
    onDate: string,
  ): Promise<number> {
    const rows = await tx.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM app.role_assignments
       WHERE tenant_id = ${tenantId}::uuid AND role_id = ${roleId}::uuid
         AND (effective_to IS NULL OR effective_to > ${onDate}::date)`;
    return Number(rows[0]?.n ?? 0);
  }

  async activeAssignmentsOfRole(
    tx: AuthzTx,
    tenantId: string,
    roleId: string,
    onDate: string,
  ): Promise<Array<{ assignmentId: string; userId: string }>> {
    return tx.$queryRaw<Array<{ assignmentId: string; userId: string }>>`
      SELECT id::text AS "assignmentId", user_account_id::text AS "userId"
        FROM app.role_assignments
       WHERE tenant_id = ${tenantId}::uuid AND role_id = ${roleId}::uuid
         AND effective_from <= ${onDate}::date AND (effective_to IS NULL OR effective_to > ${onDate}::date)`;
  }

  async listAssignments(
    tx: AuthzTx,
    tenantId: string,
    f: AssignmentFilter,
    after: string | null,
    limit: number,
  ): Promise<AssignmentRecord[]> {
    const rows = await tx.$queryRaw<AssignmentRow[]>`
      SELECT ra.id::text AS id, ra.user_account_id::text AS "userId", ra.role_id::text AS "roleId",
             r.code AS "roleCode", ra.scope_type AS "scopeType", ra.scope_id::text AS "scopeId",
             to_char(ra.effective_from, 'YYYY-MM-DD') AS "effectiveFrom",
             to_char(ra.effective_to, 'YYYY-MM-DD') AS "effectiveTo",
             ra.granted_by AS "grantedBy", ra.source, ra.version
        FROM app.role_assignments ra
        JOIN app.roles r ON r.tenant_id = ra.tenant_id AND r.id = ra.role_id
       WHERE ra.tenant_id = ${tenantId}::uuid
         AND (${f.userId ?? null}::uuid IS NULL OR ra.user_account_id = ${f.userId ?? null}::uuid)
         AND (${f.roleId ?? null}::uuid IS NULL OR ra.role_id = ${f.roleId ?? null}::uuid)
         AND (${f.activeOn ?? null}::date IS NULL OR
              (ra.effective_from <= ${f.activeOn ?? null}::date
               AND (ra.effective_to IS NULL OR ra.effective_to > ${f.activeOn ?? null}::date)))
         AND (${after}::uuid IS NULL OR ra.id > ${after}::uuid)
       ORDER BY ra.id
       LIMIT ${limit}::int`;
    return rows.map(toAssignment);
  }

  async getAssignment(tx: AuthzTx, tenantId: string, id: string): Promise<AssignmentRecord | null> {
    const rows = await tx.$queryRaw<AssignmentRow[]>`
      SELECT ra.id::text AS id, ra.user_account_id::text AS "userId", ra.role_id::text AS "roleId",
             r.code AS "roleCode", ra.scope_type AS "scopeType", ra.scope_id::text AS "scopeId",
             to_char(ra.effective_from, 'YYYY-MM-DD') AS "effectiveFrom",
             to_char(ra.effective_to, 'YYYY-MM-DD') AS "effectiveTo",
             ra.granted_by AS "grantedBy", ra.source, ra.version
        FROM app.role_assignments ra
        JOIN app.roles r ON r.tenant_id = ra.tenant_id AND r.id = ra.role_id
       WHERE ra.tenant_id = ${tenantId}::uuid AND ra.id = ${id}::uuid`;
    return rows[0] ? toAssignment(rows[0]) : null;
  }

  async insertAssignment(tx: AuthzTx, tenantId: string, a: NewAssignment): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO app.role_assignments
        (tenant_id, id, user_account_id, role_id, scope_type, scope_id, effective_from, effective_to,
         granted_by, source)
      VALUES (${tenantId}::uuid, ${a.id}::uuid, ${a.userId}::uuid, ${a.roleId}::uuid, ${a.scopeType},
              ${a.scopeId}::uuid, ${a.effectiveFrom}::date, ${a.effectiveTo}::date, ${a.grantedBy}, 'ADMIN')`;
  }

  async endAssignment(
    tx: AuthzTx,
    tenantId: string,
    id: string,
    effectiveTo: string,
    expectedVersion: number,
  ): Promise<boolean> {
    const n = await tx.$executeRaw`
      UPDATE app.role_assignments SET effective_to = ${effectiveTo}::date, version = version + 1
       WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid AND version = ${expectedVersion}::int`;
    return n === 1;
  }

  async countOtherTenantAdmins(
    tx: AuthzTx,
    tenantId: string,
    excludingAssignmentId: string | null,
    onDate: string,
  ): Promise<number> {
    const rows = await tx.$queryRaw<Array<{ n: number }>>`
      SELECT count(DISTINCT ra.user_account_id)::int AS n
        FROM app.role_assignments ra
        JOIN app.roles r ON r.tenant_id = ra.tenant_id AND r.id = ra.role_id
                        AND r.code = 'TENANT_ADMIN' AND r.is_system AND r.status = 'ACTIVE'
        JOIN app.user_accounts u ON u.tenant_id = ra.tenant_id AND u.id = ra.user_account_id
                                AND u.status = 'ACTIVE'
       WHERE ra.tenant_id = ${tenantId}::uuid AND ra.scope_type = 'TENANT'
         AND (${excludingAssignmentId}::uuid IS NULL OR ra.id <> ${excludingAssignmentId}::uuid)
         AND ra.effective_from <= ${onDate}::date
         AND (ra.effective_to IS NULL OR ra.effective_to > ${onDate}::date)`;
    return Number(rows[0]?.n ?? 0);
  }

  async userExists(tx: AuthzTx, tenantId: string, userId: string): Promise<boolean> {
    const rows = await tx.$queryRaw<Array<{ ok: number }>>`
      SELECT 1 AS ok FROM app.user_accounts
       WHERE tenant_id = ${tenantId}::uuid AND id = ${userId}::uuid AND status <> 'DEACTIVATED'`;
    return rows.length > 0;
  }
}
