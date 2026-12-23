// Integration test (needs Docker): S01-C2 — migration 0002 `ref` tables and reference seeds.
// Seeds are checked against the frozen lists of R0 LLD §20 ("Frozen Permissions / Entitlements",
// "Frozen Seed / Reference Contracts") and the §13.1 matrix / SoD rules.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateUp } from '../src/migrate.js';
import { startCluster, withClient, type TestCluster } from './support/cluster.js';

// R0 LLD §20, expanded from its brace notation.
const FROZEN_PERMISSIONS = [
  'identity.user.read', 'identity.user.invite', 'identity.user.manage', 'identity.scim.manage',
  'identity.sso.manage', 'authz.role.read', 'authz.role.write', 'authz.assignment.read',
  'authz.assignment.write', 'org.entity.read', 'org.entity.write', 'org.unit.read', 'org.unit.write',
  'org.location.read', 'org.location.write', 'org.cost_centre.read', 'org.cost_centre.write',
  'config.entitlement.read', 'config.value.read', 'config.value.write', 'config.custom_field.write',
  'workflow.definition.read', 'workflow.definition.write', 'workflow.definition.publish',
  'workflow.instance.read', 'workflow.instance.cancel', 'workflow.instance.retry',
  'workflow.queue.read', 'workflow.delegation.manage', 'notification.template.read',
  'notification.template.write', 'notification.channel.write', 'notification.log.read',
  'audit.event.read', 'audit.event.read_ip', 'audit.event.verify', 'storage.object.delete',
  'data.class_a.read', 'data.class_b.read',
].sort(); // prettier-ignore
const FROZEN_ROLES = [
  'TENANT_ADMIN', 'HR_ADMIN', 'HR_VIEWER', 'MANAGER', 'EMPLOYEE', 'AUDITOR', 'WORKFLOW_DESIGNER',
].sort(); // prettier-ignore
const FROZEN_MODULES = [
  'CORE_HR', 'LEAVE', 'ATTENDANCE', 'PAYROLL_INDIA', 'EXPENSES', 'ITSM_ASSETS', 'PERFORMANCE',
  'LEARNING', 'RECRUITMENT', 'TIMESHEETS', 'MOBILE_BIOMETRIC', 'WHATSAPP_BOT', 'AI_ASSISTANT',
  'NOCODE_WORKFLOWS', 'ESIGN', 'PROCUREMENT_FACILITIES',
]; // prettier-ignore
const FROZEN_QUOTAS = [
  'max_active_employees', 'monthly_ocr_pages', 'monthly_ai_tokens',
  'monthly_whatsapp_conversations', 'storage_gb', 'api_rate_tier',
].sort(); // prettier-ignore
const REF_TABLES = [
  'data_dictionary', 'event_registry', 'modules', 'notification_templates', 'permissions', 'quotas',
  'retention_policies', 'sod_rules', 'system_role_permissions', 'system_roles', 'upload_purposes',
]; // prettier-ignore
const RUNTIME_ROLES = ['app_rw', 'analytics_ro', 'control_rw', 'platform_ro'] as const;

