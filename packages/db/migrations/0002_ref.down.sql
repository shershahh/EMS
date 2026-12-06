-- Rollback of 0002_ref.sql (R0 LLD §6.4: "drop tables"). RESTRICT throughout, children first:
-- it fails, rather than cascading, if a later migration still references a ref table.
DROP TABLE ref.event_registry RESTRICT;
DROP TABLE ref.notification_templates RESTRICT;
DROP TABLE ref.upload_purposes RESTRICT;
DROP TABLE ref.retention_policies RESTRICT;
DROP TABLE ref.data_dictionary RESTRICT;
DROP TABLE ref.quotas RESTRICT;
DROP TABLE ref.modules RESTRICT;
DROP TABLE ref.sod_rules RESTRICT;
DROP TABLE ref.system_role_permissions RESTRICT;
DROP TABLE ref.system_roles RESTRICT;
DROP TABLE ref.permissions RESTRICT;
