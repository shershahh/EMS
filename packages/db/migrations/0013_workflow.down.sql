-- Rollback of 0013_workflow.sql (R0 LLD §6.4: "drop"). RESTRICT, so it fails rather than
-- cascading if a later migration still references these objects. Reverse creation order.
DROP TABLE app.delegations RESTRICT;
DROP TABLE app.workflow_instance_events RESTRICT;
DROP TABLE app.workflow_timers RESTRICT;
DROP TABLE app.workflow_tasks RESTRICT;
DROP TABLE app.workflow_instances RESTRICT;
DROP TABLE app.workflow_versions RESTRICT;
DROP FUNCTION app.workflow_version_freeze() RESTRICT;
DROP TABLE app.workflow_definitions RESTRICT;
