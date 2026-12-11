// Integration test (needs Docker): S02-C1 — migration 0003, control plane core (R0 LLD §6.4 row 0003,
// §6.2.2 LLD-R0-DB-001..007, -020, -024, §6.5 capability matrix seed).
// `control` has no RLS by design (LLD-R0-ADR-002); its isolation is by ROLE, so the negative paths here
// are grant-level: exact per-role privilege matrix from the LLD GRANT lines, real write/read attempts
// with the runtime roles, and a mutation check proving the matrix assertion catches an injected grant.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateDown, migrateUp } from '../src/migrate.js';
import { startCluster, withClient, type EmsRole, type TestCluster } from './support/cluster.js';

const CONTROL_TABLES = [
  'approval_requests',
  'capability_matrix',
  'outbox_events',
  'platform_audit_events',
  'platform_audit_head',
  'platform_operators',
  'tenant_routing',
  'tenant_status_history',
  'tenants',
];

// Exactly the GRANT lines of R0 LLD §6.2.2 (role → table → privileges, sorted).
const EXPECTED_GRANTS: Record<string, Record<string, string>> = {
  control_rw: {
    approval_requests: 'INSERT,SELECT,UPDATE',
    capability_matrix: 'SELECT',
    outbox_events: 'DELETE,INSERT,SELECT,UPDATE',
    platform_audit_events: 'INSERT,SELECT',
    platform_audit_head: 'SELECT,UPDATE',
    platform_operators: 'INSERT,SELECT,UPDATE',
    tenant_routing: 'INSERT,SELECT,UPDATE',
    tenant_status_history: 'INSERT,SELECT',
    tenants: 'INSERT,SELECT,UPDATE',
  },
  platform_ro: Object.fromEntries(CONTROL_TABLES.map((t) => [t, 'SELECT'])),
};

// R0 LLD §6.5 seed table, matrix_version = 1 (TRIAL = ACTIVE column).
const SEED: Record<string, [string, string, string, string, string]> = {
  //                            ACTIVE/TRIAL  PAST_DUE  RESTRICTED  SECURITY_LOCK  OFFBOARDING
  SIGN_IN_READ: ['ALLOW', 'ALLOW', 'ALLOW', 'DENY', 'ADMINS_ONLY'],
  WRITE: ['ALLOW', 'ALLOW', 'DENY', 'DENY', 'DENY'],
  PAYSLIP_DOWNLOAD: ['ALLOW', 'ALLOW', 'ALLOW', 'DENY', 'ALLOW'],
  DATA_EXPORT: ['ALLOW', 'ALLOW', 'ALLOW', 'DENY', 'ALLOW'],
  PAYROLL_START: ['ALLOW', 'ALLOW', 'DENY', 'DENY', 'DENY'],
  PAYOUT_INFLIGHT: ['CONTINUE', 'CONTINUE', 'COMPLETES_OR_PARKS', 'PARKS', 'COMPLETES'],
  STATUTORY_DOWNLOAD: ['ALLOW', 'ALLOW', 'ALLOW', 'DENY', 'ALLOW'],
  OFFLINE_PUNCH_INGEST: ['ALLOW', 'ALLOW', 'QUARANTINE', 'QUARANTINE', 'DENY'],
  BOT_WEBHOOK_INBOUND: ['ALLOW', 'ALLOW', 'CANNED_200', 'CANNED_200', 'CANNED_200'],
  OUTBOUND_NOTIFY_NONCRITICAL: [
    'ALLOW',
    'ALLOW',
    'BILLING_SECURITY_ONLY',
    'DENY',
    'OFFBOARDING_ONLY',
  ],
};

const T1 = '00000000-0000-7000-8000-000000000001';
const T2 = '00000000-0000-7000-8000-000000000002';
const OP1 = '00000000-0000-7000-8000-0000000000a1';
const OP2 = '00000000-0000-7000-8000-0000000000a2';
const H32 = `'\\x${'00'.repeat(32)}'::bytea`;

