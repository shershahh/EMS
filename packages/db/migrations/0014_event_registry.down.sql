-- Rollback of 0014_event_registry.sql: removes exactly the R0 v1 rows it seeded.
DELETE FROM ref.event_registry WHERE since_release = 'R0' AND event_version = 1;