describe('S01-C2 migration 0002: ref tables and seeds', () => {
  let cluster: TestCluster | undefined;
  const c = (): TestCluster => {
    if (!cluster) throw new Error('cluster did not start');
    return cluster;
  };
  const q = <T extends object>(sql: string, params: unknown[] = []) =>
    withClient(c().url('migrator'), async (m) => (await m.query<T>(sql, params)).rows);

  beforeAll(async () => {
    cluster = await startCluster();
    await migrateUp(cluster.url('migrator'));
  });
  afterAll(async () => {
    await cluster?.stop();
  });

  it('creates exactly the 11 ref tables of §6.2.3, none with a tenant_id column', async () => {
    const tables = await q<{ t: string }>(
      `SELECT tablename AS t FROM pg_tables WHERE schemaname = 'ref' ORDER BY tablename`,
    );
    expect(tables.map((r) => r.t)).toEqual(REF_TABLES);
    const tenantCols = await q(
      `SELECT table_name FROM information_schema.columns
        WHERE table_schema = 'ref' AND column_name = 'tenant_id'`,
    );
    expect(tenantCols).toEqual([]);
  });

  it('seeds the frozen permission catalog with §13.1 attributes', async () => {
    const rows = await q<{ key: string; module: string }>(
      'SELECT key, module FROM ref.permissions ORDER BY key',
    );
    expect(rows.map((r) => r.key)).toEqual(FROZEN_PERMISSIONS);
    for (const r of rows) expect(r.module).toBe(r.key.split('.')[0]);
    const stepUp = await q<{ key: string }>(
      'SELECT key FROM ref.permissions WHERE step_up ORDER BY key',
    );
    expect(stepUp.map((r) => r.key)).toEqual([
      'audit.event.read',
      'audit.event.read_ip',
      'authz.assignment.write',
      'authz.role.write',
      'data.class_b.read',
      'identity.scim.manage',
      'identity.sso.manage',
      'identity.user.manage',
      'workflow.definition.publish',
    ]);
    const classes = await q<{ key: string; data_class_max: string }>(
      `SELECT key, data_class_max FROM ref.permissions WHERE data_class_max <> 'C' ORDER BY key`,
    );
    expect(classes).toEqual([
      { key: 'audit.event.read', data_class_max: 'B' },
      { key: 'audit.event.read_ip', data_class_max: 'B' },
      { key: 'data.class_a.read', data_class_max: 'A' },
      { key: 'data.class_b.read', data_class_max: 'B' },
      { key: 'storage.object.delete', data_class_max: 'A' },
    ]);
  });

  it('seeds the 7 frozen system roles; every permission is held by at least one role', async () => {
    const roles = await q<{ code: string }>('SELECT code FROM ref.system_roles ORDER BY code');
    expect(roles.map((r) => r.code)).toEqual(FROZEN_ROLES);
    const orphan = await q(
      `SELECT key FROM ref.permissions p
        WHERE NOT EXISTS (SELECT 1 FROM ref.system_role_permissions rp WHERE rp.permission_key = p.key)`,
    );
    expect(orphan).toEqual([]);
  });

  it('matches §13.1 for the role-specific cells', async () => {
    const holders = async (key: string) =>
      (
        await q<{ role_code: string }>(
          'SELECT role_code FROM ref.system_role_permissions WHERE permission_key = $1 ORDER BY role_code',
          [key],
        )
      ).map((r) => r.role_code);
    expect(await holders('audit.event.read_ip')).toEqual(['AUDITOR']);
    expect(await holders('data.class_b.read')).toEqual(['EMPLOYEE']);
    expect(await holders('data.class_a.read')).toEqual(['EMPLOYEE', 'HR_ADMIN', 'TENANT_ADMIN']);
    expect(await holders('notification.channel.write')).toEqual(['TENANT_ADMIN']);
    expect(await holders('notification.template.write')).toEqual(['HR_ADMIN', 'TENANT_ADMIN']);
    expect(await holders('workflow.definition.publish')).toEqual([
      'TENANT_ADMIN',
      'WORKFLOW_DESIGNER',
    ]);
    expect(await holders('org.unit.read')).toEqual([...FROZEN_ROLES]);
    const counts = await q<{ role_code: string; n: number }>(
      `SELECT role_code, count(*)::int AS n FROM ref.system_role_permissions
        GROUP BY role_code ORDER BY role_code`,
    );
    expect(counts).toEqual([
      { role_code: 'AUDITOR', n: 15 },
      { role_code: 'EMPLOYEE', n: 6 },
      { role_code: 'HR_ADMIN', n: 28 },
      { role_code: 'HR_VIEWER', n: 7 },
      { role_code: 'MANAGER', n: 4 },
      { role_code: 'TENANT_ADMIN', n: 37 },
      { role_code: 'WORKFLOW_DESIGNER', n: 8 },
    ]);
  });

  it('system roles respect the SoD seeds (SOD-002 pair held only by TENANT_ADMIN)', async () => {
    const rules = await q<{ id: string; permission_a: string; permission_b: string }>(
      'SELECT id, permission_a, permission_b FROM ref.sod_rules ORDER BY id',
    );
    expect(rules).toEqual([
      {
        id: 'SOD-001',
        permission_a: 'audit.event.read_ip',
        permission_b: 'authz.assignment.write',
      },
      {
        id: 'SOD-002',
        permission_a: 'audit.event.verify',
        permission_b: 'workflow.definition.publish',
      },
    ]);
    const both = await q<{ id: string; role_code: string }>(
      `SELECT s.id, a.role_code FROM ref.sod_rules s
         JOIN ref.system_role_permissions a ON a.permission_key = s.permission_a
         JOIN ref.system_role_permissions b ON b.permission_key = s.permission_b AND b.role_code = a.role_code
        ORDER BY s.id, a.role_code`,
    );
    expect(both).toEqual([{ id: 'SOD-002', role_code: 'TENANT_ADMIN' }]);
  });

  it('rejects an SoD rule whose pair is not ordered (CHECK permission_a < permission_b)', async () => {
    await withClient(c().url('migrator'), async (m) => {
      await m.query('BEGIN');
      try {
        await expect(
          m.query(
            `INSERT INTO ref.sod_rules VALUES ('SOD-X', 'authz.assignment.write', 'audit.event.read_ip', 'x')`,
          ),
        ).rejects.toMatchObject({ code: '23514' });
      } finally {
        await m.query('ROLLBACK');
      }
    });
  });

  it('seeds 16 module codes with unique bit indexes 0..15 in frozen order', async () => {
    const rows = await q<{ code: string; bit_index: number }>(
      'SELECT code, bit_index FROM ref.modules ORDER BY bit_index',
    );
    expect(rows.map((r) => r.code)).toEqual(FROZEN_MODULES);
    expect(rows.map((r) => r.bit_index)).toEqual([...Array(16).keys()]);
  });

  it('seeds the 6 frozen quota codes', async () => {
    const rows = await q<{ code: string; period: string; alert_pcts: number[] }>(
      'SELECT code, period, alert_pcts FROM ref.quotas ORDER BY code',
    );
    expect(rows.map((r) => r.code)).toEqual(FROZEN_QUOTAS);
    for (const r of rows) {
      expect(r.alert_pcts).toEqual([80, 100]);
      expect(r.period).toBe(r.code.startsWith('monthly_') ? 'MONTHLY' : 'INSTANT');
    }
  });

  it('seeds retention policies as SEED (unreviewed, OPEN-R0-06)', async () => {
    const rows = await q<{ record_type: string; is_seed: boolean; legal_basis_ref: string | null }>(
      'SELECT record_type, is_seed, legal_basis_ref FROM ref.retention_policies',
    );
    expect(rows).toHaveLength(24);
    expect(rows.every((r) => r.is_seed && r.legal_basis_ref === null)).toBe(true);
    const nullPeriodBases = await q<{ retention_basis: string }>(
      `SELECT DISTINCT retention_basis FROM ref.retention_policies
        WHERE retention_period IS NULL ORDER BY retention_basis`,
    );
    expect(nullPeriodBases.map((r) => r.retention_basis)).toEqual([
      'EMPLOYMENT_DURATION',
      'PURPOSE_SERVED',
      'UNTIL_REPLACED',
    ]);
  });

  it('seeds the event registry (S03-C2a, 0014: 22 ACTIVE R0 v1 rows) and the D-03/D-04 draft seeds (upload purposes, templates)', async () => {
    const reg = await q<{ n: number; active: number }>(
      `SELECT count(*) AS n, count(*) FILTER (WHERE status = 'ACTIVE' AND since_release = 'R0' AND event_version = 1) AS active
         FROM ref.event_registry`,
    );
    expect([Number(reg[0]?.n), Number(reg[0]?.active)]).toEqual([22, 22]);
    // 0017/0018 (D-03/D-04/D-11) seed upload purposes and DRAFT notification templates; the data dictionary
    // stays empty until a module owns it.
    const dd = await q<{ n: number }>('SELECT count(*) AS n FROM ref.data_dictionary');
    expect(Number(dd[0]?.n)).toBe(0);
    const up = await q<{ code: string }>('SELECT code FROM ref.upload_purposes');
    expect(up.map((r) => r.code)).toContain('org.entity_document');
    const tpl = await q<{ n: number }>('SELECT count(*) AS n FROM ref.notification_templates');
    expect(Number(tpl[0]?.n)).toBeGreaterThan(0);
  });

  it('grants runtime roles SELECT and nothing else on every ref table', async () => {
    const rows = await q<{ role: string; t: string; sel: boolean; wr: boolean }>(
      `SELECT r.role, t.tablename AS t,
              has_table_privilege(r.role, 'ref.' || t.tablename, 'SELECT') AS sel,
              has_table_privilege(r.role, 'ref.' || t.tablename,
                                  'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') AS wr
         FROM unnest($1::text[]) AS r(role) CROSS JOIN pg_tables t
        WHERE t.schemaname = 'ref'`,
      [RUNTIME_ROLES],
    );
    expect(rows).toHaveLength(RUNTIME_ROLES.length * REF_TABLES.length);
    expect(rows.filter((r) => !r.sel || r.wr)).toEqual([]);
  });

  it.each(RUNTIME_ROLES)('%s can read ref and every write attempt fails', async (role) => {
    await withClient(c().url(role), async (r) => {
      const n = await r.query<{ n: string }>('SELECT count(*) AS n FROM ref.permissions');
      expect(Number(n.rows[0]?.n)).toBe(FROZEN_PERMISSIONS.length);
      for (const sql of [
        `INSERT INTO ref.modules VALUES ('ROGUE', 200, 'R0')`,
        `UPDATE ref.permissions SET step_up = false`,
        `DELETE FROM ref.sod_rules`,
        `TRUNCATE ref.quotas`,
      ]) {
        // 42501 = insufficient privilege; 25006 = the role's read-only default transaction (§6.2.1)
        const err = await r.query(sql).then(
          () => undefined,
          (e: { code?: string }) => e,
        );
        expect(['42501', '25006']).toContain(err?.code);
      }
    });
  });
});
