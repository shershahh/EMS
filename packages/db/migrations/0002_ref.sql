-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0002_ref.down.sql
-- 0002 — global reference tables (`ref`) + S01 reference seeds (R0 LLD §6.4 row 0002, slice S01).
-- DDL: R0 LLD §6.2.3 (LLD-R0-DB-054..064), verbatim. `ref` is global: no tenant_id, no RLS
-- (R0 LLD §6.1); SELECT for runtime roles comes from 0001's default privileges; writes only by
-- seed migrations as `migrator` (R0 LLD §5.1).
--
-- Seeds in this file (R0 LLD §6.5 + §20 "Frozen Seed / Reference Contracts"):
--   ref.modules (16), ref.quotas (6), ref.permissions + ref.system_roles + ref.system_role_permissions
--   (§13.1), ref.sod_rules (SOD-001, SOD-002), ref.retention_policies (§6.5, all SEED, OPEN-R0-06).
-- Tables created here, seeded by their owning slice's migration (R0 LLD §17 "Seed" column):
--   ref.event_registry → S03 (v1 JSON Schemas generated from packages/contracts, §9.1);
--   ref.upload_purposes → S10; ref.notification_templates → S11 (EN/HI).
--   ref.data_dictionary rows arrive in the same migration as each classified column (§6.5).

-- LLD-R0-DB-054 ref.permissions — permission catalog (PA-02)
CREATE TABLE ref.permissions (
  key              text PRIMARY KEY CHECK (key ~ '^[a-z_]+\.[a-z_]+\.[a-z_]+$'),
  module           text NOT NULL,
  description      text NOT NULL,
  data_class_max   text NOT NULL CHECK (data_class_max IN ('NONE','C','A','B')),
  step_up          boolean NOT NULL DEFAULT false,
  assignable_scopes text[] NOT NULL CHECK (assignable_scopes <@ ARRAY['TENANT','LEGAL_ENTITY','ORG_UNIT','LOCATION','COST_CENTRE','SELF','REPORTS']::text[]),
  since_release    text NOT NULL
);
-- LLD-R0-DB-055 ref.system_roles / LLD-R0-DB-056 ref.system_role_permissions — role templates
CREATE TABLE ref.system_roles (code text PRIMARY KEY, name_i18n_key text NOT NULL, default_scope text NOT NULL, since_release text NOT NULL);
CREATE TABLE ref.system_role_permissions (role_code text REFERENCES ref.system_roles(code), permission_key text REFERENCES ref.permissions(key), PRIMARY KEY (role_code, permission_key));
-- LLD-R0-DB-057 ref.sod_rules
CREATE TABLE ref.sod_rules (id text PRIMARY KEY, permission_a text NOT NULL REFERENCES ref.permissions(key), permission_b text NOT NULL REFERENCES ref.permissions(key), description text NOT NULL, CHECK (permission_a < permission_b));
-- LLD-R0-DB-058 ref.modules — entitlement module codes [BP] §2.4
CREATE TABLE ref.modules (code text PRIMARY KEY CHECK (code ~ '^[A-Z_]+$'), bit_index smallint NOT NULL UNIQUE CHECK (bit_index BETWEEN 0 AND 255), first_release text NOT NULL);
-- LLD-R0-DB-059 ref.quotas [BP] §2.4
CREATE TABLE ref.quotas (code text PRIMARY KEY, unit text NOT NULL, period text NOT NULL CHECK (period IN ('INSTANT','MONTHLY')), alert_pcts smallint[] NOT NULL DEFAULT '{80,100}');
-- LLD-R0-DB-060 ref.data_dictionary [BP] §11.6 p47, §9.1
CREATE TABLE ref.data_dictionary (
  schema_name text NOT NULL, table_name text NOT NULL, column_name text NOT NULL,
  data_class  text NOT NULL CHECK (data_class IN ('A','B','C','PUBLIC')),
  pii         boolean NOT NULL,
  encrypted   boolean NOT NULL,
  retention_record_type text NOT NULL,          -- ref.retention_policies.record_type
  description text NOT NULL,
  PRIMARY KEY (schema_name, table_name, column_name)
);
-- LLD-R0-DB-061 ref.retention_policies [BP] §9.1 signature; seed values pending counsel (OPEN-R0-06)
CREATE TABLE ref.retention_policies (
  record_type       text PRIMARY KEY,
  class             text NOT NULL CHECK (class IN ('A','B','C','PUBLIC')),
  retention_basis   text NOT NULL CHECK (retention_basis IN ('AFTER_EVENT','AFTER_FY_END','AFTER_CLOSURE','EMPLOYMENT_DURATION','PURPOSE_SERVED','UNTIL_REPLACED','ROLLING')),
  retention_period  interval,                   -- NULL where basis is purpose/until-replaced
  legal_basis_ref   text,                       -- NULL until counsel review
  reviewed_by       text,                       -- NULL = SEED (not reviewed)  [BP] §9.1 "not legal conclusions"
  reviewed_at       timestamptz,
  is_seed           boolean GENERATED ALWAYS AS (reviewed_by IS NULL) STORED
);
-- LLD-R0-DB-062 ref.upload_purposes — storage policy per purpose (owning module declares)
CREATE TABLE ref.upload_purposes (
  code          text PRIMARY KEY CHECK (code ~ '^[a-z_]+\.[a-z_]+$'),
  owner_module  text NOT NULL,
  data_class    text NOT NULL CHECK (data_class IN ('A','B','PUBLIC')),
  max_bytes     bigint NOT NULL CHECK (max_bytes > 0),
  allowed_types text[] NOT NULL,                -- MIME types verified by magic bytes
  required_permission text NOT NULL REFERENCES ref.permissions(key),
  retention_record_type text NOT NULL REFERENCES ref.retention_policies(record_type)
);
-- LLD-R0-DB-063 ref.notification_templates — global defaults
CREATE TABLE ref.notification_templates (
  key text NOT NULL, version int NOT NULL, channel text NOT NULL CHECK (channel IN ('EMAIL','PUSH_WEB','IN_APP')),
  locale text NOT NULL CHECK (locale IN ('en','hi')), subject text, body text NOT NULL,
  category text NOT NULL CHECK (category IN ('SECURITY','BILLING','OFFBOARDING','WORKFLOW','SYSTEM','GENERAL')),
  critical boolean NOT NULL DEFAULT false, variables text[] NOT NULL,
  PRIMARY KEY (key, version, channel, locale)
);
-- LLD-R0-DB-064 ref.event_registry — versioned event schemas [BP] §11.6
CREATE TABLE ref.event_registry (
  event_type text NOT NULL CHECK (event_type ~ '^[a-z_]+\.[a-z_]+\.[a-z_]+$'), event_version smallint NOT NULL,
  producer_module text NOT NULL, json_schema jsonb NOT NULL, consumers text[] NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('ACTIVE','DEPRECATED')), since_release text NOT NULL,
  PRIMARY KEY (event_type, event_version)
);

