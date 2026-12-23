-- Rollback of 0009_authz.sql (R0 LLD §6.4: "drop"). RESTRICT, so it fails rather than cascading
-- if a later migration still references these tables. Reverse creation order.
DROP TABLE app.scim_group_mappings RESTRICT;
DROP TABLE app.role_assignments RESTRICT;
DROP TABLE app.role_permissions RESTRICT;
DROP TABLE app.roles RESTRICT;
