-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0003_control.down.sql
-- 0003 — control plane core (R0 LLD §6.4 row 0003, slice S02): tenants, routing, status history,
-- capability matrix + seed, operators, approvals, platform audit + head, control outbox.
-- DDL: R0 LLD §6.2.2 (LLD-R0-DB-001..007, -020, -024), verbatim, in §6.2.2 text order. `control` has no RLS by design (LLD-R0-ADR-002): access is
-- by role (control_rw / platform_ro, R0 LLD §5.1); every table is in the reviewed Gate 1 allowlist.
-- Other `control` tables of §6.2.2 (DB-008, -009, -012..-019) ship in their own slices' migrations.
--
-- Seed: control.capability_matrix, matrix_version = 1 (R0 LLD §6.5 table, [BP] §2.2): TRIAL uses the
-- ACTIVE column; PROVISIONED, ARCHIVED, PURGED have no rows and therefore deny (CONF-R0-17).
-- Not seeded [OPEN-DECISION]: control.platform_audit_head genesis row — §6.4/§6.5 specify none; the
-- platform audit chainer (S02) owns its genesis.

-- LLD-R0-DB-001 control.tenants — tenant registry; status = kill-switch source of truth [BP] §2.3. Class C.
CREATE TABLE control.tenants (
  id                  uuid PRIMARY KEY,
  slug                text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,62}$'),
  legal_name          text NOT NULL,
  verified_entity_type text CHECK (verified_entity_type IN ('PAN','GSTIN','DOMAIN')),
  verified_entity_ref text,                                  -- business identifier, not personal data
  status              text NOT NULL DEFAULT 'PROVISIONED' CHECK (status IN
                      ('PROVISIONED','TRIAL','ACTIVE','PAST_DUE','RESTRICTED','SECURITY_LOCK','OFFBOARDING','ARCHIVED','PURGED')),
  status_before_lock  text CHECK (status_before_lock IN ('PROVISIONED','TRIAL','ACTIVE','PAST_DUE','RESTRICTED','OFFBOARDING','ARCHIVED')),
  status_version      bigint NOT NULL DEFAULT 1,
  status_changed_at   timestamptz NOT NULL DEFAULT now(),
  plan_tier           text NOT NULL DEFAULT 'FREE' CHECK (plan_tier IN ('FREE','STANDARD','ENTERPRISE')),  -- rate-limit tier [BP] §11.2
  default_locale      text NOT NULL DEFAULT 'en' CHECK (default_locale IN ('en','hi')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lock_has_prior CHECK ((status = 'SECURITY_LOCK') = (status_before_lock IS NOT NULL)),
  CONSTRAINT verified_pair CHECK ((verified_entity_type IS NULL) = (verified_entity_ref IS NULL))
);
CREATE UNIQUE INDEX tenants_verified_entity_uq ON control.tenants (verified_entity_type, verified_entity_ref)
  WHERE verified_entity_ref IS NOT NULL AND status <> 'PURGED';          -- one tenant per verified entity [BP] §2.5 (R1 enforces free-tier rule)
CREATE INDEX tenants_status_idx ON control.tenants (status);             -- scheduler fan-out by status
GRANT SELECT ON control.tenants TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.tenants TO control_rw;

-- LLD-R0-DB-002 control.tenant_routing [BP] §1.1 p15 (Day 1). Class C.
CREATE TABLE control.tenant_routing (
  tenant_id         uuid PRIMARY KEY REFERENCES control.tenants(id),
  db_cluster        text NOT NULL DEFAULT 'pooled-aps1-01',
  schema            text NOT NULL DEFAULT 'app' CHECK (schema ~ '^[a-z_][a-z0-9_]{0,62}$'),
  cell              text NOT NULL DEFAULT 'cell-aps1-01',
  storage_config_id uuid NOT NULL,                            -- = tenant_storage_configs.tenant_id (1:1 in R0)
  version           int  NOT NULL DEFAULT 1,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON control.tenant_routing TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.tenant_routing TO control_rw;

-- LLD-R0-DB-003 control.tenant_status_history — append-only (Law 4 style). Class C.
CREATE TABLE control.tenant_status_history (
  id             uuid PRIMARY KEY,
  tenant_id      uuid NOT NULL REFERENCES control.tenants(id),
  from_status    text NOT NULL,
  to_status      text NOT NULL,
  status_version bigint NOT NULL,
  transition_id  text NOT NULL CHECK (transition_id ~ '^TL-[0-9]{2}$'),
  reason         text NOT NULL CHECK (length(reason) BETWEEN 3 AND 2000),
  actor_type     text NOT NULL CHECK (actor_type IN ('PLATFORM_OPERATOR','BILLING','SCHEDULER','TENANT_ADMIN')),
  actor_id       text NOT NULL,
  approval_id    uuid,
  emergency      boolean NOT NULL DEFAULT false,
  at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, status_version)
);
GRANT SELECT ON control.tenant_status_history TO platform_ro;  GRANT SELECT, INSERT ON control.tenant_status_history TO control_rw;

