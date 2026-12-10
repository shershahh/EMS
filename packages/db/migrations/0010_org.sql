-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0010_org.down.sql
-- 0010 — legal entities, org units, parents, locations, cost centres (R0 LLD §6.4 row 0010, slice S09).
-- DDL: R0 LLD §6.2 verbatim, in LLD text order (which is also dependency order) — LLD-R0-DB-031
-- legal_entities, -032 org_units, -033 org_unit_parents, -034 locations, -035 cost_centres. All app
-- tables with the §6.3 tenant_isolation template as printed; org_units.head_person_id references
-- app.persons (0008). No control table, so the Gate 1 allowlist is unchanged.
-- No seed: §6.5 has no row for these tables (tenant org data is written by the org service / import).
-- [OPEN-DECISION] ref.data_dictionary rows: §6.5 says they ship "in the same migration as the column",
-- but no migration 0001–0009 ships any and the record types are not named; not invented here (same
-- item as Docs/execution/S05_CRYPTO_ELIGIBILITY.md, TEST-054).

-- LLD-R0-DB-031 app.legal_entities. Class C (business identifiers).
CREATE TABLE app.legal_entities (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  code text NOT NULL, legal_name text NOT NULL,
  pan text CHECK (pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'), gstin text CHECK (gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  fiscal_year_start_month smallint NOT NULL DEFAULT 4 CHECK (fiscal_year_start_month BETWEEN 1 AND 12),   -- [BP] §6.7 April default
  registered_state_code text,
  effective_from date NOT NULL, effective_to date,
  custom_fields jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(custom_fields::text) <= 8192), schema_version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
ALTER TABLE app.legal_entities ENABLE ROW LEVEL SECURITY; ALTER TABLE app.legal_entities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.legal_entities USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.legal_entities TO app_rw;  GRANT SELECT ON app.legal_entities TO analytics_ro;

-- LLD-R0-DB-032 app.org_units — departments and teams
CREATE TABLE app.org_units (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  legal_entity_id uuid NOT NULL,
  kind  text NOT NULL CHECK (kind IN ('DEPARTMENT','TEAM')),
  code  text NOT NULL, name text NOT NULL,
  head_person_id uuid,
  effective_from date NOT NULL, effective_to date,
  custom_fields jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(custom_fields::text) <= 8192), schema_version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, legal_entity_id) REFERENCES app.legal_entities (tenant_id, id),
  FOREIGN KEY (tenant_id, head_person_id) REFERENCES app.persons (tenant_id, id),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
CREATE INDEX org_units_entity_idx ON app.org_units (tenant_id, legal_entity_id, kind);
ALTER TABLE app.org_units ENABLE ROW LEVEL SECURITY; ALTER TABLE app.org_units FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.org_units USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.org_units TO app_rw;  GRANT SELECT ON app.org_units TO analytics_ro;

-- LLD-R0-DB-033 app.org_unit_parents — effective-dated hierarchy edges
CREATE TABLE app.org_unit_parents (
  tenant_id uuid NOT NULL, child_id uuid NOT NULL, parent_id uuid NOT NULL,
  effective_from date NOT NULL, effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, child_id, effective_from),
  FOREIGN KEY (tenant_id, child_id)  REFERENCES app.org_units (tenant_id, id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES app.org_units (tenant_id, id),
  CHECK (child_id <> parent_id),
  CHECK (effective_to IS NULL OR effective_to > effective_from),
  EXCLUDE USING gist (tenant_id WITH =, child_id WITH =, daterange(effective_from, effective_to, '[)') WITH &&)
);
CREATE INDEX org_unit_parents_parent_idx ON app.org_unit_parents (tenant_id, parent_id, effective_from);   -- subtree walk
ALTER TABLE app.org_unit_parents ENABLE ROW LEVEL SECURITY; ALTER TABLE app.org_unit_parents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.org_unit_parents USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.org_unit_parents TO app_rw;  GRANT SELECT ON app.org_unit_parents TO analytics_ro;

-- LLD-R0-DB-034 app.locations
CREATE TABLE app.locations (
  tenant_id uuid NOT NULL, id uuid NOT NULL, legal_entity_id uuid NOT NULL,
  code text NOT NULL, name text NOT NULL,
  time_zone text NOT NULL DEFAULT 'Asia/Kolkata',                -- [BP] §6.7, §11.11
  state_code text, country_code text NOT NULL DEFAULT 'IN' CHECK (country_code ~ '^[A-Z]{2}$'),
  address_enc bytea,                                             -- business address; KEK-A to be conservative (may be a home office)
  effective_from date NOT NULL, effective_to date,
  custom_fields jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(custom_fields::text) <= 8192), schema_version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, legal_entity_id) REFERENCES app.legal_entities (tenant_id, id),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
ALTER TABLE app.locations ENABLE ROW LEVEL SECURITY; ALTER TABLE app.locations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.locations USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.locations TO app_rw;  GRANT SELECT ON app.locations TO analytics_ro;

-- LLD-R0-DB-035 app.cost_centres
CREATE TABLE app.cost_centres (
  tenant_id uuid NOT NULL, id uuid NOT NULL, legal_entity_id uuid NOT NULL,
  code text NOT NULL, name text NOT NULL,
  effective_from date NOT NULL, effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, legal_entity_id) REFERENCES app.legal_entities (tenant_id, id),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
ALTER TABLE app.cost_centres ENABLE ROW LEVEL SECURITY; ALTER TABLE app.cost_centres FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.cost_centres USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.cost_centres TO app_rw;  GRANT SELECT ON app.cost_centres TO analytics_ro;
