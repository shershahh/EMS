-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0012_notification.down.sql
-- 0012 — notification tables (R0 LLD §6.4 row 0012, slice S11).
-- DDL: R0 LLD §6.2 verbatim, in LLD text order (which is also dependency order) — LLD-R0-DB-043
-- notification_channel_configs, -044 notification_template_overrides, -045 notifications
-- (FK → app.user_accounts, 0008), -046 push_subscriptions (FK → app.user_accounts). All app tables
-- with the §6.3 tenant_isolation template as printed. No control table, so the Gate 1 allowlist is
-- unchanged. app.notifications is the only table where app_rw holds DELETE (as printed; the
-- LLD does not state which job deletes).
-- No seed:
--   * ref.notification_templates (table created in 0002): §17 S11 seed column "templates EN/HI" and the
--     frozen seed contract name "ref.notification_templates keys", but R0 specifies no template keys,
--     subjects or bodies. [OPEN-DECISION N1] — not invented here.
--   * tenant rows (channel configs, overrides, notifications, subscriptions) are runtime data.
-- [OPEN-DECISION] ref.data_dictionary rows: same item as 0010 header / TEST-054; not invented.

-- LLD-R0-DB-043 app.notification_channel_configs
CREATE TABLE app.notification_channel_configs (
  tenant_id uuid NOT NULL, channel text NOT NULL CHECK (channel IN ('EMAIL','PUSH_WEB','IN_APP')),
  enabled boolean NOT NULL DEFAULT true,
  sender_name text, reply_to_enc bytea,
  version int NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, channel)
);
ALTER TABLE app.notification_channel_configs ENABLE ROW LEVEL SECURITY; ALTER TABLE app.notification_channel_configs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.notification_channel_configs USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.notification_channel_configs TO app_rw;

-- LLD-R0-DB-044 app.notification_template_overrides — tenant override; never mutates ref defaults
CREATE TABLE app.notification_template_overrides (
  tenant_id uuid NOT NULL, template_key text NOT NULL, channel text NOT NULL, locale text NOT NULL,
  subject text, body text NOT NULL CHECK (length(body) <= 20000),
  based_on_version int NOT NULL,              -- ref template version it was derived from
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DISABLED')),
  updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, template_key, channel, locale)
);
ALTER TABLE app.notification_template_overrides ENABLE ROW LEVEL SECURITY; ALTER TABLE app.notification_template_overrides FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.notification_template_overrides USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.notification_template_overrides TO app_rw;

-- LLD-R0-DB-045 app.notifications — delivery log (one row per channel)
CREATE TABLE app.notifications (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  dedupe_key text NOT NULL CHECK (length(dedupe_key) <= 200),
  recipient_user_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('EMAIL','PUSH_WEB','IN_APP')),
  template_key text NOT NULL, template_version int NOT NULL, locale text NOT NULL,
  category text NOT NULL, critical boolean NOT NULL,
  variables_enc bytea NOT NULL,               -- ESDK KEK-A (names, links); purged per retention
  status text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','SENDING','RETRY_WAIT','SENT','DELIVERED','BOUNCED','FAILED','SUPPRESSED')),
  suppress_reason text, attempts smallint NOT NULL DEFAULT 0, next_attempt_at timestamptz,
  provider text, provider_message_id text, last_error text,
  read_at timestamptz,                         -- IN_APP
  created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, dedupe_key, channel),
  FOREIGN KEY (tenant_id, recipient_user_id) REFERENCES app.user_accounts (tenant_id, id)
);
CREATE INDEX notifications_dispatch_idx ON app.notifications (tenant_id, status, next_attempt_at) WHERE status IN ('QUEUED','RETRY_WAIT');
CREATE INDEX notifications_feed_idx ON app.notifications (tenant_id, recipient_user_id, created_at DESC) WHERE channel = 'IN_APP';
ALTER TABLE app.notifications ENABLE ROW LEVEL SECURITY; ALTER TABLE app.notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.notifications USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON app.notifications TO app_rw;

-- LLD-R0-DB-046 app.push_subscriptions — Web Push endpoints
CREATE TABLE app.push_subscriptions (
  tenant_id uuid NOT NULL, id uuid NOT NULL, user_account_id uuid NOT NULL,
  endpoint_enc bytea NOT NULL, endpoint_sha256 bytea NOT NULL, keys_enc bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, endpoint_sha256),
  FOREIGN KEY (tenant_id, user_account_id) REFERENCES app.user_accounts (tenant_id, id)
);
ALTER TABLE app.push_subscriptions ENABLE ROW LEVEL SECURITY; ALTER TABLE app.push_subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.push_subscriptions USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.push_subscriptions TO app_rw;
