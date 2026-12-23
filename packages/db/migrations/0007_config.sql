-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0007_config.down.sql
-- 0007 — entitlements, quotas, flags, overrides, `app.config_values`, `app.quota_usage`, custom field
-- definitions (R0 LLD §6.4 row 0007, slice S06).
-- DDL: R0 LLD §6.2 verbatim, in LLD text order — control: LLD-R0-DB-012 tenant_entitlements, -013
-- tenant_quotas, -014 feature_flags, -015 feature_flag_overrides; app: LLD-R0-DB-036 config_values,
-- -037 custom_field_definitions, -023 quota_usage. `control` has no RLS by design (LLD-R0-ADR-002):
-- access is by role and the four control tables are added to the reviewed Gate 1 allowlist. The three
-- app tables carry the §6.3 tenant_isolation template exactly as printed in the LLD.
-- The EXCLUDE constraint on app.config_values needs btree_gist, created by 0001 (§6.2.1).
-- No seed: §6.5 seeds `ref.modules` / `ref.quotas` in 0002 (already applied); feature flags are a
-- "flag registry in code", synced on deploy (§6.5 row "Feature flags"), not a migration seed;
-- tenant entitlements / quotas are written by provisioning, the console and billing.
-- [OPEN-DECISION] ref.data_dictionary rows: §6.5 says they ship "in the same migration as the column",
-- but no migration 0001–0006 ships any and the record types are not named; not invented here (same
-- item as Docs/execution/S05_CRYPTO_ELIGIBILITY.md, TEST-054).

-- LLD-R0-DB-012 control.tenant_entitlements [BP] §2.4. Class C.
CREATE TABLE control.tenant_entitlements (
  tenant_id    uuid NOT NULL REFERENCES control.tenants(id),
  module_code  text NOT NULL,                                  -- ref.modules.code (logical, same DB but ref is global)
  enabled      boolean NOT NULL,
  source       text NOT NULL CHECK (source IN ('PLAN','CONSOLE','TRIAL','BILLING')),
  valid_until  timestamptz,
  version      int NOT NULL DEFAULT 1,
  updated_by   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, module_code)
);
GRANT SELECT ON control.tenant_entitlements TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.tenant_entitlements TO control_rw;

-- LLD-R0-DB-013 control.tenant_quotas [BP] §2.4. Class C.
CREATE TABLE control.tenant_quotas (
  tenant_id   uuid NOT NULL REFERENCES control.tenants(id),
  quota_code  text NOT NULL,                                   -- ref.quotas.code
  limit_value numeric(20,4) NOT NULL CHECK (limit_value >= 0),
  version     int NOT NULL DEFAULT 1,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, quota_code)
);
GRANT SELECT ON control.tenant_quotas TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.tenant_quotas TO control_rw;

-- LLD-R0-DB-014 control.feature_flags — L0 flag registry (operational flags, not entitlements). Class C.
CREATE TABLE control.feature_flags (
  key          text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_.]{2,80}$'),
  description  text NOT NULL,
  value_type   text NOT NULL CHECK (value_type IN ('BOOLEAN','STRING','INTEGER')),
  default_value jsonb NOT NULL,
  owner_module text NOT NULL,
  expires_at   date,                                           -- release flags must expire; CI warns past expiry
  version      int NOT NULL DEFAULT 1,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON control.feature_flags TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.feature_flags TO control_rw;

-- LLD-R0-DB-015 control.feature_flag_overrides — per environment-wide or per tenant (L1 plan / ops)
CREATE TABLE control.feature_flag_overrides (
  flag_key   text NOT NULL REFERENCES control.feature_flags(key),
  scope      text NOT NULL CHECK (scope IN ('GLOBAL','PLAN_TIER','TENANT')),
  scope_ref  text NOT NULL,                                    -- '*', 'ENTERPRISE', or tenant uuid
  value      jsonb NOT NULL,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (flag_key, scope, scope_ref)
);
GRANT SELECT ON control.feature_flag_overrides TO platform_ro;  GRANT SELECT, INSERT, UPDATE, DELETE ON control.feature_flag_overrides TO control_rw;

-- LLD-R0-DB-036 app.config_values — L2 tenant/scope configuration (Section 6.6)
CREATE TABLE app.config_values (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  namespace text NOT NULL CHECK (namespace ~ '^[a-z][a-z0-9_]{1,40}$'),
  key       text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_.]{1,80}$'),
  scope_type text NOT NULL CHECK (scope_type IN ('TENANT','LEGAL_ENTITY','LOCATION','ORG_UNIT','USER')),
  scope_id  uuid,
  value     jsonb NOT NULL,
  schema_version int NOT NULL,
  effective_from date NOT NULL, effective_to date,
  updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  CHECK ((scope_type = 'TENANT') = (scope_id IS NULL)),
  CHECK (effective_to IS NULL OR effective_to > effective_from),
  CHECK (octet_length(value::text) <= 16384),
  EXCLUDE USING gist (tenant_id WITH =, namespace WITH =, key WITH =, scope_type WITH =,
                      (coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
                      daterange(effective_from, effective_to, '[)') WITH &&)
);
CREATE INDEX config_values_lookup_idx ON app.config_values (tenant_id, namespace, key, scope_type, scope_id, effective_from DESC);
ALTER TABLE app.config_values ENABLE ROW LEVEL SECURITY; ALTER TABLE app.config_values FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.config_values USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.config_values TO app_rw;

-- LLD-R0-DB-037 app.custom_field_definitions [BP] §3.3 signature
CREATE TABLE app.custom_field_definitions (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  entity   text NOT NULL CHECK (entity IN ('employees','leave_requests','expense_claims','tickets','assets','legal_entities','org_units','locations')),
  key      text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  type     text NOT NULL CHECK (type IN ('TEXT','NUMBER','DATE','BOOLEAN','PICKLIST','MULTI_PICKLIST')),   -- NUMBER stored as string [BP]
  version  int NOT NULL DEFAULT 1,
  pii_class text CHECK (pii_class IN ('A','B')),               -- non-NULL ⇒ Law 9 encryption path
  reportable boolean NOT NULL DEFAULT false,
  required   boolean NOT NULL DEFAULT false,
  validation jsonb NOT NULL DEFAULT '{}',                      -- {maxLength, regex(RE2 subset), min, max, options[]}
  label_i18n jsonb NOT NULL,                                   -- {"en": "...", "hi": "..."}
  status   text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ACTIVE','RETIRED')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, entity, key, version),
  CHECK (NOT (pii_class IS NOT NULL AND reportable))           -- encrypted fields are never projected for reporting [DERIVED] §3.3 + §1.9
);
CREATE UNIQUE INDEX custom_field_active_uq ON app.custom_field_definitions (tenant_id, entity, key) WHERE status = 'ACTIVE';
ALTER TABLE app.custom_field_definitions ENABLE ROW LEVEL SECURITY; ALTER TABLE app.custom_field_definitions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.custom_field_definitions USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.custom_field_definitions TO app_rw;  GRANT SELECT ON app.custom_field_definitions TO analytics_ro;

-- LLD-R0-DB-023 app.quota_usage — instant quota counters maintained in TenantTx
CREATE TABLE app.quota_usage (
  tenant_id uuid NOT NULL, quota_code text NOT NULL,
  used numeric(20,4) NOT NULL DEFAULT 0 CHECK (used >= 0),
  last_alert_pct smallint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, quota_code)
);
ALTER TABLE app.quota_usage ENABLE ROW LEVEL SECURITY; ALTER TABLE app.quota_usage FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.quota_usage USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.quota_usage TO app_rw;
