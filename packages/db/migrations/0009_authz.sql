-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0009_authz.down.sql
-- 0009 — roles, role permissions, role assignments, scim group mappings (R0 LLD §6.4 row 0009,
-- slice S08).
-- DDL: R0 LLD §6.2 blocks verbatim — LLD-R0-DB-028 roles, -029 role_permissions, -030 role_assignments,
-- -011 scim_group_mappings. Block order follows dependencies, not LLD text order: the LLD prints DB-011
-- before DB-028 but its own FK comment says "app.roles created earlier in migration order".
-- All four are app tables with the §6.3 tenant_isolation template as printed; no control table, so
-- the Gate 1 allowlist is unchanged. role_permissions references ref.permissions (0002).
-- No seed: per-tenant copies of ref.system_roles and their permissions are written by provisioning
-- step PV-04 (§6.5 row "System roles copy in app.roles"), not by a migration.
-- [OPEN-DECISION] ref.data_dictionary rows: §6.5 says they ship "in the same migration as the column",
-- but no migration 0001–0008 ships any and the record types are not named; not invented here (same
-- item as Docs/execution/S05_CRYPTO_ELIGIBILITY.md, TEST-054).

-- LLD-R0-DB-028 app.roles
CREATE TABLE app.roles (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  code      text NOT NULL CHECK (code ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  name      text NOT NULL,
  is_system boolean NOT NULL DEFAULT false,       -- copied from ref.system_roles; permissions immutable
  status    text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code)
);
ALTER TABLE app.roles ENABLE ROW LEVEL SECURITY; ALTER TABLE app.roles FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.roles USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.roles TO app_rw;  GRANT SELECT ON app.roles TO analytics_ro;

-- LLD-R0-DB-029 app.role_permissions
CREATE TABLE app.role_permissions (
  tenant_id uuid NOT NULL, role_id uuid NOT NULL,
  permission_key text NOT NULL REFERENCES ref.permissions(key),
  PRIMARY KEY (tenant_id, role_id, permission_key),
  FOREIGN KEY (tenant_id, role_id) REFERENCES app.roles (tenant_id, id)
);
ALTER TABLE app.role_permissions ENABLE ROW LEVEL SECURITY; ALTER TABLE app.role_permissions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.role_permissions USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, DELETE ON app.role_permissions TO app_rw;  GRANT SELECT ON app.role_permissions TO analytics_ro;

-- LLD-R0-DB-030 app.role_assignments — effective-dated
CREATE TABLE app.role_assignments (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  user_account_id uuid NOT NULL, role_id uuid NOT NULL,
  scope_type text NOT NULL CHECK (scope_type IN ('TENANT','LEGAL_ENTITY','ORG_UNIT','LOCATION','COST_CENTRE','SELF','REPORTS')),
  scope_id   uuid,
  effective_from date NOT NULL, effective_to date,
  granted_by text NOT NULL,                       -- user_account id, 'SYSTEM', or 'SCIM'
  source     text NOT NULL CHECK (source IN ('ADMIN','SCIM','PROVISIONING')),
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_account_id) REFERENCES app.user_accounts (tenant_id, id),
  FOREIGN KEY (tenant_id, role_id) REFERENCES app.roles (tenant_id, id),
  CHECK ((scope_type IN ('TENANT','SELF','REPORTS')) = (scope_id IS NULL)),
  CHECK (effective_to IS NULL OR effective_to > effective_from),
  CHECK (granted_by <> user_account_id::text),                                -- SoD: no self-grant
  EXCLUDE USING gist (tenant_id WITH =, user_account_id WITH =, role_id WITH =, scope_type WITH =,
                      (coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
                      daterange(effective_from, effective_to, '[)') WITH &&)
);
CREATE INDEX role_assignments_user_idx ON app.role_assignments (tenant_id, user_account_id, effective_from);
ALTER TABLE app.role_assignments ENABLE ROW LEVEL SECURITY; ALTER TABLE app.role_assignments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.role_assignments USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.role_assignments TO app_rw;  GRANT SELECT ON app.role_assignments TO analytics_ro;

-- LLD-R0-DB-011 app.scim_group_mappings — SCIM group → EMS role + scope
CREATE TABLE app.scim_group_mappings (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  scim_group_id text NOT NULL, display_name text NOT NULL,
  role_id uuid NOT NULL, scope_type text NOT NULL, scope_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, scim_group_id),
  FOREIGN KEY (tenant_id, role_id) REFERENCES app.roles (tenant_id, id)            -- app.roles created earlier in migration order
);
ALTER TABLE app.scim_group_mappings ENABLE ROW LEVEL SECURITY; ALTER TABLE app.scim_group_mappings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.scim_group_mappings USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.scim_group_mappings TO app_rw;
