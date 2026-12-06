// Integration test (needs Docker): LLD-R0-TEST-020 — role hygiene after bootstrap + migrations.
// "No role has BYPASSRLS or superuser; app_rw has no control grants; platform_ro has no app grants."
// Settings are checked against R0 LLD §6.2.1 verbatim.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateUp } from '../src/migrate.js';
import { EMS_ROLES, startCluster, withClient, type TestCluster } from './support/cluster.js';

describe('LLD-R0-TEST-020 role hygiene', () => {
  let cluster: TestCluster | undefined;
  const c = (): TestCluster => {
    if (!cluster) throw new Error('cluster did not start');
    return cluster;
  };

  beforeAll(async () => {
    cluster = await startCluster();
    await migrateUp(cluster.url('migrator'));
  });
  afterAll(async () => {
    await cluster?.stop();
  });

  it('no EMS role is superuser, BYPASSRLS, CREATEROLE or CREATEDB, directly or by membership', async () => {
    await withClient(c().adminUrl, async (a) => {
      const r = await a.query<{ rolname: string; bad: boolean }>(
        `SELECT r.rolname,
                EXISTS (SELECT 1 FROM pg_roles g
                         WHERE pg_has_role(r.oid, g.oid, 'MEMBER')
                           AND (g.rolsuper OR g.rolbypassrls OR g.rolcreaterole OR g.rolcreatedb)) AS bad
           FROM pg_roles r WHERE r.rolname = ANY($1) ORDER BY r.rolname`,
        [EMS_ROLES],
      );
      expect(r.rows).toHaveLength(EMS_ROLES.length);
      expect(r.rows.filter((x) => x.bad)).toEqual([]);
    });
  });

  it('carries the §6.2.1 role settings', async () => {
    await withClient(c().adminUrl, async (a) => {
      const r = await a.query<{ rolname: string; config: string[] | null }>(
        `SELECT rolname, rolconfig AS config FROM pg_roles WHERE rolname = ANY($1)`,
        [EMS_ROLES],
      );
      const config = Object.fromEntries(
        r.rows.map((x) => [x.rolname, [...(x.config ?? [])].sort()]),
      );
      expect(config).toEqual({
        migrator: [],
        app_rw: [
          'idle_in_transaction_session_timeout=10s',
          'lock_timeout=3s',
          'statement_timeout=15s',
        ],
        control_rw: [
          'idle_in_transaction_session_timeout=10s',
          'lock_timeout=3s',
          'statement_timeout=15s',
        ],
        platform_ro: ['default_transaction_read_only=on', 'statement_timeout=15s'],
        analytics_ro: ['default_transaction_read_only=on', 'statement_timeout=15s'],
      });
    });
  });

  it('app_rw and analytics_ro have no access to control; platform_ro and control_rw none to app', async () => {
    await withClient(c().adminUrl, async (a) => {
      const r = await a.query<{ role: string; schema: string; usage: boolean; create: boolean }>(
        `SELECT role, schema, has_schema_privilege(role, schema, 'USAGE') AS usage,
                has_schema_privilege(role, schema, 'CREATE') AS create
           FROM unnest(ARRAY['app_rw','analytics_ro','platform_ro','control_rw']) role,
                unnest(ARRAY['app','control','ref']) schema ORDER BY role, schema`,
      );
      const usage = Object.fromEntries(r.rows.map((x) => [`${x.role}:${x.schema}`, x.usage]));
      expect(usage).toEqual({
        'analytics_ro:app': true,
        'analytics_ro:control': false,
        'analytics_ro:ref': true,
        'app_rw:app': true,
        'app_rw:control': false,
        'app_rw:ref': true,
        'control_rw:app': false,
        'control_rw:control': true,
        'control_rw:ref': true,
        'platform_ro:app': false,
        'platform_ro:control': true,
        'platform_ro:ref': true,
      });
      // Only migrator creates objects (DDL is CI/CD only).
      expect(r.rows.filter((x) => x.create)).toEqual([]);
    });
  });

  it('a new control table grants nothing to app_rw and a new app table nothing to platform_ro', async () => {
    await withClient(c().url('migrator'), async (m) => {
      await m.query('BEGIN');
      try {
        await m.query('CREATE TABLE control.t020_probe (id int PRIMARY KEY)');
        await m.query(
          'CREATE TABLE app.t020_probe (tenant_id uuid NOT NULL, id int NOT NULL, PRIMARY KEY (tenant_id, id))',
        );
        const r = await m.query<{ leaks: number }>(
          `SELECT count(*)::int AS leaks FROM information_schema.role_table_grants
            WHERE (table_schema = 'control' AND grantee IN ('app_rw', 'analytics_ro'))
               OR (table_schema = 'app' AND grantee IN ('platform_ro', 'control_rw'))
               OR (table_schema IN ('app', 'control') AND grantee = 'PUBLIC')`,
        );
        expect(r.rows[0]?.leaks).toBe(0);
      } finally {
        await m.query('ROLLBACK');
      }
    });
  });

  it('app_rw cannot create in the public schema', async () => {
    await withClient(c().url('app_rw'), async (a) => {
      const r = await a.query<{ pub: boolean }>(
        `SELECT has_schema_privilege('public', 'CREATE') AS pub`,
      );
      expect(r.rows[0]?.pub).toBe(false);
    });
  });
});
