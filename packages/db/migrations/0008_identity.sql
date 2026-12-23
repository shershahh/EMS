-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0008_identity.down.sql
-- 0008 — persons, person_pii, user_accounts, credential & webhook mappings (R0 LLD §6.4 row 0008,
-- slice S07).
-- DDL: R0 LLD §6.2 verbatim, in LLD text order — control: LLD-R0-DB-008 webhook_mappings, -009
-- credential_mappings; app: LLD-R0-DB-021 persons, -022 person_pii, -010 user_accounts.
-- LLD-R0-DB-011 app.scim_group_mappings is NOT here: §6.4 row 0009 (S08) owns it.
-- `control` has no RLS by design (LLD-R0-ADR-002): access is by role and both control tables are
-- added to the reviewed Gate 1 allowlist. The three app tables carry the §6.3 tenant_isolation
-- template exactly as printed in the LLD.
-- No seed: §6.5 has no row for these tables (rows are written by provisioning PV-05/PV-06, SCIM and
-- invitations). The DDL is IdP-vendor-neutral; the vendor adapter stays OPEN-R0-02.
-- [OPEN-DECISION] ref.data_dictionary rows: §6.5 says they ship "in the same migration as the column",
-- but no migration 0001–0007 ships any and the record types are not named; not invented here (same
-- item as Docs/execution/S05_CRYPTO_ELIGIBILITY.md, TEST-054).

-- LLD-R0-DB-008 control.webhook_mappings — verified webhook mapping [BP] §1.1 (provider account → tenant). Class C.
CREATE TABLE control.webhook_mappings (
  provider     text NOT NULL CHECK (provider IN ('idp','razorpay','stripe','whatsapp','slack')),   -- R0 uses 'idp'
  external_id  text NOT NULL,                                 -- IdP org id, gateway account id, phone number id, workspace id
  tenant_id    uuid NOT NULL REFERENCES control.tenants(id),
  status       text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, external_id)
);
CREATE INDEX webhook_mappings_tenant_idx ON control.webhook_mappings (tenant_id);
GRANT SELECT ON control.webhook_mappings TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.webhook_mappings TO control_rw;

-- LLD-R0-DB-009 control.credential_mappings — verified credential → tenant (SCIM in R0; API keys R1; devices R3) LLD-R0-ADR-005. Class C.
CREATE TABLE control.credential_mappings (
  id             uuid PRIMARY KEY,
  credential_kind text NOT NULL CHECK (credential_kind IN ('SCIM_TOKEN','API_KEY','DEVICE','DEEP_LINK_KEY')),
  secret_sha256  bytea NOT NULL UNIQUE CHECK (octet_length(secret_sha256) = 32),   -- high-entropy secret ⇒ unkeyed hash is safe
  prefix         text NOT NULL CHECK (length(prefix) = 8),     -- shown in UI for identification
  tenant_id      uuid NOT NULL REFERENCES control.tenants(id),
  subject_ref    text,                                         -- e.g. SCIM client name
  status         text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED')),
  expires_at     timestamptz,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  revoked_at     timestamptz,
  last_used_at   timestamptz
);
CREATE INDEX credential_mappings_tenant_idx ON control.credential_mappings (tenant_id, credential_kind);
GRANT SELECT ON control.credential_mappings TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.credential_mappings TO control_rw;

-- LLD-R0-DB-021 app.persons — identity anchor (LLD-R0-ADR-006). Class A (stub survives as Class B identity stub after minimisation, R2b).
CREATE TABLE app.persons (
  tenant_id   uuid NOT NULL,
  id          uuid NOT NULL,
  status      text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','MINIMISED')),
  display_name_enc bytea NOT NULL,           -- ESDK, KEK-A, context purpose 'persons.display_name'
  locale      text NOT NULL DEFAULT 'en' CHECK (locale IN ('en','hi')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  version     int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id)
);
ALTER TABLE app.persons ENABLE ROW LEVEL SECURITY; ALTER TABLE app.persons FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.persons USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.persons TO app_rw;  GRANT SELECT ON app.persons TO analytics_ro;

-- LLD-R0-DB-022 app.person_pii — encrypted identifiers, one row per field [BP] §1.4 p17, §1.9. Class A or B per field_key.
CREATE TABLE app.person_pii (
  tenant_id   uuid NOT NULL,
  person_id   uuid NOT NULL,
  field_key   text NOT NULL CHECK (field_key ~ '^[a-z_]{2,40}$'),     -- R0: email, phone. R1 adds pan, aadhaar, uan, bank_account, passport
  data_class  text NOT NULL CHECK (data_class IN ('A','B')),
  value_enc   bytea NOT NULL,                -- ESDK message, class KEK
  value_bidx  bytea CHECK (octet_length(value_bidx) = 32),            -- HMAC blind index, exact-match lookup
  bidx_key_version smallint,
  value_last4 text CHECK (value_last4 ~ '^[0-9A-Za-z]{4}$'),          -- display hint where policy allows (Aadhaar last-4 [BP] §1.9)
  updated_at  timestamptz NOT NULL DEFAULT now(),
  version     int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, person_id, field_key),
  FOREIGN KEY (tenant_id, person_id) REFERENCES app.persons (tenant_id, id),
  CHECK ((value_bidx IS NULL) = (bidx_key_version IS NULL))
);
CREATE INDEX person_pii_bidx_idx ON app.person_pii (tenant_id, field_key, value_bidx) WHERE value_bidx IS NOT NULL;
ALTER TABLE app.person_pii ENABLE ROW LEVEL SECURITY; ALTER TABLE app.person_pii FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.person_pii USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.person_pii TO app_rw;   -- no analytics_ro grant: ciphertext has no reporting use

-- LLD-R0-DB-010 app.user_accounts — login principal. Class A (email blind index), Class C status.
CREATE TABLE app.user_accounts (
  tenant_id     uuid NOT NULL,
  id            uuid NOT NULL,
  person_id     uuid,
  idp_subject   text,                         -- NULL while INVITED
  login_email_bidx bytea NOT NULL CHECK (octet_length(login_email_bidx) = 32),
  bidx_key_version smallint NOT NULL,
  status        text NOT NULL DEFAULT 'INVITED' CHECK (status IN ('INVITED','ACTIVE','SUSPENDED','DEACTIVATED')),
  source        text NOT NULL CHECK (source IN ('INVITE','SCIM','PROVISIONING')),
  scim_external_id text,
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  version       int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES app.persons (tenant_id, id),
  CHECK (status = 'INVITED' OR (idp_subject IS NOT NULL AND person_id IS NOT NULL))
);
CREATE UNIQUE INDEX user_accounts_subject_uq ON app.user_accounts (tenant_id, idp_subject) WHERE idp_subject IS NOT NULL;
CREATE UNIQUE INDEX user_accounts_email_uq   ON app.user_accounts (tenant_id, login_email_bidx) WHERE status <> 'DEACTIVATED';
CREATE UNIQUE INDEX user_accounts_scim_uq    ON app.user_accounts (tenant_id, scim_external_id) WHERE scim_external_id IS NOT NULL;
CREATE UNIQUE INDEX user_accounts_person_uq  ON app.user_accounts (tenant_id, person_id) WHERE person_id IS NOT NULL AND status <> 'DEACTIVATED';
CREATE INDEX user_accounts_list_idx ON app.user_accounts (tenant_id, status, id);       -- keyset list by status
ALTER TABLE app.user_accounts ENABLE ROW LEVEL SECURITY; ALTER TABLE app.user_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.user_accounts USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.user_accounts TO app_rw;  GRANT SELECT ON app.user_accounts TO analytics_ro;
