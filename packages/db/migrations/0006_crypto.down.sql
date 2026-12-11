-- Rollback of 0006_crypto.sql (R0 LLD §6.4: "drop"). RESTRICT, so it fails rather than cascading
-- if a later migration still references these tables.
DROP TABLE control.provisioning_jobs RESTRICT;
DROP TABLE control.tenant_keys RESTRICT;
