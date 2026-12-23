// ApproverDirectory adapter skeleton (R0 LLD §11.1; DDL 0008 user_accounts, 0009 roles/role_assignments,
// 0010 org_units/org_unit_parents). Reads app tables through the caller's WorkflowTx only (RLS scopes the
// tenant; the port carries no tenant id). Everything is read-only SQL with bound parameters.
//
// Open points, not invented (see the report's CONF candidates):
//  * How a workflow subject maps to an org unit / legal entity is not in the LLD. `SubjectScopeResolver`
//    is injectable; the default reads `context.orgUnitId` / `context.legalEntityId` and, when absent, the
//    scope is unknown and only TENANT-scoped holders match (fail closed to the widest-authority holders,
//    never to a guessed unit).
//  * Queue -> role code mapping (HR -> HR_ADMIN, TENANT_ADMIN -> TENANT_ADMIN) uses the R0 system role codes of
//    ref.system_roles (0002); the LLD only says "role-backed queue (HR / TENANT_ADMIN)".
//  * MANAGER: the R0 DDL has no reporting-line table (`ReportingLinePort` is R1), so `managers` returns [].
import type { ApproverDirectory, UserState, WorkflowTx } from '../ports/runtime.js';

export interface SubjectScope {
  orgUnitId?: string;
  legalEntityId?: string;
}
export type SubjectScopeResolver = (
  tx: WorkflowTx,
  subject: { subjectType: string; subjectId: string; context: Record<string, unknown> },
) => Promise<SubjectScope>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (v: unknown): string | undefined =>
  typeof v === 'string' && UUID.test(v) ? v : undefined;

export const contextSubjectScope: SubjectScopeResolver = async (_tx, subject) => {
  const scope: SubjectScope = {};
  const ou = asUuid(subject.context['orgUnitId']);
  const le = asUuid(subject.context['legalEntityId']);
  if (ou) scope.orgUnitId = ou;
  if (le) scope.legalEntityId = le;
  return scope;
};

const QUEUE_ROLE: Record<'HR' | 'TENANT_ADMIN', string> = {
  HR: 'HR_ADMIN',
  TENANT_ADMIN: 'TENANT_ADMIN',
};

interface IdRow {
  id: string;
}

export class SqlApproverDirectory implements ApproverDirectory {
  constructor(private readonly resolveScope: SubjectScopeResolver = contextSubjectScope) {}

  async roleHolders(
    tx: WorkflowTx,
    input: Parameters<ApproverDirectory['roleHolders']>[1],
  ): Promise<string[]> {
    const scope =
      input.scopeFrom === 'TENANT'
        ? {}
        : await this.resolveScope(tx, {
            subjectType: input.subjectType,
            subjectId: input.subjectId,
            context: input.context,
          });
    let rows: IdRow[];
    if (input.scopeFrom === 'SUBJECT_ORG_UNIT' && scope.orgUnitId) {
      // TENANT scope, the unit's legal entity, or the unit / any ancestor (effective-dated edges).
      rows = await tx.$queryRaw<IdRow[]>`
        WITH RECURSIVE chain(id) AS (
          SELECT ${scope.orgUnitId}::uuid
          UNION
          SELECT p.parent_id FROM app.org_unit_parents p JOIN chain c ON p.child_id = c.id
           WHERE p.effective_from <= current_date AND (p.effective_to IS NULL OR p.effective_to > current_date)
        )
        SELECT DISTINCT ra.user_account_id AS id
          FROM app.role_assignments ra
          JOIN app.roles r ON r.tenant_id = ra.tenant_id AND r.id = ra.role_id
         WHERE r.code = ${input.roleCode} AND r.status = 'ACTIVE'
           AND ra.effective_from <= current_date AND (ra.effective_to IS NULL OR ra.effective_to > current_date)
           AND (ra.scope_type = 'TENANT'
                OR (ra.scope_type = 'ORG_UNIT' AND ra.scope_id IN (SELECT id FROM chain))
                OR (ra.scope_type = 'LEGAL_ENTITY' AND ra.scope_id IN
                     (SELECT ou.legal_entity_id FROM app.org_units ou WHERE ou.id = ${scope.orgUnitId}::uuid)))
         ORDER BY 1`;
    } else if (input.scopeFrom === 'SUBJECT_LEGAL_ENTITY' && scope.legalEntityId) {
      rows = await tx.$queryRaw<IdRow[]>`
        SELECT DISTINCT ra.user_account_id AS id
          FROM app.role_assignments ra
          JOIN app.roles r ON r.tenant_id = ra.tenant_id AND r.id = ra.role_id
         WHERE r.code = ${input.roleCode} AND r.status = 'ACTIVE'
           AND ra.effective_from <= current_date AND (ra.effective_to IS NULL OR ra.effective_to > current_date)
           AND (ra.scope_type = 'TENANT'
                OR (ra.scope_type = 'LEGAL_ENTITY' AND ra.scope_id = ${scope.legalEntityId}::uuid))
         ORDER BY 1`;
    } else {
      rows = await tx.$queryRaw<IdRow[]>`
        SELECT DISTINCT ra.user_account_id AS id
          FROM app.role_assignments ra
          JOIN app.roles r ON r.tenant_id = ra.tenant_id AND r.id = ra.role_id
         WHERE r.code = ${input.roleCode} AND r.status = 'ACTIVE' AND ra.scope_type = 'TENANT'
           AND ra.effective_from <= current_date AND (ra.effective_to IS NULL OR ra.effective_to > current_date)
         ORDER BY 1`;
    }
    return rows.map((r) => r.id);
  }

  /** R0: no reporting-line data (ReportingLinePort is R1), so the chain is empty (§11.1). */
  async managers(): Promise<string[]> {
    return [];
  }

  async userStates(tx: WorkflowTx, userIds: readonly string[]): Promise<Map<string, UserState>> {
    const ids = userIds.filter((u) => UUID.test(u));
    const out = new Map<string, UserState>();
    if (ids.length === 0) return out;
    const rows = await tx.$queryRaw<{ id: string; status: UserState }[]>`
      SELECT id, status FROM app.user_accounts WHERE id = ANY(${ids}::uuid[])`;
    for (const r of rows) out.set(r.id, r.status);
    return out;
  }

  async queueMembers(tx: WorkflowTx, queue: 'HR' | 'TENANT_ADMIN'): Promise<string[]> {
    const rows = await tx.$queryRaw<IdRow[]>`
      SELECT DISTINCT ra.user_account_id AS id
        FROM app.role_assignments ra
        JOIN app.roles r ON r.tenant_id = ra.tenant_id AND r.id = ra.role_id
        JOIN app.user_accounts u ON u.tenant_id = ra.tenant_id AND u.id = ra.user_account_id
       WHERE r.code = ${QUEUE_ROLE[queue]} AND r.status = 'ACTIVE' AND u.status = 'ACTIVE'
         AND ra.effective_from <= current_date AND (ra.effective_to IS NULL OR ra.effective_to > current_date)
       ORDER BY 1`;
    return rows.map((r) => r.id);
  }
}
