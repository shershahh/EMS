-- Rollback of 0004_eventing.sql (R0 LLD §6.4: "drop"). RESTRICT: fails rather than cascading if a
-- later migration still depends on these tables.
DROP TABLE app.idempotency_keys RESTRICT;
DROP TABLE app.inbox_events RESTRICT;
DROP TABLE app.outbox_events RESTRICT;
