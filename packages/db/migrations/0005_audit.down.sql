-- Rollback of 0005_audit.sql (R0 LLD §6.4: "drop"). RESTRICT: fails rather than cascading if a later
-- migration still depends on these tables. Dropping the partitioned parent drops its partitions
-- (default + monthly children) and the triggers; app.reject_mutation() belongs to 0001 and stays.
DROP TABLE app.audit_exports RESTRICT;
DROP TABLE app.audit_chain_heads RESTRICT;
DROP TABLE app.audit_events RESTRICT;
DROP TABLE app.audit_pending RESTRICT;
