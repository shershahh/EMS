-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0001_foundation.down.sql
-- 0001 — roles' schemas, extension, `app.current_tenant()`, `app.reject_mutation()` (R0 LLD §6.4, slice S01).
-- Source: R0 LLD §6.2.1 (LLD-R0-DB-000) and §6.2.4 (`app.reject_mutation`), verbatim. Runs as `migrator`
-- over the direct (non-PgBouncer) connection. Roles come from bootstrap/0000_cluster_roles.sql.

CREATE EXTENSION IF NOT EXISTS btree_gist;     -- exclusion constraints with tenant_id
CREATE SCHEMA control AUTHORIZATION migrator;
CREATE SCHEMA app     AUTHORIZATION migrator;
CREATE SCHEMA ref     AUTHORIZATION migrator;

REVOKE ALL ON SCHEMA control, app, ref FROM PUBLIC;
GRANT USAGE ON SCHEMA app     TO app_rw, analytics_ro;
GRANT USAGE ON SCHEMA control TO control_rw, platform_ro;
GRANT USAGE ON SCHEMA ref     TO app_rw, analytics_ro, control_rw, platform_ro;
ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA ref GRANT SELECT ON TABLES TO app_rw, analytics_ro, control_rw, platform_ro;
-- app and control table grants are explicit per table (later migrations); no default DML grants.

-- RLS helper used ONLY inside policies (STABLE, no side effects).
CREATE FUNCTION app.current_tenant() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.current_tenant', true), '')::uuid $$;   -- [BP] §1.1 template; unset ⇒ NULL ⇒ no rows

-- Ledger immutability trigger function (attached by the migrations that create ledger tables, §6.2.4).
CREATE FUNCTION app.reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'EMS_LEDGER_IMMUTABLE', DETAIL = TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME;
END $$;                                                       -- log-based alert on 'EMS_LEDGER_IMMUTABLE' [BP] §1.4 "raises an alert"
