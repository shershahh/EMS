-- Rollback of 0010_org.sql (R0 LLD §6.4: "drop"). RESTRICT, so it fails rather than cascading
-- if a later migration still references these tables. Reverse creation order.
DROP TABLE app.cost_centres RESTRICT;
DROP TABLE app.locations RESTRICT;
DROP TABLE app.org_unit_parents RESTRICT;
DROP TABLE app.org_units RESTRICT;
DROP TABLE app.legal_entities RESTRICT;
