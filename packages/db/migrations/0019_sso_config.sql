-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0019_sso_config.down.sql
-- 0019 — app.sso_config: tenant SSO / MFA settings last applied through API-013 PUT /identity/sso.
-- D-candidate (R0 LLD §7.1 API-013 is `IM` / ETag `U+T` but §6.2 has no table for the configuration): the smallest
-- additive option is one row per tenant carrying `version` (the ETag source, §6.1 `W/"{version}"`). SAML metadata XML
-- is not stored (only whether it was provided); no secret material lives here. App table, tenant_isolation template
-- of §6.3 as printed for sibling tables (see 0009); no control table, so the Gate 1 allowlist is unchanged.
CREATE TABLE app.sso_config (
  tenant_id uuid NOT NULL,
  saml_metadata_url text,
  saml_metadata_provided boolean NOT NULL DEFAULT false,
  enforce_sso boolean NOT NULL,
  mfa_required boolean NOT NULL,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id)
);
ALTER TABLE app.sso_config ENABLE ROW LEVEL SECURITY; ALTER TABLE app.sso_config FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.sso_config USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.sso_config TO app_rw;