-- ── Seeds ──────────────────────────────────────────────────────────────────────────────────────

-- ref.modules: the 16 codes of R0 LLD §20 (Blueprint §2.4), bit_index in that frozen order (bit
-- indexes are append-only once assigned: the entitlement bitmap t:{tenantId}:ent uses them, §5.4.8).
-- first_release [DERIVED]: earliest release, in tools/feature-matrix/feature-matrix.yml (Blueprint
-- §14), of the features each code gates, per the module map in Docs/quality/EMS_Phase0_Readiness_Audit.md
-- §A.3. Informational only: no R0 logic reads it.
INSERT INTO ref.modules (code, bit_index, first_release) VALUES
  ('CORE_HR',                 0, 'R1'),   -- HR-*
  ('LEAVE',                   1, 'R1'),   -- LV-*
  ('ATTENDANCE',              2, 'R1'),   -- AT-*
  ('PAYROLL_INDIA',           3, 'R2a'),  -- PY-*
  ('EXPENSES',                4, 'R2b'),  -- FA-01 expense claims
  ('ITSM_ASSETS',             5, 'R2a'),  -- AM-*
  ('PERFORMANCE',             6, 'R3'),   -- PF-*, HR-14
  ('LEARNING',                7, 'R3'),   -- HR-15, PF-05
  ('RECRUITMENT',             8, 'R4'),   -- HR-19
  ('TIMESHEETS',              9, 'R3'),   -- AT-10
  ('MOBILE_BIOMETRIC',       10, 'R3'),   -- AT-11, AT-13
  ('WHATSAPP_BOT',           11, 'R5'),   -- AI-06
  ('AI_ASSISTANT',           12, 'R5'),   -- AI-01..03
  ('NOCODE_WORKFLOWS',       13, 'R0'),   -- PA-06 (tenant-authored graphs, §5.4.8)
  ('ESIGN',                  14, 'R2b'),  -- HR-20
  ('PROCUREMENT_FACILITIES', 15, 'R4');   -- FC-*, PR-*

