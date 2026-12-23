-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0006_crypto.down.sql
-- 0006 — tenant keys, provisioning jobs (R0 LLD §6.4 row 0006, slice S05).
-- DDL: R0 LLD §6.2.2 (LLD-R0-DB-018 control.tenant_keys, LLD-R0-DB-019 control.provisioning_jobs),
-- verbatim, in §6.2.2 text order. `control` has no RLS by design (LLD-R0-ADR-002): access is by role
-- (control_rw / platform_ro); both tables are added to the reviewed Gate 1 allowlist.
-- No seed: §6.5 has no seed row for either table (tenant key rows are written by provisioning steps
-- PV-01/PV-02; provisioning_jobs rows by the S02 provisioning saga).
-- [OPEN-DECISION] ref.data_dictionary rows: §6.5 says they ship "in the same migration as the column",
-- but no migration 0001–0005 ships any, and the retention_record_type for these two tables is not named
-- in §6.5 / §6.2.5. Not invented here; recorded in Docs/execution/S05_CRYPTO_ELIGIBILITY.md (TEST-054).

-- LLD-R0-DB-018 control.tenant_keys — key inventory and wrapped HMAC/audit keys [BP] §1.9. Class C (metadata; wrapped material unusable without KMS).
CREATE TABLE control.tenant_keys (
  tenant_id      uuid NOT NULL REFERENCES control.tenants(id),
  purpose        text NOT NULL CHECK (purpose IN ('KEK_A','KEK_B','HMAC_A','HMAC_B','AUDIT_B')),
  key_version    smallint NOT NULL CHECK (key_version >= 1),
  kms_key_arn    text,                       -- KEK rows: the KMS key ARN; HMAC/AUDIT rows: wrapping KEK ARN
  wrapped_material bytea,                    -- HMAC/AUDIT rows only: ESDK message of the 32-byte key under the class KEK
  status         text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DECRYPT_ONLY','SCHEDULED_DELETION','DESTROYED')),
  deletion_scheduled_for timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, purpose, key_version),
  CONSTRAINT kek_has_arn CHECK (purpose NOT IN ('KEK_A','KEK_B') OR (kms_key_arn IS NOT NULL AND wrapped_material IS NULL)),
  CONSTRAINT secret_wrapped CHECK (purpose IN ('KEK_A','KEK_B') OR wrapped_material IS NOT NULL)
);
CREATE UNIQUE INDEX tenant_keys_one_active ON control.tenant_keys (tenant_id, purpose) WHERE status = 'ACTIVE';
GRANT SELECT ON control.tenant_keys TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.tenant_keys TO control_rw;

-- LLD-R0-DB-019 control.provisioning_jobs — saga state (§5.2.2). Class C.
CREATE TABLE control.provisioning_jobs (
  tenant_id   uuid PRIMARY KEY REFERENCES control.tenants(id),
  step        text NOT NULL CHECK (step IN ('PENDING','KEYS_CREATED','HMAC_CREATED','STORAGE_CONFIGURED','TENANT_SEEDED','IDP_ORG_CREATED','ADMIN_INVITED','COMPLETE','FAILED_NEEDS_OPERATOR')),
  attempts    int NOT NULL DEFAULT 0,
  last_error  text,
  admin_email_enc bytea,                     -- Class C platform key; cleared at COMPLETE
  updated_at  timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON control.provisioning_jobs TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.provisioning_jobs TO control_rw;
