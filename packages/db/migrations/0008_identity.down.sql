-- Rollback of 0008_identity.sql (R0 LLD §6.4: "drop"). RESTRICT, so it fails rather than cascading
-- if a later migration still references these tables. Reverse creation order.
DROP TABLE app.user_accounts RESTRICT;
DROP TABLE app.person_pii RESTRICT;
DROP TABLE app.persons RESTRICT;
DROP TABLE control.credential_mappings RESTRICT;
DROP TABLE control.webhook_mappings RESTRICT;
