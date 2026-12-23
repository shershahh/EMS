-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0013_workflow.down.sql
-- 0013 — workflow tables, delegations (R0 LLD §6.4 row 0013, slice S12).
-- DDL: R0 LLD §6.2 verbatim, in LLD text order (which is also dependency order) — LLD-R0-DB-047
-- workflow_definitions, -048 workflow_versions (+ app.workflow_version_freeze() trigger function),
-- -049 workflow_instances, -050 workflow_tasks, -051 workflow_timers, -052 workflow_instance_events
-- (append-only via app.reject_mutation(), 0001), -053 delegations. User FKs → app.user_accounts
-- (0008). All app tables with the §6.3 tenant_isolation template as printed. No control table, so
-- the Gate 1 allowlist is unchanged.
-- No seed: §17 S12 seed column is "—"; workflow definitions are tenant/module data.
-- Not DDL (S12 services, not this migration): graph validation incl. cycle detection (§11.1),
-- requester ≠ approver (WF-03), approver resolution, timers.
-- [OPEN-DECISION] ref.data_dictionary rows: same item as 0010 header / TEST-054; not invented.

-- LLD-R0-DB-047 app.workflow_definitions
CREATE TABLE app.workflow_definitions (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  key text NOT NULL CHECK (key ~ '^[a-z_]+\.[a-z_]+$'),          -- e.g. leave.request_approval (owning module prefix)
  owner_module text NOT NULL, name text NOT NULL,
  subject_type text NOT NULL,                                  -- record type the workflow governs
  tenant_authored boolean NOT NULL,                            -- true ⇒ requires NOCODE_WORKFLOWS to publish
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, key)
);
ALTER TABLE app.workflow_definitions ENABLE ROW LEVEL SECURITY; ALTER TABLE app.workflow_definitions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.workflow_definitions USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.workflow_definitions TO app_rw;

-- LLD-R0-DB-048 app.workflow_versions — graph JSON (§11.1)
CREATE TABLE app.workflow_versions (
  tenant_id uuid NOT NULL, id uuid NOT NULL, definition_id uuid NOT NULL,
  version_no int NOT NULL CHECK (version_no >= 1),
  graph jsonb NOT NULL CHECK (octet_length(graph::text) <= 262144),
  graph_sha256 bytea, schema_version int NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','RETIRED')),
  validation_report jsonb,
  published_by uuid, published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, definition_id, version_no),
  FOREIGN KEY (tenant_id, definition_id) REFERENCES app.workflow_definitions (tenant_id, id),
  CHECK (status = 'DRAFT' OR (graph_sha256 IS NOT NULL AND published_at IS NOT NULL))
);
CREATE UNIQUE INDEX workflow_versions_one_published ON app.workflow_versions (tenant_id, definition_id) WHERE status = 'PUBLISHED';
ALTER TABLE app.workflow_versions ENABLE ROW LEVEL SECURITY; ALTER TABLE app.workflow_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.workflow_versions USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.workflow_versions TO app_rw;
CREATE FUNCTION app.workflow_version_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'DRAFT' AND (NEW.graph IS DISTINCT FROM OLD.graph OR NEW.graph_sha256 IS DISTINCT FROM OLD.graph_sha256) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'EMS_WORKFLOW_VERSION_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER workflow_versions_freeze BEFORE UPDATE ON app.workflow_versions FOR EACH ROW EXECUTE FUNCTION app.workflow_version_freeze();

-- LLD-R0-DB-049 app.workflow_instances
CREATE TABLE app.workflow_instances (
  tenant_id uuid NOT NULL, id uuid NOT NULL, version_id uuid NOT NULL,     -- pinned [BP] §3.3
  definition_key text NOT NULL, subject_type text NOT NULL, subject_id uuid NOT NULL,
  requester_user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING','WAITING','COMPLETED','FAILED','CANCELLED')),
  outcome text CHECK (outcome IN ('APPROVED','REJECTED','CANCELLED','FAILED','COMPLETED')),
  context jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(context::text) <= 32768),   -- condition inputs: IDs, Class C facts, numbers as strings
  active_nodes text[] NOT NULL DEFAULT '{}',
  last_progress_at timestamptz NOT NULL DEFAULT now(),
  retry_no int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz, version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, version_id) REFERENCES app.workflow_versions (tenant_id, id),
  FOREIGN KEY (tenant_id, requester_user_id) REFERENCES app.user_accounts (tenant_id, id),
  CHECK ((status IN ('COMPLETED','FAILED','CANCELLED')) = (completed_at IS NOT NULL))
);
CREATE UNIQUE INDEX workflow_instances_one_open ON app.workflow_instances (tenant_id, subject_type, subject_id, definition_key)
  WHERE status IN ('RUNNING','WAITING','FAILED');
CREATE INDEX workflow_instances_stuck_idx ON app.workflow_instances (tenant_id, last_progress_at) WHERE status IN ('RUNNING','WAITING');
ALTER TABLE app.workflow_instances ENABLE ROW LEVEL SECURITY; ALTER TABLE app.workflow_instances FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.workflow_instances USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.workflow_instances TO app_rw;  GRANT SELECT ON app.workflow_instances TO analytics_ro;

