-- Rollback of 0003_control.sql (R0 LLD §6.4: "drop tables"). RESTRICT throughout, children first:
-- it fails, rather than cascading, if a later migration still references a control table.
DROP TABLE control.outbox_events RESTRICT;
DROP TABLE control.platform_operators RESTRICT;
DROP TABLE control.platform_audit_head RESTRICT;
DROP TABLE control.platform_audit_events RESTRICT;
DROP TABLE control.capability_matrix RESTRICT;
DROP TABLE control.approval_requests RESTRICT;
DROP TABLE control.tenant_status_history RESTRICT;
DROP TABLE control.tenant_routing RESTRICT;
DROP TABLE control.tenants RESTRICT;