-- LLD-R0-DB-004 control.approval_requests — two-person approvals [BP] §2.1. Class C.
CREATE TABLE control.approval_requests (
  id             uuid PRIMARY KEY,
  action_type    text NOT NULL CHECK (action_type IN ('TENANT_SECURITY_LOCK','TENANT_SECURITY_UNLOCK','EMERGENCY_LOCK_REVIEW','GRACE_EXTENSION')),
  target_tenant_id uuid NOT NULL REFERENCES control.tenants(id),
  payload        jsonb NOT NULL DEFAULT '{}',
  reason         text NOT NULL,
  status         text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','EXPIRED','EXECUTED','EXECUTION_FAILED')),
  requested_by   uuid NOT NULL,                               -- control.platform_operators.id
  requested_at   timestamptz NOT NULL DEFAULT now(),
  decided_by     uuid,
  decided_at     timestamptz,
  expires_at     timestamptz NOT NULL,
  version        int NOT NULL DEFAULT 1,
  CONSTRAINT two_person CHECK (decided_by IS NULL OR decided_by <> requested_by),
  CONSTRAINT decided_pair CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);
CREATE INDEX approval_requests_pending_idx ON control.approval_requests (status, expires_at) WHERE status = 'PENDING';
GRANT SELECT ON control.approval_requests TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.approval_requests TO control_rw;

-- LLD-R0-DB-005 control.capability_matrix [BP] §2.2 — stored as data; seeded (§6.5). Class C.
CREATE TABLE control.capability_matrix (
  state      text NOT NULL,
  capability text NOT NULL CHECK (capability IN ('SIGN_IN_READ','WRITE','PAYSLIP_DOWNLOAD','DATA_EXPORT','PAYROLL_START',
               'PAYOUT_INFLIGHT','STATUTORY_DOWNLOAD','OFFLINE_PUNCH_INGEST','BOT_WEBHOOK_INBOUND','OUTBOUND_NOTIFY_NONCRITICAL')),
  mode       text NOT NULL CHECK (mode IN ('ALLOW','DENY','ADMINS_ONLY','QUARANTINE','CANNED_200','CONTINUE','COMPLETES_OR_PARKS',
               'PARKS','COMPLETES','BILLING_SECURITY_ONLY','OFFBOARDING_ONLY')),
  matrix_version int NOT NULL,
  PRIMARY KEY (state, capability)
);
GRANT SELECT ON control.capability_matrix TO platform_ro, control_rw;   -- INSERT/UPDATE only by migrator seeds