describe('S02-C1 migration 0003: control plane core', () => {
  let cluster: TestCluster | undefined;
  const c = (): TestCluster => {
    if (!cluster) throw new Error('cluster did not start');
    return cluster;
  };
  const as = <T extends object>(role: EmsRole, sql: string, params: unknown[] = []) =>
    withClient(c().url(role), async (m) => (await m.query<T>(sql, params)).rows);
  const q = <T extends object>(sql: string, params: unknown[] = []) =>
    as<T>('migrator', sql, params);
  const sqlState = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
    } catch (e) {
      return String((e as { code?: string }).code);
    }
    return 'OK';
  };

  async function grantMatrix(): Promise<Record<string, Record<string, string>>> {
    const rows = await q<{ grantee: string; t: string; p: string }>(
      `SELECT grantee, table_name AS t, string_agg(privilege_type, ',' ORDER BY privilege_type) AS p
         FROM information_schema.role_table_grants
        WHERE table_schema = 'control' AND grantee <> 'migrator'
        GROUP BY grantee, table_name ORDER BY grantee, table_name`,
    );
    const out: Record<string, Record<string, string>> = {};
    for (const r of rows) (out[r.grantee] ??= {})[r.t] = r.p;
    return out;
  }

  beforeAll(async () => {
    cluster = await startCluster();
    // Pinned to 0003: this suite asserts the exact 0003 table set and grants; later control tables
    // (0006 tenant_keys, provisioning_jobs) are covered by crypto-tables.int.test.ts.
    await migrateUp(cluster.url('migrator'), { target: 3 });
  });
  afterAll(async () => {
    await cluster?.stop();
  });

  it('creates exactly the 9 control tables of §6.4 row 0003, without RLS (role-isolated by design)', async () => {
    const rows = await q<{ t: string; rls: boolean }>(
      `SELECT c.relname AS t, c.relrowsecurity AS rls FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'control' AND c.relkind IN ('r','p') ORDER BY c.relname`,
    );
    expect(rows.map((r) => r.t)).toEqual(CONTROL_TABLES);
    expect(rows.filter((r) => r.rls)).toEqual([]);
  });

  it('grants exactly the §6.2.2 privileges: nothing to app_rw / analytics_ro, no DELETE except outbox', async () => {
    expect(await grantMatrix()).toEqual(EXPECTED_GRANTS);
  });

  it('mutation check: an injected grant to app_rw is caught by the matrix assertion', async () => {
    await q('GRANT SELECT ON control.tenants TO app_rw');
    try {
      expect(await grantMatrix()).not.toEqual(EXPECTED_GRANTS);
      expect((await grantMatrix()).app_rw).toEqual({ tenants: 'SELECT' });
    } finally {
      await q('REVOKE SELECT ON control.tenants FROM app_rw');
    }
    expect(await grantMatrix()).toEqual(EXPECTED_GRANTS);
  });

  it('runtime roles: app_rw / analytics_ro cannot read control; platform_ro cannot write', async () => {
    for (const role of ['app_rw', 'analytics_ro'] as const)
      for (const t of CONTROL_TABLES)
        expect(
          `${role}:${t}:${await sqlState(as(role, `SELECT 1 FROM control.${t} LIMIT 1`))}`,
        ).toBe(`${role}:${t}:42501`);
    // platform_ro: read-only by role setting (§6.2.1, 25006) AND without write privilege (42501).
    const insertTenant = `INSERT INTO control.tenants (id, slug, legal_name) VALUES ('${T1}','abc','A')`;
    expect(await sqlState(as('platform_ro', insertTenant))).toBe('25006');
    expect(
      await sqlState(
        withClient(c().url('platform_ro'), async (m) => {
          await m.query('BEGIN READ WRITE');
          try {
            await m.query(insertTenant);
          } finally {
            await m.query('ROLLBACK');
          }
        }),
      ),
    ).toBe('42501');
  });

  it('control_rw: append-only history and audit, seed-only matrix, no tenant DELETE', async () => {
    await as(
      'control_rw',
      `INSERT INTO control.tenants (id, slug, legal_name) VALUES ($1,'acme','Acme')`,
      [T1],
    );
    await as(
      'control_rw',
      `INSERT INTO control.tenant_status_history
         (id, tenant_id, from_status, to_status, status_version, transition_id, reason, actor_type, actor_id)
       VALUES ($1, $2, 'PROVISIONED', 'TRIAL', 2, 'TL-01', 'activate', 'PLATFORM_OPERATOR', 'op')`,
      [OP1, T1],
    );
    const denied = {
      historyUpdate: `UPDATE control.tenant_status_history SET reason = 'xyz'`,
      historyDelete: `DELETE FROM control.tenant_status_history`,
      auditUpdate: `UPDATE control.platform_audit_events SET action = 'x'`,
      auditDelete: `DELETE FROM control.platform_audit_events`,
      matrixInsert: `INSERT INTO control.capability_matrix VALUES ('PROVISIONED','WRITE','ALLOW',1)`,
      matrixUpdate: `UPDATE control.capability_matrix SET mode = 'ALLOW'`,
      tenantDelete: `DELETE FROM control.tenants`,
      headInsert: `INSERT INTO control.platform_audit_head (id, last_seq, last_hash) VALUES (1, 0, ${H32})`,
    };
    for (const [name, sql] of Object.entries(denied))
      expect(`${name}:${await sqlState(as('control_rw', sql))}`).toBe(`${name}:42501`);
  });

  it('seeds the capability matrix exactly as §6.5 (60 rows, v1; PROVISIONED/ARCHIVED/PURGED deny by absence)', async () => {
    const rows = await q<{
      state: string;
      capability: string;
      mode: string;
      matrix_version: number;
    }>('SELECT state, capability, mode, matrix_version FROM control.capability_matrix');
    expect(rows).toHaveLength(60);
    expect(new Set(rows.map((r) => r.matrix_version))).toEqual(new Set([1]));
    const cols = ['ACTIVE', 'PAST_DUE', 'RESTRICTED', 'SECURITY_LOCK', 'OFFBOARDING'];
    const got = Object.fromEntries(rows.map((r) => [`${r.state}/${r.capability}`, r.mode]));
    const want: Record<string, string> = {};
    for (const [cap, modes] of Object.entries(SEED)) {
      cols.forEach((s, i) => (want[`${s}/${cap}`] = modes[i]!));
      want[`TRIAL/${cap}`] = modes[0];
    }
    expect(got).toEqual(want);
    expect(rows.filter((r) => ['PROVISIONED', 'ARCHIVED', 'PURGED'].includes(r.state))).toEqual([]);
  });

  it('enforces the §6.2.2 CHECK / UNIQUE constraints', async () => {
    const bad: Record<string, string> = {
      slug: `INSERT INTO control.tenants (id, slug, legal_name) VALUES ('${T2}','A!','x')`,
      lockWithoutPrior: `INSERT INTO control.tenants (id, slug, legal_name, status) VALUES ('${T2}','beta','x','SECURITY_LOCK')`,
      priorWithoutLock: `INSERT INTO control.tenants (id, slug, legal_name, status_before_lock) VALUES ('${T2}','beta','x','ACTIVE')`,
      verifiedHalf: `INSERT INTO control.tenants (id, slug, legal_name, verified_entity_type) VALUES ('${T2}','beta','x','PAN')`,
      planTier: `INSERT INTO control.tenants (id, slug, legal_name, plan_tier) VALUES ('${T2}','beta','x','GOLD')`,
      transitionId: `INSERT INTO control.tenant_status_history (id, tenant_id, from_status, to_status, status_version, transition_id, reason, actor_type, actor_id) VALUES ('${T2}','${T1}','A','B',3,'TL-1','why','SCHEDULER','s')`,
      historyVersionDup: `INSERT INTO control.tenant_status_history (id, tenant_id, from_status, to_status, status_version, transition_id, reason, actor_type, actor_id) VALUES ('${T2}','${T1}','A','B',2,'TL-02','why','SCHEDULER','s')`,
      twoPerson: `INSERT INTO control.approval_requests (id, action_type, target_tenant_id, reason, requested_by, decided_by, decided_at, expires_at) VALUES ('${T2}','TENANT_SECURITY_LOCK','${T1}','r','${OP1}','${OP1}',now(),now())`,
      decidedPair: `INSERT INTO control.approval_requests (id, action_type, target_tenant_id, reason, requested_by, decided_by, expires_at) VALUES ('${T2}','TENANT_SECURITY_LOCK','${T1}','r','${OP1}','${OP2}',now())`,
      operatorRole: `INSERT INTO control.platform_operators (id, idp_subject, display_name, roles) VALUES ('${OP2}','s2','x',ARRAY['ROOT'])`,
      operatorNoRole: `INSERT INTO control.platform_operators (id, idp_subject, display_name, roles) VALUES ('${OP2}','s2','x','{}')`,
      headId: `INSERT INTO control.platform_audit_head (id, last_seq, last_hash) VALUES (2, 0, ${H32})`,
      auditHash: `INSERT INTO control.platform_audit_events (seq, actor_type, actor_id, action, resource_type, resource_id, correlation_id, prev_hash, hash) VALUES (1,'SYSTEM','s','a','t','r','c','\\x00'::bytea, ${H32})`,
      routingFk: `INSERT INTO control.tenant_routing (tenant_id, storage_config_id) VALUES ('${T2}','${T2}')`,
      matrixMode: `INSERT INTO control.capability_matrix VALUES ('PROVISIONED','WRITE','MAYBE',1)`,
    };
    const results: Record<string, string> = {};
    for (const [name, sql] of Object.entries(bad)) results[name] = await sqlState(q(sql));
    expect(results).toEqual({
      slug: '23514',
      lockWithoutPrior: '23514',
      priorWithoutLock: '23514',
      verifiedHalf: '23514',
      planTier: '23514',
      transitionId: '23514',
      historyVersionDup: '23505',
      twoPerson: '23514',
      decidedPair: '23514',
      operatorRole: '23514',
      operatorNoRole: '23514',
      headId: '23514',
      auditHash: '23514',
      routingFk: '23503',
      matrixMode: '23514',
    });
    // one tenant per verified entity, except PURGED (§6.2.2 partial unique index)
    await q(`INSERT INTO control.tenants (id, slug, legal_name, verified_entity_type, verified_entity_ref)
             VALUES ('${T2}','beta','B','PAN','ABCDE1234F')`);
    expect(
      await sqlState(
        q(`INSERT INTO control.tenants (id, slug, legal_name, verified_entity_type, verified_entity_ref)
           VALUES ('00000000-0000-7000-8000-000000000003','gamma','G','PAN','ABCDE1234F')`),
      ),
    ).toBe('23505');
  });

  it('rolls back to 0002 and re-applies cleanly (repeatable)', async () => {
    await migrateDown(c().url('migrator'), { target: 2 });
    expect(await q(`SELECT 1 FROM pg_tables WHERE schemaname = 'control'`)).toEqual([]);
    await migrateUp(c().url('migrator'), { target: 3 });
    expect((await grantMatrix()).control_rw).toEqual(EXPECTED_GRANTS.control_rw);
    expect(await q('SELECT 1 FROM control.capability_matrix')).toHaveLength(60);
  });
});
