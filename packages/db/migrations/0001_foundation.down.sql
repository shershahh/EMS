-- Rollback of 0001_foundation.sql (R0 LLD §6.4: "drop objects (empty DB)"). RESTRICT throughout:
-- it fails, rather than cascading, if any later object still exists.
DROP FUNCTION app.reject_mutation() RESTRICT;
DROP FUNCTION app.current_tenant() RESTRICT;
ALTER DEFAULT PRIVILEGES FOR ROLE migrator IN SCHEMA ref REVOKE SELECT ON TABLES FROM app_rw, analytics_ro, control_rw, platform_ro;
DROP SCHEMA ref RESTRICT;
DROP SCHEMA app RESTRICT;
DROP SCHEMA control RESTRICT;
DROP EXTENSION btree_gist RESTRICT;
