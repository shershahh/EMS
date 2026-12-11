-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0005_audit.down.sql
-- 0005 — audit pending, events (partitioned, 13 monthly partitions + default), heads, exports
-- (R0 LLD §6.4 row 0005, slice S04; LLD-R0-ADR-007).
-- DDL: R0 LLD §6.2.4 (LLD-R0-DB-038 app.audit_pending, -039 app.audit_events, -040
-- app.audit_chain_heads, -041 app.audit_exports), verbatim, each with the §6.1 tenant_isolation policy
-- template (ENABLE + FORCE RLS) and its app_rw grant. Gate 1 checks the template on every app table
-- and partition.
-- Not repeated here: `CREATE FUNCTION app.reject_mutation()`, which §6.2.4 prints inside DB-039 but
-- §6.4 row 0001 assigns to migration 0001 (already applied; re-creating it would fail).
-- [DERIVED] CONF-IMPL-R0-05: §6.4 says 0005 creates "13 monthly partitions + default" without naming
-- the window. This file creates the month containing the apply time (UTC) plus the next 12, matching the
-- partition-maintenance rule "12 months ahead"; bounds are UTC month starts; names follow the §6.2.4
-- comment `app.audit_events_yYYYYmMM`; each child gets the same RLS block and no grants.

-- LLD-R0-DB-038 app.audit_pending — staging queue for the chainer (LLD-R0-ADR-007). Not a ledger.
CREATE TABLE app.audit_pending (
  tenant_id   uuid NOT NULL, id uuid NOT NULL,
  actor_type  text NOT NULL CHECK (actor_type IN ('USER','SYSTEM','SCIM','WEBHOOK','PLATFORM_OPERATOR')),
  actor_id    text NOT NULL,
  action      text NOT NULL CHECK (action ~ '^[a-z_]+\.[a-z_]+\.[a-z_]+$'),
  resource_type text NOT NULL, resource_id text NOT NULL,
  before_hash bytea CHECK (octet_length(before_hash) = 32),
  after_hash  bytea CHECK (octet_length(after_hash)  = 32),
  sensitive_read boolean NOT NULL DEFAULT false,
  fields_read text[],                          -- names only, never values
  reason      text,
  correlation_id text NOT NULL, source_channel text NOT NULL CHECK (source_channel IN ('WEB','API','SCIM','WEBHOOK','WORKER','CONSOLE')),
  client_ip_enc bytea,                          -- ESDK KEK-B (Class B retention with the chain)
  user_agent_sha256 bytea,
  at          timestamptz NOT NULL DEFAULT now(),
  staged_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX audit_pending_order_idx ON app.audit_pending (tenant_id, staged_at, id);
ALTER TABLE app.audit_pending ENABLE ROW LEVEL SECURITY; ALTER TABLE app.audit_pending FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.audit_pending USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, DELETE ON app.audit_pending TO app_rw;          -- no UPDATE

-- LLD-R0-DB-039 app.audit_events — the chain [BP] §1.4 signature; monthly partitions [BP] §11.6; append-only.
CREATE TABLE app.audit_events (
  tenant_id   uuid NOT NULL,
  seq         bigint NOT NULL CHECK (seq >= 1),
  actor_type  text NOT NULL, actor_id text NOT NULL,                     -- "actor"
  action      text NOT NULL,
  resource_type text NOT NULL, resource_id text NOT NULL,                -- "resource"
  before_hash bytea, after_hash bytea,
  sensitive_read boolean NOT NULL, fields_read text[], reason text,
  correlation_id text NOT NULL, source_channel text NOT NULL,
  client_ip_enc bytea, user_agent_sha256 bytea,
  prev_hash   bytea NOT NULL CHECK (octet_length(prev_hash) = 32),
  hash        bytea NOT NULL CHECK (octet_length(hash) = 32),
  at          timestamptz NOT NULL,
  chained_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, seq, at)            -- partition key must be in PK; (tenant_id, seq) uniqueness guaranteed by the head lock (ADR-007)
) PARTITION BY RANGE (at);
CREATE INDEX audit_events_resource_idx ON app.audit_events (tenant_id, resource_type, resource_id, at);
CREATE INDEX audit_events_actor_idx    ON app.audit_events (tenant_id, actor_id, at);
CREATE INDEX audit_events_at_idx       ON app.audit_events (tenant_id, at, seq);
CREATE TABLE app.audit_events_default PARTITION OF app.audit_events DEFAULT;   -- alert if non-empty (JOB-022)
-- monthly partitions app.audit_events_yYYYYmMM created by partition-maintenance pipeline (§6.4); each child gets the same RLS block:
--   ALTER TABLE app.audit_events_y2027m01 ENABLE ROW LEVEL SECURITY; ... FORCE ...; CREATE POLICY tenant_isolation ...
ALTER TABLE app.audit_events ENABLE ROW LEVEL SECURITY; ALTER TABLE app.audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.audit_events USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
ALTER TABLE app.audit_events_default ENABLE ROW LEVEL SECURITY; ALTER TABLE app.audit_events_default FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.audit_events_default USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT ON app.audit_events TO app_rw;          -- parent only; no grants on partitions
REVOKE UPDATE, DELETE, TRUNCATE ON app.audit_events FROM app_rw;          -- [BP] §1.4
GRANT SELECT ON app.audit_events TO analytics_ro;
CREATE TRIGGER audit_events_immutable BEFORE UPDATE OR DELETE ON app.audit_events FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON app.audit_events FOR EACH STATEMENT EXECUTE FUNCTION app.reject_mutation();

