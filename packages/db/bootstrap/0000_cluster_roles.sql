-- EMS cluster bootstrap (R0 LLD §6.2.1 LLD-R0-DB-000: "Executed by Terraform bootstrap (cluster level)").
-- Runs ONCE per database cluster, as the cluster administrator, BEFORE the first migration. It is not a
-- migration: roles are cluster-wide objects and `migrator` (NOSUPERUSER) cannot create them.
-- Staging/production: executed by the infrastructure bootstrap (S02). Tests: executed by the harness.
-- Passwords are NOT set here: each LOGIN role's credential comes from the managed secret store
-- (R0 LLD §14.5; vendor OPEN-R0-03).

-- Roles and settings: verbatim from R0 LLD §6.2.1.
CREATE ROLE migrator    LOGIN NOSUPERUSER NOBYPASSRLS;                -- table owner; CI/CD only  [BP] §1.1
CREATE ROLE app_rw      LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;   -- api, worker  [BP]
CREATE ROLE platform_ro LOGIN NOSUPERUSER NOBYPASSRLS;                -- control schema read  [BP]
CREATE ROLE analytics_ro LOGIN NOSUPERUSER NOBYPASSRLS;               -- replica, RLS enforced  [BP]
CREATE ROLE control_rw  LOGIN NOSUPERUSER NOBYPASSRLS;                -- control schema DML  [LLD-DECISION] LLD-R0-ADR-002

ALTER ROLE app_rw      SET statement_timeout = '15s';  ALTER ROLE app_rw      SET lock_timeout = '3s';   -- [BP] §1.1
ALTER ROLE control_rw  SET statement_timeout = '15s';  ALTER ROLE control_rw  SET lock_timeout = '3s';
ALTER ROLE platform_ro SET statement_timeout = '15s';  ALTER ROLE platform_ro SET default_transaction_read_only = on;
ALTER ROLE analytics_ro SET statement_timeout = '15s'; ALTER ROLE analytics_ro SET default_transaction_read_only = on;
ALTER ROLE app_rw      SET idle_in_transaction_session_timeout = '10s';                                 -- [LLD-DECISION] backstop for ADR-001
ALTER ROLE control_rw  SET idle_in_transaction_session_timeout = '10s';

-- [DERIVED] (S01-C1): §6.2.1 has `migrator` create the extension and the three schemas, which needs
-- CREATE on the database. Granted on whichever database this runs in.
DO $$ BEGIN
  EXECUTE format('GRANT CREATE ON DATABASE %I TO migrator', current_database());
END $$;