-- ref.quotas: the 6 codes of R0 LLD §20 (Blueprint §2.4). unit/period [DERIVED] from each code's
-- name (monthly_* ⇒ MONTHLY; levels ⇒ INSTANT); alert thresholds = table default 80/100 (§5.4.8).
INSERT INTO ref.quotas (code, unit, period) VALUES
  ('max_active_employees',           'employees',     'INSTANT'),
  ('monthly_ocr_pages',              'pages',         'MONTHLY'),
  ('monthly_ai_tokens',              'tokens',        'MONTHLY'),
  ('monthly_whatsapp_conversations', 'conversations', 'MONTHLY'),
  ('storage_gb',                     'GB',            'INSTANT'),
  ('api_rate_tier',                  'tier',          'INSTANT');

-- ref.permissions: R0 LLD §13.1 catalog (class max, step-up, scopes), all since R0.
-- module = the key's first segment; description [DERIVED] from the key.
INSERT INTO ref.permissions (key, module, description, data_class_max, step_up, assignable_scopes, since_release) VALUES
  ('identity.user.read',          'identity',     'Read user accounts',                         'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT,LOCATION}', 'R0'),
  ('identity.user.invite',        'identity',     'Invite users',                               'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT}', 'R0'),
  ('identity.user.manage',        'identity',     'Suspend, reactivate and manage users',       'C', true,  '{TENANT,LEGAL_ENTITY,ORG_UNIT}', 'R0'),
  ('identity.scim.manage',        'identity',     'Manage SCIM provisioning',                   'C', true,  '{TENANT}', 'R0'),
  ('identity.sso.manage',         'identity',     'Manage SSO configuration',                   'C', true,  '{TENANT}', 'R0'),
  ('authz.role.read',             'authz',        'Read roles',                                 'C', false, '{TENANT}', 'R0'),
  ('authz.role.write',            'authz',        'Create and edit custom roles',               'C', true,  '{TENANT}', 'R0'),
  ('authz.assignment.read',       'authz',        'Read role assignments',                      'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT}', 'R0'),
  ('authz.assignment.write',      'authz',        'Grant and end role assignments',             'C', true,  '{TENANT,LEGAL_ENTITY,ORG_UNIT}', 'R0'),
  ('org.entity.read',             'org',          'Read legal entities',                        'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT,LOCATION}', 'R0'),
  ('org.unit.read',               'org',          'Read org units',                             'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT,LOCATION}', 'R0'),
  ('org.location.read',           'org',          'Read locations',                             'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT,LOCATION}', 'R0'),
  ('org.cost_centre.read',        'org',          'Read cost centres',                          'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT,LOCATION}', 'R0'),
  ('org.entity.write',            'org',          'Create and edit legal entities',             'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT,LOCATION}', 'R0'),
  ('org.unit.write',              'org',          'Create, edit, move and close org units',     'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT,LOCATION}', 'R0'),
  ('org.location.write',          'org',          'Create and edit locations',                  'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT,LOCATION}', 'R0'),
  ('org.cost_centre.write',       'org',          'Create and edit cost centres',               'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT,LOCATION}', 'R0'),
  ('config.entitlement.read',     'config',       'Read tenant entitlements',                   'C', false, '{TENANT}', 'R0'),
  ('config.value.read',           'config',       'Read configuration values',                  'C', false, '{TENANT,LEGAL_ENTITY,LOCATION,ORG_UNIT}', 'R0'),
  ('config.value.write',          'config',       'Write configuration values',                 'C', false, '{TENANT,LEGAL_ENTITY,LOCATION,ORG_UNIT}', 'R0'),
  ('config.custom_field.write',   'config',       'Define and publish custom fields',           'C', false, '{TENANT}', 'R0'),
  ('workflow.definition.read',    'workflow',     'Read workflow definitions',                  'C', false, '{TENANT}', 'R0'),
  ('workflow.definition.write',   'workflow',     'Draft workflow definitions',                 'C', false, '{TENANT}', 'R0'),
  ('workflow.definition.publish', 'workflow',     'Publish workflow definitions',               'C', true,  '{TENANT}', 'R0'),
  ('workflow.instance.read',      'workflow',     'Read workflow instances',                    'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT}', 'R0'),
  ('workflow.instance.cancel',    'workflow',     'Cancel workflow instances',                  'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT}', 'R0'),
  ('workflow.instance.retry',     'workflow',     'Retry failed workflow instances',            'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT}', 'R0'),
  ('workflow.queue.read',         'workflow',     'Read workflow task queues',                  'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT}', 'R0'),
  ('workflow.delegation.manage',  'workflow',     'Manage approval delegations for others',     'C', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT}', 'R0'),
  ('notification.template.read',  'notification', 'Read notification templates',                'C', false, '{TENANT}', 'R0'),
  ('notification.template.write', 'notification', 'Override notification templates',            'C', false, '{TENANT}', 'R0'),
  ('notification.channel.write',  'notification', 'Configure notification channels',            'C', false, '{TENANT}', 'R0'),
  ('notification.log.read',       'notification', 'Read the notification delivery log',         'C', false, '{TENANT}', 'R0'),
  ('audit.event.read',            'audit',        'Read tenant audit events',                   'B', true,  '{TENANT}', 'R0'),
  ('audit.event.read_ip',         'audit',        'Read IP addresses on audit events',          'B', true,  '{TENANT}', 'R0'),
  ('audit.event.verify',          'audit',        'Verify the audit hash chain',                'C', false, '{TENANT}', 'R0'),
  ('storage.object.delete',       'storage',      'Delete stored objects',                      'A', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT}', 'R0'),
  ('data.class_a.read',           'data',         'Read Class A fields',                        'A', false, '{TENANT,LEGAL_ENTITY,ORG_UNIT,LOCATION,SELF}', 'R0'),
  ('data.class_b.read',           'data',         'Read Class B fields',                        'B', true,  '{TENANT,LEGAL_ENTITY,ORG_UNIT,SELF}', 'R0');

