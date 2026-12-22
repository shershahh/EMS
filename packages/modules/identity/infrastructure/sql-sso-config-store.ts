// app.sso_config adapter (migration 0019). Runs inside the caller's TenantTx, so RLS scopes every statement.
import type { IdentityTx, SsoConfigRow, SsoConfigStore } from '../ports/index.js';

interface Raw {
  saml_metadata_url: string | null;
  saml_metadata_provided: boolean;
  enforce_sso: boolean;
  mfa_required: boolean;
  updated_at: Date;
  version: number;
}
const map = (r: Raw): SsoConfigRow => ({
  samlMetadataUrl: r.saml_metadata_url,
  samlMetadataProvided: r.saml_metadata_provided,
  enforceSso: r.enforce_sso,
  mfaRequired: r.mfa_required,
  updatedAt: r.updated_at,
  version: r.version,
});

export class SqlSsoConfigStore implements SsoConfigStore {
  async get(tx: IdentityTx, tenantId: string): Promise<SsoConfigRow | null> {
    const rows = await tx.$queryRaw<Raw[]>`
      SELECT saml_metadata_url, saml_metadata_provided, enforce_sso, mfa_required, updated_at, version
        FROM app.sso_config WHERE tenant_id = ${tenantId}::uuid`;
    return rows[0] ? map(rows[0]) : null;
  }

  async save(
    tx: IdentityTx,
    tenantId: string,
    v: Omit<SsoConfigRow, 'updatedAt' | 'version'>,
    expected: readonly number[] | null,
    updatedBy: string | null,
  ): Promise<SsoConfigRow | null> {
    const rows =
      expected === null
        ? await tx.$queryRaw<Raw[]>`
            INSERT INTO app.sso_config
              (tenant_id, saml_metadata_url, saml_metadata_provided, enforce_sso, mfa_required, updated_by)
            VALUES (${tenantId}::uuid, ${v.samlMetadataUrl}, ${v.samlMetadataProvided}, ${v.enforceSso},
                    ${v.mfaRequired}, ${updatedBy}::uuid)
            ON CONFLICT (tenant_id) DO NOTHING
            RETURNING saml_metadata_url, saml_metadata_provided, enforce_sso, mfa_required, updated_at, version`
        : await tx.$queryRaw<Raw[]>`
            UPDATE app.sso_config
               SET saml_metadata_url = ${v.samlMetadataUrl}, saml_metadata_provided = ${v.samlMetadataProvided},
                   enforce_sso = ${v.enforceSso}, mfa_required = ${v.mfaRequired},
                   updated_by = ${updatedBy}::uuid, updated_at = now(), version = version + 1
             WHERE tenant_id = ${tenantId}::uuid AND version = ANY(${[...expected]}::int[])
            RETURNING saml_metadata_url, saml_metadata_provided, enforce_sso, mfa_required, updated_at, version`;
    return rows[0] ? map(rows[0]) : null;
  }
}
