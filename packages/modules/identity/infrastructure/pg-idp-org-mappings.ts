// Write side of the tenant's IdP organization mapping: `control.webhook_mappings` (provider `idp`) through a
// `control_rw` pool (LLD-R0-DB-008: SELECT, INSERT, UPDATE granted; no RLS on `control`). The read side is
// `PgCredentialStore.orgExternalId`. R0 LLD PV-05 proof: the external id stored here, looked up before create.
import type pg from 'pg';

export interface IdpOrgMappings {
  /** The tenant's ACTIVE IdP organization id, or `null`. */
  find(tenantId: string): Promise<string | null>;
  /** Idempotent. Throws when `externalId` is already mapped to a different tenant. */
  register(tenantId: string, externalId: string): Promise<void>;
}

export class PgIdpOrgMappings implements IdpOrgMappings {
  constructor(private readonly pool: pg.Pool) {}

  async find(tenantId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ external_id: string }>(
      `SELECT external_id FROM control.webhook_mappings
        WHERE provider = 'idp' AND tenant_id = $1 AND status = 'ACTIVE' ORDER BY created_at LIMIT 1`,
      [tenantId],
    );
    return rows[0]?.external_id ?? null;
  }

  async register(tenantId: string, externalId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO control.webhook_mappings (provider, external_id, tenant_id)
       VALUES ('idp', $1, $2) ON CONFLICT (provider, external_id) DO NOTHING`,
      [externalId, tenantId],
    );
    const { rows } = await this.pool.query<{ tenant_id: string; status: string }>(
      `SELECT tenant_id, status FROM control.webhook_mappings WHERE provider = 'idp' AND external_id = $1`,
      [externalId],
    );
    const r = rows[0];
    if (!r || r.tenant_id !== tenantId || r.status !== 'ACTIVE')
      throw new Error('idp organization id is already mapped to another tenant or revoked');
  }
}
