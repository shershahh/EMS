-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0011_storage.down.sql
-- 0011 — storage providers, tenant storage configs, storage objects (R0 LLD §6.4 row 0011, slice S10).
-- DDL: R0 LLD §6.2 verbatim, in LLD text order (which is also dependency order) — LLD-R0-DB-016
-- control.storage_providers, -017 control.tenant_storage_configs (FK → control.tenants, 0003), -042
-- app.storage_objects (FK → app.user_accounts, 0008; §6.3 tenant_isolation template as printed).
-- Two new control tables → Gate 1 allowlist +2 (LLD-R0-ADR-002 reviewed file).
-- No seed:
--   * control.storage_providers: §6.5 "seeded by deployment job, not migration" (Terraform outputs,
--     per-env endpoints/buckets/credential refs, never hard-coded).
--   * control.tenant_storage_configs: written by provisioning step PV-03 (§5.2.2), not by migration.
--   * ref.upload_purposes (table created in 0002): §6.5 "0002 (+ module migrations)", §17 S10 seed
--     column "upload purposes", but no purpose list is specified anywhere in R0 (only the API example
--     `org.entity_document` and the non-prod-only `platform.selftest` row, whose non-prod-only
--     delivery mechanism is unspecified). [OPEN-DECISION U1] — not invented here.
-- [OPEN-DECISION] ref.data_dictionary rows: same item as 0010 header / TEST-054; not invented.

-- LLD-R0-DB-016 control.storage_providers — provider registry + capability probe [BP] §3.4.1, §3.4.7. Class C.
CREATE TABLE control.storage_providers (
  id              text PRIMARY KEY CHECK (id ~ '^(cf-r2|s3-aps1|minio)-[a-z0-9-]+$'),
  kind            text NOT NULL CHECK (kind IN ('CF_R2','S3','MINIO')),
  endpoint        text NOT NULL,
  region          text NOT NULL,
  force_path_style boolean NOT NULL,
  bucket_map      jsonb NOT NULL,          -- {"A":"ems-prod-a","B":"ems-prod-b","PUBLIC":"ems-prod-public","QUARANTINE":"ems-prod-quarantine","WORM":"ems-prod-worm"?}
  credentials_ref text NOT NULL,           -- secret-store path; never the secret
  india_region    boolean NOT NULL,
  capabilities    jsonb NOT NULL DEFAULT '{}',   -- last probe result {objectLock,versioning,lifecycle,multipart,presign,eventNotifications}
  probe_status    text NOT NULL DEFAULT 'UNPROBED' CHECK (probe_status IN ('UNPROBED','PASS','FAIL')),
  probed_at       timestamptz,
  worm_capable    boolean NOT NULL DEFAULT false,  -- true only after a PASS probe including Object Lock deny-delete test
  status          text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DISABLED'))
);
GRANT SELECT ON control.storage_providers TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.storage_providers TO control_rw;

-- LLD-R0-DB-017 control.tenant_storage_configs [BP] §3.4.8 signature; single provider in R0 (CONF-R0-08, LLD-R0-ADR-008). Class C.
CREATE TABLE control.tenant_storage_configs (
  tenant_id         uuid PRIMARY KEY REFERENCES control.tenants(id),
  residency_mode    text NOT NULL DEFAULT 'STANDARD' CHECK (residency_mode IN ('STANDARD','INDIA_STRICT')),
  primary_provider  text NOT NULL REFERENCES control.storage_providers(id),
  fallback_provider text REFERENCES control.storage_providers(id),
  worm_provider     text NOT NULL REFERENCES control.storage_providers(id),   -- India WORM target [BP] §3.4.1
  endpoint          text,                     -- override; NULL = provider endpoint
  bucket_map        jsonb,                    -- override; NULL = provider bucket_map
  credentials_ref   text,                     -- override; NULL = provider credentials
  migration_state   text NOT NULL DEFAULT 'NONE' CHECK (migration_state IN ('NONE','PLANNED','COPYING','VERIFYING','CUTOVER','DRAINING','COMPLETE','ROLLED_BACK')),
  active_since      timestamptz NOT NULL DEFAULT now(),
  legal_hold_default boolean NOT NULL DEFAULT false,
  version           int NOT NULL DEFAULT 1,
  CONSTRAINT r0_single_provider CHECK (fallback_provider IS NULL AND migration_state = 'NONE')   -- dropped by R2b expand migration (PA-22)
);
GRANT SELECT ON control.tenant_storage_configs TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.tenant_storage_configs TO control_rw;

-- LLD-R0-DB-042 app.storage_objects [BP] §3.4.3 signature + lifecycle columns
CREATE TABLE app.storage_objects (
  tenant_id    uuid NOT NULL, id uuid NOT NULL,
  class        text NOT NULL CHECK (class IN ('A','B','PUBLIC')),
  purpose      text NOT NULL,                 -- ref.upload_purposes.code
  provider_id  text NOT NULL,                 -- control.storage_providers.id (logical; cross-plane)
  key          text,                          -- final key; NULL until PROMOTED. Never exposed to clients [BP]
  quarantine_key text,
  sha256       bytea NOT NULL CHECK (octet_length(sha256) = 32),            -- of plaintext, client-declared then server-verified
  size         bigint NOT NULL CHECK (size > 0),
  content_type text NOT NULL,
  status       text NOT NULL DEFAULT 'PENDING_UPLOAD' CHECK (status IN ('PENDING_UPLOAD','QUARANTINED','PROMOTED','REJECTED','EXPIRED','DELETED')),
  scan_status  text NOT NULL DEFAULT 'PENDING' CHECK (scan_status IN ('PENDING','VERIFIED','INFECTED','REJECTED','ERROR')),
  reject_reason text,
  encryption   jsonb,                         -- {format,kek_ref,dek_wrapped,iv} for A/B; NULL for PUBLIC  [BP] §3.4.3
  legal_hold   boolean NOT NULL DEFAULT false,
  owner_ref_type text, owner_ref_id uuid,     -- owning module record (logical)
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  uploaded_at  timestamptz, promoted_at timestamptz, deleted_at timestamptz,
  version      int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.user_accounts (tenant_id, id),
  CHECK ((class = 'PUBLIC') = (encryption IS NULL)),
  CHECK (status <> 'PROMOTED' OR (key IS NOT NULL AND scan_status = 'VERIFIED')),
  CHECK (NOT (status = 'DELETED' AND legal_hold))
);
CREATE INDEX storage_objects_owner_idx  ON app.storage_objects (tenant_id, owner_ref_type, owner_ref_id);
CREATE INDEX storage_objects_expiry_idx ON app.storage_objects (tenant_id, created_at) WHERE status = 'PENDING_UPLOAD';
ALTER TABLE app.storage_objects ENABLE ROW LEVEL SECURITY; ALTER TABLE app.storage_objects FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.storage_objects USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.storage_objects TO app_rw;   -- no DELETE: rows are retained with status DELETED