-- ref.system_roles: the 7 system roles of R0 LLD §20. name_i18n_key and default_scope [DERIVED]:
-- admin/oversight roles default to TENANT, MANAGER to REPORTS, EMPLOYEE to SELF (§13.1 scope notes).
INSERT INTO ref.system_roles (code, name_i18n_key, default_scope, since_release) VALUES
  ('TENANT_ADMIN',      'role.tenant_admin.name',      'TENANT',  'R0'),
  ('HR_ADMIN',          'role.hr_admin.name',          'TENANT',  'R0'),
  ('HR_VIEWER',         'role.hr_viewer.name',         'TENANT',  'R0'),
  ('MANAGER',           'role.manager.name',           'REPORTS', 'R0'),
  ('EMPLOYEE',          'role.employee.name',          'SELF',    'R0'),
  ('AUDITOR',           'role.auditor.name',           'TENANT',  'R0'),
  ('WORKFLOW_DESIGNER', 'role.workflow_designer.name', 'TENANT',  'R0');

-- ref.system_role_permissions: the ✓ cells of the R0 LLD §13.1 matrix, verbatim.
INSERT INTO ref.system_role_permissions (role_code, permission_key)
SELECT r.role_code, p.permission_key
FROM (VALUES
  ('TENANT_ADMIN', ARRAY[
    'identity.user.read','identity.user.invite','identity.user.manage','identity.scim.manage','identity.sso.manage',
    'authz.role.read','authz.role.write','authz.assignment.read','authz.assignment.write',
    'org.entity.read','org.unit.read','org.location.read','org.cost_centre.read',
    'org.entity.write','org.unit.write','org.location.write','org.cost_centre.write',
    'config.entitlement.read','config.value.read','config.value.write','config.custom_field.write',
    'workflow.definition.read','workflow.definition.write','workflow.definition.publish',
    'workflow.instance.read','workflow.instance.cancel','workflow.instance.retry','workflow.queue.read','workflow.delegation.manage',
    'notification.template.read','notification.template.write','notification.channel.write','notification.log.read',
    'audit.event.read','audit.event.verify','storage.object.delete','data.class_a.read']),
  ('HR_ADMIN', ARRAY[
    'identity.user.read','identity.user.invite','identity.user.manage',
    'authz.role.read','authz.assignment.read','authz.assignment.write',
    'org.entity.read','org.unit.read','org.location.read','org.cost_centre.read',
    'org.entity.write','org.unit.write','org.location.write','org.cost_centre.write',
    'config.entitlement.read','config.value.read','config.custom_field.write',
    'workflow.definition.read','workflow.instance.read','workflow.instance.cancel','workflow.instance.retry',
    'workflow.queue.read','workflow.delegation.manage',
    'notification.template.read','notification.template.write','notification.log.read',
    'storage.object.delete','data.class_a.read']),
  ('HR_VIEWER', ARRAY[
    'identity.user.read','org.entity.read','org.unit.read','org.location.read','org.cost_centre.read',
    'config.value.read','workflow.instance.read']),
  ('MANAGER', ARRAY[
    'org.entity.read','org.unit.read','org.location.read','org.cost_centre.read']),
  ('EMPLOYEE', ARRAY[
    'org.entity.read','org.unit.read','org.location.read','org.cost_centre.read',
    'data.class_a.read','data.class_b.read']),
  ('AUDITOR', ARRAY[
    'identity.user.read','authz.role.read','authz.assignment.read',
    'org.entity.read','org.unit.read','org.location.read','org.cost_centre.read',
    'config.entitlement.read','config.value.read','workflow.definition.read','workflow.instance.read',
    'notification.log.read','audit.event.read','audit.event.read_ip','audit.event.verify']),
  ('WORKFLOW_DESIGNER', ARRAY[
    'org.entity.read','org.unit.read','org.location.read','org.cost_centre.read',
    'config.value.read','workflow.definition.read','workflow.definition.write','workflow.definition.publish'])
) AS r(role_code, keys)
CROSS JOIN LATERAL unnest(r.keys) AS p(permission_key);

