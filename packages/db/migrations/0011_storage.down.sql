-- Rollback of 0011_storage.sql (R0 LLD §6.4: "drop"). RESTRICT, so it fails rather than cascading
-- if a later migration still references these tables. Reverse creation order.
DROP TABLE app.storage_objects RESTRICT;
DROP TABLE control.tenant_storage_configs RESTRICT;
DROP TABLE control.storage_providers RESTRICT;
