-- Rollback of 0007_config.sql (R0 LLD §6.4: "drop"). RESTRICT, so it fails rather than cascading
-- if a later migration still references these tables. Reverse creation order.
DROP TABLE app.quota_usage RESTRICT;
DROP TABLE app.custom_field_definitions RESTRICT;
DROP TABLE app.config_values RESTRICT;
DROP TABLE control.feature_flag_overrides RESTRICT;
DROP TABLE control.feature_flags RESTRICT;
DROP TABLE control.tenant_quotas RESTRICT;
DROP TABLE control.tenant_entitlements RESTRICT;