-- ref.sod_rules: R0 LLD §13.1 seeds (permission_a < permission_b per the table CHECK).
-- SOD-002's TENANT_ADMIN exception is enforced by the authz service (S08), not by this row.
INSERT INTO ref.sod_rules (id, permission_a, permission_b, description) VALUES
  ('SOD-001', 'audit.event.read_ip', 'authz.assignment.write',
   'Role administration and forensic IP access are separated'),
  ('SOD-002', 'audit.event.verify', 'workflow.definition.publish',
   'Workflow publishing and audit verification may be held together only by TENANT_ADMIN');

-- ref.retention_policies: R0 LLD §6.5 seeds, all reviewed_by = NULL (SEED, OPEN-R0-06: counsel
-- review updates reviewed_by/at via a later migration approved by the Compliance Owner).
-- Where §6.5 states a period but no basis, the basis is AFTER_EVENT [DERIVED].
INSERT INTO ref.retention_policies (record_type, class, retention_basis, retention_period) VALUES
  ('profile_contact',          'A',      'EMPLOYMENT_DURATION', NULL),
  ('identity_kyc',             'A',      'PURPOSE_SERVED',      NULL),
  ('personal_documents',       'A',      'EMPLOYMENT_DURATION', NULL),
  ('medical_bgv',              'A',      'PURPOSE_SERVED',      NULL),
  ('biometric',                'A',      'AFTER_EVENT',         interval '90 days'),   -- exit + 90 days
  ('attendance_punches',       'A',      'AFTER_EVENT',         interval '3 years'),
  ('derived_attendance_leave', 'B',      'AFTER_FY_END',        interval '8 years'),
  ('payroll',                  'B',      'AFTER_FY_END',        interval '8 years'),
  ('statutory_returns',        'B',      'AFTER_FY_END',        interval '8 years'),
  ('loans',                    'B',      'AFTER_CLOSURE',       interval '8 years'),
  ('fnf',                      'B',      'AFTER_EVENT',         interval '8 years'),
  ('tax_declarations',         'B',      'AFTER_FY_END',        interval '8 years'),
  ('expenses',                 'B',      'AFTER_EVENT',         interval '8 years'),
  ('payout_attempts',          'B',      'AFTER_EVENT',         interval '8 years'),
  ('tenant_audit_chain',       'B',      'AFTER_EVENT',         interval '8 years'),
  ('workflow_history',         'B',      'AFTER_EVENT',         interval '8 years'),
  ('operational_tickets',      'A',      'AFTER_CLOSURE',       interval '3 years'),
  ('billing',                  'C',      'AFTER_EVENT',         interval '8 years'),
  ('usage_metering',           'C',      'AFTER_EVENT',         interval '8 years'),
  ('platform_security_audit',  'C',      'AFTER_EVENT',         interval '7 years'),
  ('public_assets',            'PUBLIC', 'UNTIL_REPLACED',      NULL),
  ('notification_log',         'A',      'ROLLING',             interval '90 days'),   -- [ASSUMPTION] §6.5
  ('idempotency',              'A',      'ROLLING',             interval '24 hours'),  -- [ASSUMPTION] §6.5, [BP] §11.1
  ('outbox_inbox',             'C',      'ROLLING',             interval '30 days');   -- [ASSUMPTION] §6.5