-- LLD-R0-DB-050 app.workflow_tasks
CREATE TABLE app.workflow_tasks (
  tenant_id uuid NOT NULL, id uuid NOT NULL, instance_id uuid NOT NULL,
  node_id text NOT NULL, activation_no int NOT NULL DEFAULT 1,
  kind text NOT NULL CHECK (kind IN ('APPROVAL','ACTION')),
  assignee_user_id uuid, assignee_queue text CHECK (assignee_queue IN ('HR','TENANT_ADMIN')),
  resolution_trace jsonb NOT NULL,             -- [{rule:'PRIMARY',candidate,result:'ON_LEAVE'},{rule:'DELEGATE',...}] [BP] §3.3
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','DECIDED','ESCALATED','CANCELLED')),
  decision text CHECK (decision IN ('APPROVE','REJECT')),
  decided_by uuid, decided_on_behalf_of uuid, comment text CHECK (length(comment) <= 2000),
  due_at timestamptz, decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, instance_id, node_id, activation_no),
  FOREIGN KEY (tenant_id, instance_id) REFERENCES app.workflow_instances (tenant_id, id),
  FOREIGN KEY (tenant_id, assignee_user_id) REFERENCES app.user_accounts (tenant_id, id),
  CHECK ((assignee_user_id IS NULL) <> (assignee_queue IS NULL)),
  CHECK ((status = 'DECIDED') = (decision IS NOT NULL AND decided_by IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE INDEX workflow_tasks_assignee_idx ON app.workflow_tasks (tenant_id, assignee_user_id, status, due_at) WHERE status = 'OPEN';
CREATE INDEX workflow_tasks_queue_idx    ON app.workflow_tasks (tenant_id, assignee_queue, status) WHERE status = 'OPEN' AND assignee_queue IS NOT NULL;
ALTER TABLE app.workflow_tasks ENABLE ROW LEVEL SECURITY; ALTER TABLE app.workflow_tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.workflow_tasks USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.workflow_tasks TO app_rw;  GRANT SELECT ON app.workflow_tasks TO analytics_ro;

-- LLD-R0-DB-051 app.workflow_timers — durable timers (due_at sweeper + BullMQ delayed jobs) [BP] §3.3
CREATE TABLE app.workflow_timers (
  tenant_id uuid NOT NULL, id uuid NOT NULL, instance_id uuid NOT NULL, task_id uuid,
  node_id text NOT NULL, purpose text NOT NULL CHECK (purpose IN ('SLA','WAIT','REMINDER')),
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','FIRED','CANCELLED')),
  fired_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, instance_id) REFERENCES app.workflow_instances (tenant_id, id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES app.workflow_tasks (tenant_id, id)
);
CREATE INDEX workflow_timers_due_idx ON app.workflow_timers (tenant_id, due_at) WHERE status = 'SCHEDULED';
ALTER TABLE app.workflow_timers ENABLE ROW LEVEL SECURITY; ALTER TABLE app.workflow_timers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.workflow_timers USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.workflow_timers TO app_rw;

-- LLD-R0-DB-052 app.workflow_instance_events — request timeline (append-only) [BP] §3.3, Class B "workflow history" §9.2
CREATE TABLE app.workflow_instance_events (
  tenant_id uuid NOT NULL, id uuid NOT NULL, instance_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('STARTED','NODE_ACTIVATED','APPROVER_RESOLVED','DECIDED','ESCALATED','TIMER_FIRED','ACTION_FAILED','RETRIED','CANCELLED','COMPLETED')),
  node_id text, actor_id text, detail jsonb NOT NULL DEFAULT '{}',
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, instance_id) REFERENCES app.workflow_instances (tenant_id, id)
);
CREATE INDEX workflow_instance_events_idx ON app.workflow_instance_events (tenant_id, instance_id, at);
ALTER TABLE app.workflow_instance_events ENABLE ROW LEVEL SECURITY; ALTER TABLE app.workflow_instance_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.workflow_instance_events USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT ON app.workflow_instance_events TO app_rw;  GRANT SELECT ON app.workflow_instance_events TO analytics_ro;
CREATE TRIGGER workflow_instance_events_immutable BEFORE UPDATE OR DELETE ON app.workflow_instance_events FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- LLD-R0-DB-053 app.delegations — approval delegation windows [BP] §6.3
CREATE TABLE app.delegations (
  tenant_id uuid NOT NULL, id uuid NOT NULL,
  delegator_user_id uuid NOT NULL, delegate_user_id uuid NOT NULL,
  definition_keys text[],                       -- NULL = all workflows
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED')),
  created_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, delegator_user_id) REFERENCES app.user_accounts (tenant_id, id),
  FOREIGN KEY (tenant_id, delegate_user_id)  REFERENCES app.user_accounts (tenant_id, id),
  CHECK (delegator_user_id <> delegate_user_id), CHECK (ends_at > starts_at)
);
CREATE INDEX delegations_active_idx ON app.delegations (tenant_id, delegator_user_id, starts_at, ends_at) WHERE status = 'ACTIVE';
ALTER TABLE app.delegations ENABLE ROW LEVEL SECURITY; ALTER TABLE app.delegations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app.delegations USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON app.delegations TO app_rw;