-- §6.4 row 0005: the 13 initial monthly partitions (window: CONF-IMPL-R0-05, see header).
DO $$
DECLARE
  first_month timestamp := date_trunc('month', now() AT TIME ZONE 'UTC');
  lo timestamp;
  child text;
BEGIN
  FOR i IN 0..12 LOOP
    lo := first_month + make_interval(months => i);
    child := 'audit_events_' || to_char(lo, '"y"YYYY"m"MM');
    EXECUTE format(
      'CREATE TABLE app.%I PARTITION OF app.audit_events FOR VALUES FROM (%L) TO (%L)',
      child, to_char(lo, 'YYYY-MM-DD') || ' 00:00:00+00',
      to_char(lo + interval '1 month', 'YYYY-MM-DD') || ' 00:00:00+00');
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', child);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', child);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON app.%I USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant())',
      child);
  END LOOP;
END $$;

-- LLD-R0-DB-040 app.audit_chain_heads — per-tenant head = seq registry (ADR-007)
CREATE TABLE app.audit_chain_heads (
  tenant_id uuid PRIMARY KEY,
  last_seq  bigint NOT NULL DEFAULT 0,
  last_hash bytea NOT NULL DEFAULT '\x0000000000000000000000000000000000000000000000000000000000000000'::bytea,   -- genesis
  last_chained_at timestamptz,
  last_exported_seq bigint NOT NULL DEFAULT 0,
  last_exported_at timestamptz
);
ALTER TABLE app.audit_chain_heads ENABLE ROW LEVEL SECURITY; ALTER TABLE app.audit_chain_heads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.audit_chain_heads USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.audit_chain_heads TO app_rw;

-- LLD-R0-DB-041 app.audit_exports — WORM export ledger (append-only)
CREATE TABLE app.audit_exports (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  from_seq bigint NOT NULL, to_seq bigint NOT NULL CHECK (to_seq >= from_seq),
  head_hash bytea NOT NULL, object_key text NOT NULL, worm_provider text NOT NULL,
  object_sha256 bytea NOT NULL, retain_until date NOT NULL,
  exported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, from_seq)
);
ALTER TABLE app.audit_exports ENABLE ROW LEVEL SECURITY; ALTER TABLE app.audit_exports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.audit_exports USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT ON app.audit_exports TO app_rw;
CREATE TRIGGER audit_exports_immutable BEFORE UPDATE OR DELETE ON app.audit_exports FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
