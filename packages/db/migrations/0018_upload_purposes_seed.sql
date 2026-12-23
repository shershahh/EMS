-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0018_upload_purposes_seed.down.sql
-- 0018 — ref.upload_purposes seed U1 (R0 LLD §17 S10 "upload purposes"; decision D-03/D-11,
-- Docs/decisions/R0-DELEGATED-DECISIONS.md). Only the purpose the LLD names (API-047 example,
-- LLD line ~2279): org.entity_document. platform.selftest is NOT seeded here (LLD §6.9 "non-prod only"):
-- it is inserted by the non-production test/dev fixtures.
-- [DERIVED, D-11] values the LLD does not give: data_class B (legal-entity business documents such as a GST
-- certificate are confidential business records, not personal Class A data), max 10 MiB, PDF/PNG/JPEG,
-- required permission org.entity.write (the permission that edits legal entities), retention record type
-- statutory_returns (B, AFTER_FY_END 8 years: the closest seeded statutory-record policy). OPEN: counsel
-- (OPEN-R0-06) may change the retention mapping.
INSERT INTO ref.upload_purposes (code, owner_module, data_class, max_bytes, allowed_types, required_permission, retention_record_type)
VALUES ('org.entity_document', 'org', 'B', 10485760,
        ARRAY['application/pdf','image/png','image/jpeg'], 'org.entity.write', 'statutory_returns')
ON CONFLICT (code) DO NOTHING;
