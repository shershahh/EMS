-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0004_eventing.down.sql
-- 0004 — idempotency, outbox, inbox (R0 LLD §6.4 row 0004, slice S03).
-- DDL: R0 LLD §6.2 (LLD-R0-DB-025 app.outbox_events, -026 app.inbox_events, -027
-- app.idempotency_keys), verbatim, each with the §6.1 tenant_isolation policy template (ENABLE + FORCE
-- RLS) and its app_rw grant. Gate 1 checks the template on every app table.
-- Sequencing (CONF-IMPL-R0-03): §17 makes S03 depend on S01 only, but the contiguous migration runner
-- needs 0003 (S02) first; 0003 shipped in S02-C1.

-- LLD-R0-DB-025 app.outbox_events [BP] §1.2 signature + lease columns (ERRATA-R0-02, LLD-R0-ADR-004)
CREATE TABLE app.outbox_events (
  tenant_id      uuid NOT NULL,
  id             uuid NOT NULL,                       -- = event_id (UUIDv7)
  aggregate_type text NOT NULL,
  aggregate_id   uuid NOT NULL,
  seq            bigint NOT NULL CHECK (seq >= 1),
  event_type     text NOT NULL,
  event_version  smallint NOT NULL,
  payload        jsonb NOT NULL CHECK (octet_length(payload::text) <= 65536),   -- IDs and Class C facts only; no Class A/B values
  signed_envelope jsonb,                              -- filled by relay at publish (§9.2)
  correlation_id text NOT NULL,
  causation_id   uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  published_at   timestamptz,
  lease_until    timestamptz,
  lease_owner    text,
  attempts       smallint NOT NULL DEFAULT 0,
  last_error     text,
  dead_at        timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, aggregate_type, aggregate_id, seq)
);
CREATE INDEX outbox_pending_idx ON app.outbox_events (tenant_id, aggregate_type, aggregate_id, seq)
  WHERE published_at IS NULL AND dead_at IS NULL;                                 -- claim query (§9.2)
CREATE INDEX outbox_published_idx ON app.outbox_events (tenant_id, published_at) WHERE published_at IS NOT NULL;   -- cleanup
ALTER TABLE app.outbox_events ENABLE ROW LEVEL SECURITY; ALTER TABLE app.outbox_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.outbox_events USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox_events TO app_rw;

-- LLD-R0-DB-026 app.inbox_events [BP] §1.2 p16
CREATE TABLE app.inbox_events (
  tenant_id     uuid NOT NULL,
  consumer_name text NOT NULL,
  event_id      uuid NOT NULL,
  processed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, consumer_name, event_id)     -- event_id is globally unique (UUIDv7), so this enforces the Blueprint's (consumer_name, event_id) uniqueness [DERIVED]
);
CREATE INDEX inbox_cleanup_idx ON app.inbox_events (tenant_id, processed_at);
ALTER TABLE app.inbox_events ENABLE ROW LEVEL SECURITY; ALTER TABLE app.inbox_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.inbox_events USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, DELETE ON app.inbox_events TO app_rw;

-- LLD-R0-DB-027 app.idempotency_keys [BP] §11.1 (24 h) + master prompt invariant 6 semantics
CREATE TABLE app.idempotency_keys (
  tenant_id     uuid NOT NULL,
  actor_id      text NOT NULL,
  idem_key      text NOT NULL CHECK (length(idem_key) BETWEEN 8 AND 128),
  method        text NOT NULL, route text NOT NULL,
  request_sha256 bytea NOT NULL CHECK (octet_length(request_sha256) = 32),
  state         text NOT NULL CHECK (state IN ('IN_PROGRESS','COMPLETED')),
  response_status smallint,
  response_body_enc bytea,                    -- ESDK KEK-A: responses may contain Class A data
  response_headers jsonb,
  locked_until  timestamptz NOT NULL,         -- IN_PROGRESS lease (request timeout + 5 s)
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,         -- created_at + 24 h
  PRIMARY KEY (tenant_id, actor_id, idem_key)
);
CREATE INDEX idempotency_expiry_idx ON app.idempotency_keys (tenant_id, expires_at);
ALTER TABLE app.idempotency_keys ENABLE ROW LEVEL SECURITY; ALTER TABLE app.idempotency_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.idempotency_keys USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.idempotency_keys TO app_rw;