-- LLD-R0-DB-006 control.platform_audit_events — platform security audit, own hash chain [BP] §9.2 Class C, seed 7 years.
CREATE TABLE control.platform_audit_events (
  seq          bigint PRIMARY KEY,
  actor_type   text NOT NULL CHECK (actor_type IN ('PLATFORM_OPERATOR','SYSTEM')),
  actor_id     text NOT NULL,
  action       text NOT NULL,
  target_tenant_id uuid,
  resource_type text NOT NULL,
  resource_id  text NOT NULL,
  detail       jsonb NOT NULL DEFAULT '{}',                   -- no Class A/B payloads [BP] §1.9
  correlation_id text NOT NULL,
  source_ip    inet,
  prev_hash    bytea NOT NULL CHECK (octet_length(prev_hash) = 32),
  hash         bytea NOT NULL CHECK (octet_length(hash) = 32),
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_audit_tenant_idx ON control.platform_audit_events (target_tenant_id, seq) WHERE target_tenant_id IS NOT NULL;
GRANT SELECT ON control.platform_audit_events TO platform_ro;  GRANT SELECT, INSERT ON control.platform_audit_events TO control_rw;

-- LLD-R0-DB-024 control.platform_audit_head — single-row chain head
CREATE TABLE control.platform_audit_head (
  id        smallint PRIMARY KEY CHECK (id = 1),
  last_seq  bigint NOT NULL, last_hash bytea NOT NULL, last_exported_seq bigint NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON control.platform_audit_head TO platform_ro;  GRANT SELECT, UPDATE ON control.platform_audit_head TO control_rw;

-- LLD-R0-DB-007 control.platform_operators — Super-Admins (platform realm subjects). Class C.
CREATE TABLE control.platform_operators (
  id            uuid PRIMARY KEY,
  idp_subject   text NOT NULL UNIQUE,                         -- platform realm 'sub'
  display_name  text NOT NULL,
  roles         text[] NOT NULL CHECK (roles <@ ARRAY['SUPER_ADMIN','PLATFORM_SRE','PLATFORM_READONLY']::text[] AND cardinality(roles) > 0),
  status        text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DISABLED')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  version       int NOT NULL DEFAULT 1
);
GRANT SELECT ON control.platform_operators TO platform_ro;  GRANT SELECT, INSERT, UPDATE ON control.platform_operators TO control_rw;

-- LLD-R0-DB-020 control.outbox_events — control-plane outbox (Phase 0 §F.2). Same shape as app.outbox_events, no RLS (allowlisted).
CREATE TABLE control.outbox_events (
  id            uuid PRIMARY KEY,
  tenant_id     uuid,                                   -- subject tenant (NULL for platform-wide events)
  aggregate_type text NOT NULL, aggregate_id text NOT NULL, seq bigint NOT NULL,
  event_type    text NOT NULL, event_version smallint NOT NULL,
  payload       jsonb NOT NULL, signed_envelope jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(), published_at timestamptz,
  lease_until   timestamptz, lease_owner text, attempts smallint NOT NULL DEFAULT 0, last_error text, dead_at timestamptz,
  UNIQUE (aggregate_type, aggregate_id, seq)
);
CREATE INDEX control_outbox_pending_idx ON control.outbox_events (aggregate_type, aggregate_id, seq) WHERE published_at IS NULL AND dead_at IS NULL;
GRANT SELECT ON control.outbox_events TO platform_ro;  GRANT SELECT, INSERT, UPDATE, DELETE ON control.outbox_events TO control_rw;

-- §6.5 capability matrix seed, matrix_version = 1 (6 states x 10 capabilities)
INSERT INTO control.capability_matrix (state, capability, mode, matrix_version) VALUES
  ('ACTIVE', 'SIGN_IN_READ', 'ALLOW', 1),
  ('TRIAL', 'SIGN_IN_READ', 'ALLOW', 1),
  ('PAST_DUE', 'SIGN_IN_READ', 'ALLOW', 1),
  ('RESTRICTED', 'SIGN_IN_READ', 'ALLOW', 1),
  ('SECURITY_LOCK', 'SIGN_IN_READ', 'DENY', 1),
  ('OFFBOARDING', 'SIGN_IN_READ', 'ADMINS_ONLY', 1),
  ('ACTIVE', 'WRITE', 'ALLOW', 1),
  ('TRIAL', 'WRITE', 'ALLOW', 1),
  ('PAST_DUE', 'WRITE', 'ALLOW', 1),
  ('RESTRICTED', 'WRITE', 'DENY', 1),
  ('SECURITY_LOCK', 'WRITE', 'DENY', 1),
  ('OFFBOARDING', 'WRITE', 'DENY', 1),
  ('ACTIVE', 'PAYSLIP_DOWNLOAD', 'ALLOW', 1),
  ('TRIAL', 'PAYSLIP_DOWNLOAD', 'ALLOW', 1),
  ('PAST_DUE', 'PAYSLIP_DOWNLOAD', 'ALLOW', 1),
  ('RESTRICTED', 'PAYSLIP_DOWNLOAD', 'ALLOW', 1),
  ('SECURITY_LOCK', 'PAYSLIP_DOWNLOAD', 'DENY', 1),
  ('OFFBOARDING', 'PAYSLIP_DOWNLOAD', 'ALLOW', 1),
  ('ACTIVE', 'DATA_EXPORT', 'ALLOW', 1),
  ('TRIAL', 'DATA_EXPORT', 'ALLOW', 1),
  ('PAST_DUE', 'DATA_EXPORT', 'ALLOW', 1),
  ('RESTRICTED', 'DATA_EXPORT', 'ALLOW', 1),
  ('SECURITY_LOCK', 'DATA_EXPORT', 'DENY', 1),
  ('OFFBOARDING', 'DATA_EXPORT', 'ALLOW', 1),
  ('ACTIVE', 'PAYROLL_START', 'ALLOW', 1),
  ('TRIAL', 'PAYROLL_START', 'ALLOW', 1),
  ('PAST_DUE', 'PAYROLL_START', 'ALLOW', 1),
  ('RESTRICTED', 'PAYROLL_START', 'DENY', 1),
  ('SECURITY_LOCK', 'PAYROLL_START', 'DENY', 1),
  ('OFFBOARDING', 'PAYROLL_START', 'DENY', 1),
  ('ACTIVE', 'PAYOUT_INFLIGHT', 'CONTINUE', 1),
  ('TRIAL', 'PAYOUT_INFLIGHT', 'CONTINUE', 1),
  ('PAST_DUE', 'PAYOUT_INFLIGHT', 'CONTINUE', 1),
  ('RESTRICTED', 'PAYOUT_INFLIGHT', 'COMPLETES_OR_PARKS', 1),
  ('SECURITY_LOCK', 'PAYOUT_INFLIGHT', 'PARKS', 1),
  ('OFFBOARDING', 'PAYOUT_INFLIGHT', 'COMPLETES', 1),
  ('ACTIVE', 'STATUTORY_DOWNLOAD', 'ALLOW', 1),
  ('TRIAL', 'STATUTORY_DOWNLOAD', 'ALLOW', 1),
  ('PAST_DUE', 'STATUTORY_DOWNLOAD', 'ALLOW', 1),
  ('RESTRICTED', 'STATUTORY_DOWNLOAD', 'ALLOW', 1),
  ('SECURITY_LOCK', 'STATUTORY_DOWNLOAD', 'DENY', 1),
  ('OFFBOARDING', 'STATUTORY_DOWNLOAD', 'ALLOW', 1),
  ('ACTIVE', 'OFFLINE_PUNCH_INGEST', 'ALLOW', 1),
  ('TRIAL', 'OFFLINE_PUNCH_INGEST', 'ALLOW', 1),
  ('PAST_DUE', 'OFFLINE_PUNCH_INGEST', 'ALLOW', 1),
  ('RESTRICTED', 'OFFLINE_PUNCH_INGEST', 'QUARANTINE', 1),
  ('SECURITY_LOCK', 'OFFLINE_PUNCH_INGEST', 'QUARANTINE', 1),
  ('OFFBOARDING', 'OFFLINE_PUNCH_INGEST', 'DENY', 1),
  ('ACTIVE', 'BOT_WEBHOOK_INBOUND', 'ALLOW', 1),
  ('TRIAL', 'BOT_WEBHOOK_INBOUND', 'ALLOW', 1),
  ('PAST_DUE', 'BOT_WEBHOOK_INBOUND', 'ALLOW', 1),
  ('RESTRICTED', 'BOT_WEBHOOK_INBOUND', 'CANNED_200', 1),
  ('SECURITY_LOCK', 'BOT_WEBHOOK_INBOUND', 'CANNED_200', 1),
  ('OFFBOARDING', 'BOT_WEBHOOK_INBOUND', 'CANNED_200', 1),
  ('ACTIVE', 'OUTBOUND_NOTIFY_NONCRITICAL', 'ALLOW', 1),
  ('TRIAL', 'OUTBOUND_NOTIFY_NONCRITICAL', 'ALLOW', 1),
  ('PAST_DUE', 'OUTBOUND_NOTIFY_NONCRITICAL', 'ALLOW', 1),
  ('RESTRICTED', 'OUTBOUND_NOTIFY_NONCRITICAL', 'BILLING_SECURITY_ONLY', 1),
  ('SECURITY_LOCK', 'OUTBOUND_NOTIFY_NONCRITICAL', 'DENY', 1),
  ('OFFBOARDING', 'OUTBOUND_NOTIFY_NONCRITICAL', 'OFFBOARDING_ONLY', 1);
