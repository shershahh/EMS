// Scope target lookup for grants (R0 LLD §5.4.3 scopes). Interim reader of the org tables (DB-031..036)
// until `OrgFacade` (S09) exists; swap this adapter for an OrgFacade-backed one then (CONF-IMPL candidate).
// ORG_UNIT carries the unit and its ancestors on `onDate` so that a grant on a parent unit covers it.
import type { AuthzTx, ScopeAttributes, ScopeTargetResolver, ScopeType } from '../ports/index.js';

const MAX_DEPTH = 64;

export class PgScopeTargetResolver implements ScopeTargetResolver {
  async attributesOf(
    tx: AuthzTx,
    tenantId: string,
    type: ScopeType,
    id: string,
    onDate: string,
  ): Promise<ScopeAttributes | null> {
    switch (type) {
      case 'TENANT':
      case 'SELF':
      case 'REPORTS':
        return {};
      case 'LEGAL_ENTITY': {
        const r = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM app.legal_entities WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid`;
        return r.length > 0 ? { legalEntityId: id } : null;
      }
      case 'LOCATION': {
        const r = await tx.$queryRaw<Array<{ le: string }>>`
          SELECT legal_entity_id::text AS le FROM app.locations
           WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid`;
        return r[0] ? { locationId: id, legalEntityId: r[0].le } : null;
      }
      case 'COST_CENTRE': {
        const r = await tx.$queryRaw<Array<{ le: string }>>`
          SELECT legal_entity_id::text AS le FROM app.cost_centres
           WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid`;
        return r[0] ? { costCentreId: id, legalEntityId: r[0].le } : null;
      }
      case 'ORG_UNIT': {
        const unit = await tx.$queryRaw<Array<{ le: string }>>`
          SELECT legal_entity_id::text AS le FROM app.org_units
           WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid`;
        if (!unit[0]) return null;
        const chain = await tx.$queryRaw<Array<{ id: string }>>`
          WITH RECURSIVE anc(id, depth) AS (
            SELECT ${id}::uuid, 0
            UNION ALL
            SELECT p.parent_id, anc.depth + 1
              FROM anc
              JOIN app.org_unit_parents p
                ON p.tenant_id = ${tenantId}::uuid AND p.child_id = anc.id
               AND p.effective_from <= ${onDate}::date
               AND (p.effective_to IS NULL OR p.effective_to > ${onDate}::date)
             WHERE anc.depth < ${MAX_DEPTH}::int)
          SELECT id::text AS id FROM anc`;
        return { orgUnitIds: chain.map((c) => c.id), legalEntityId: unit[0].le };
      }
    }
  }
}
