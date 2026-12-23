// `CredentialStore` over `control.credential_mappings` and `control.webhook_mappings` through a `control_rw` pool
// (LLD-R0-DB-008/009, ADR-005; both tables are on the reviewed Gate 1 control allowlist). SCIM secrets are stored
// as SHA-256 only (high-entropy secret ⇒ unkeyed hash is safe, per the DDL comment).
import type pg from 'pg';

import type { CredentialStore, ScimCredentialRecord } from '../ports/index.js';

interface CredRow {
  id: string;
  tenant_id: string;
  prefix: string;
  subject_ref: string | null;
  status: 'ACTIVE' | 'REVOKED';
  expires_at: Date | null;
  created_at: Date;
}
const rec = (r: CredRow): ScimCredentialRecord => ({
  id: r.id,
  tenantId: r.tenant_id,
  prefix: r.prefix,
  subjectRef: r.subject_ref,
  status: r.status,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
});

export class PgCredentialStore implements CredentialStore {
  constructor(private readonly pool: pg.Pool) {}

  async create(c: Parameters<CredentialStore['create']>[0]): Promise<void> {
    await this.pool.query(
      `INSERT INTO control.credential_mappings
         (id, credential_kind, secret_sha256, prefix, tenant_id, subject_ref, expires_at, created_by)
       VALUES ($1, 'SCIM_TOKEN', $2, $3, $4, $5, $6, $7)`,
      [c.id, c.secretSha256, c.prefix, c.tenantId, c.name, c.expiresAt, c.createdBy],
    );
  }

  async resolveScim(secretSha256: Buffer, now: Date) {
    const { rows } = await this.pool.query<{ id: string; tenant_id: string }>(
      `UPDATE control.credential_mappings SET last_used_at = $2
        WHERE secret_sha256 = $1 AND credential_kind = 'SCIM_TOKEN' AND status = 'ACTIVE'
          AND (expires_at IS NULL OR expires_at > $2)
        RETURNING id, tenant_id`,
      [secretSha256, now],
    );
    const r = rows[0];
    return r ? { id: r.id, tenantId: r.tenant_id } : null;
  }

  async revoke(tenantId: string, id: string, now: Date): Promise<ScimCredentialRecord | null> {
    const { rows } = await this.pool.query<CredRow>(
      `UPDATE control.credential_mappings
          SET status = 'REVOKED', revoked_at = coalesce(revoked_at, $3)
        WHERE id = $1 AND tenant_id = $2 AND credential_kind = 'SCIM_TOKEN'
        RETURNING id, tenant_id, prefix, subject_ref, status, expires_at, created_at`,
      [id, tenantId, now],
    );
    return rows[0] ? rec(rows[0]) : null;
  }

  async list(tenantId: string): Promise<readonly ScimCredentialRecord[]> {
    const { rows } = await this.pool.query<CredRow>(
      `SELECT id, tenant_id, prefix, subject_ref, status, expires_at, created_at
         FROM control.credential_mappings
        WHERE tenant_id = $1 AND credential_kind = 'SCIM_TOKEN' ORDER BY id`,
      [tenantId],
    );
    return rows.map(rec);
  }

  async resolveWebhookTenant(provider: string, externalId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ tenant_id: string }>(
      `SELECT tenant_id FROM control.webhook_mappings WHERE provider = $1 AND external_id = $2 AND status = 'ACTIVE'`,
      [provider, externalId],
    );
    return rows[0]?.tenant_id ?? null;
  }

  async orgExternalId(tenantId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ external_id: string }>(
      `SELECT external_id FROM control.webhook_mappings
        WHERE provider = 'idp' AND tenant_id = $1 AND status = 'ACTIVE' ORDER BY created_at LIMIT 1`,
      [tenantId],
    );
    return rows[0]?.external_id ?? null;
  }
}
