// Integration test (needs Docker): migration 0019 app.sso_config (D-candidate for API-013 PUT /identity/sso; R0 LLD §6.3
// tenant_isolation template). Security proof runs as the RUNTIME role app_rw through the transaction-local tenant
// context: own row, cross-tenant SELECT / UPDATE / INSERT-spoof / re-point, no-context deny, exact grant matrix,
// constraint SQLSTATEs, policy-mutation check and a down+up round trip.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateDown, migrateUp } from '../src/migrate.js';
import { startCluster, withClient, type EmsRole, type TestCluster } from './support/cluster.js';
import { withTenantContext } from './support/tenant-context.js';

const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';
const POLICY = '(tenant_id = app.current_tenant())';

const insertSql = (t: string) =>
  `INSERT INTO app.sso_config (tenant_id, saml_metadata_url, enforce_sso, mfa_required)
   VALUES ('${t}', 'https://idp.example.test/${t.slice(-1)}.xml', true, false)`;

describe('migration 0019: app.sso_config', () => {
  let cluster: TestCluster | undefined;
  let pool: pg.Pool;
  const c = (): TestCluster => {
    if (!cluster) throw new Error('cluster did not start');
    return cluster;
  };
  const as = <T extends object>(role: EmsRole, sql: string, params: unknown[] = []) =>
    withClient(c().url(role), async (m) => (await m.query<T>(sql, params)).rows);
  const q = <T extends object>(sql: string, params: unknown[] = []) =>
    as<T>('migrator', sql, params);
  const inTenant = <T>(t: string, fn: (cl: pg.PoolClient) => Promise<T>) =>
    withTenantContext(pool, t, fn);
  const sqlState = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
    } catch (e) {
      return String((e as { code?: string }).code);
    }
    return 'OK';
  };
  const grantMatrix = async (): Promise<Record<string, string>> => {
    const rows = await q<{ grantee: string; p: string }>(
      `SELECT grantee, string_agg(privilege_type, ',' ORDER BY privilege_type) AS p
         FROM information_schema.role_table_grants
        WHERE table_schema = 'app' AND table_name = 'sso_config' AND grantee <> 'migrator'
        GROUP BY grantee ORDER BY grantee`,
    );
    return Object.fromEntries(rows.map((r) => [r.grantee, r.p]));
  };

  beforeAll(async () => {
    cluster = await startCluster();
    await migrateUp(cluster.url('migrator'), { target: 19 });
    pool = new pg.Pool({ connectionString: cluster.url('app_rw'), max: 4 });
    await q(
      `INSERT INTO control.tenants (id, slug, legal_name) VALUES ($1,'acme','Acme'), ($2,'beta','Beta')`,
      [A, B],
    );
    for (const t of [A, B]) await inTenant(t, (cl) => cl.query(insertSql(t)));
  });
  afterAll(async () => {
    if (pool && !pool.ended) await pool.end();
    await cluster?.stop();
  });

  it('applies 0019 after 0018 (contiguous runner)', async () => {
    const applied = await q<{ version: number }>(
      'SELECT version FROM ems_migrations.applied ORDER BY version',
    );
    expect(applied.map((r) => Number(r.version))).toEqual(
      Array.from({ length: 19 }, (_, i) => i + 1),
    );
  });

  it('is an app table (not control): ENABLE + FORCE RLS and exactly the tenant_isolation policy', async () => {
    expect(
      await q(`SELECT 1 FROM pg_tables WHERE schemaname = 'control' AND tablename = 'sso_config'`),
    ).toEqual([]);
    const rows = await q(
      `SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS force, p.polname AS pol,
              pg_get_expr(p.polqual, p.polrelid) AS qual, pg_get_expr(p.polwithcheck, p.polrelid) AS chk
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_policy p ON p.polrelid = c.oid
        WHERE n.nspname = 'app' AND c.relname = 'sso_config'`,
    );
    expect(rows).toEqual([
      { rls: true, force: true, pol: 'tenant_isolation', qual: POLICY, chk: POLICY },
    ]);
  });

  it('grants exactly SELECT, INSERT, UPDATE to app_rw and nothing else to any role', async () => {
    expect(await grantMatrix()).toEqual({ app_rw: 'INSERT,SELECT,UPDATE' });
    for (const role of ['control_rw', 'platform_ro', 'analytics_ro'] as const)
      expect(`${role}:${await sqlState(as(role, 'SELECT 1 FROM app.sso_config'))}`).toBe(
        `${role}:42501`,
      );
  });

  it('Tenant A sees exactly its own row', async () => {
    const rows = await inTenant(
      A,
      async (cl) => (await cl.query(`SELECT tenant_id, version FROM app.sso_config`)).rows,
    );
    expect(rows).toEqual([{ tenant_id: A, version: 1 }]);
  });

  it("Tenant A cannot SELECT Tenant B's row, even filtering by B explicitly", async () => {
    const n = await inTenant(
      A,
      async (cl) =>
        (await cl.query(`SELECT count(*)::int AS n FROM app.sso_config WHERE tenant_id = $1`, [B]))
          .rows[0].n,
    );
    expect(n).toBe(0);
  });

  it("Tenant A cannot UPDATE Tenant B's row (0 rows); DELETE is not granted (42501)", async () => {
    const r = await inTenant(A, (cl) =>
      cl.query(`UPDATE app.sso_config SET version = version + 1 WHERE tenant_id = $1`, [B]),
    );
    expect(r.rowCount).toBe(0);
    expect(
      await sqlState(
        inTenant(A, (cl) => cl.query(`DELETE FROM app.sso_config WHERE tenant_id = $1`, [B])),
      ),
    ).toBe('42501');
    expect(
      await inTenant(B, async (cl) => (await cl.query(`SELECT version FROM app.sso_config`)).rows),
    ).toEqual([{ version: 1 }]);
  });

  it("Tenant A cannot INSERT a row carrying Tenant B's tenant_id (WITH CHECK, 42501)", async () => {
    expect(await sqlState(inTenant(A, (cl) => cl.query(insertSql(B))))).toBe('42501');
  });

  it('Tenant A cannot re-point its own row to Tenant B (42501)', async () => {
    expect(
      await sqlState(
        inTenant(A, (cl) => cl.query(`UPDATE app.sso_config SET tenant_id = $1`, [B])),
      ),
    ).toBe('42501');
  });

  it('Tenant A can update its own row', async () => {
    const r = await inTenant(A, (cl) =>
      cl.query(`UPDATE app.sso_config SET mfa_required = true, version = version + 1`),
    );
    expect(r.rowCount).toBe(1);
    await inTenant(A, (cl) =>
      cl.query(`UPDATE app.sso_config SET mfa_required = false, version = 1`),
    );
  });

  it('without a tenant context nothing is visible and nothing can be written', async () => {
    const visible = await withClient(c().url('app_rw'), async (m) =>
      Number((await m.query(`SELECT count(*) AS n FROM app.sso_config`)).rows[0].n),
    );
    expect(visible).toBe(0);
    expect(await sqlState(withClient(c().url('app_rw'), (m) => m.query(insertSql(A))))).toBe(
      '42501',
    );
  });

  it('enforces PK and NOT NULL constraints with exact SQLSTATEs', async () => {
    const got = {
      pkDuplicate: await sqlState(inTenant(A, (cl) => cl.query(insertSql(A)))),
      enforceNull: await sqlState(
        inTenant(B, (cl) =>
          cl.query(
            `INSERT INTO app.sso_config (tenant_id, enforce_sso, mfa_required) VALUES ('${B}', NULL, false)`,
          ),
        ),
      ),
      mfaNull: await sqlState(
        inTenant(B, (cl) =>
          cl.query(
            `INSERT INTO app.sso_config (tenant_id, enforce_sso, mfa_required) VALUES ('${B}', false, NULL)`,
          ),
        ),
      ),
      versionNull: await sqlState(
        inTenant(A, (cl) => cl.query(`UPDATE app.sso_config SET version = NULL`)),
      ),
    };
    expect(got).toEqual({
      pkDuplicate: '23505',
      enforceNull: '23502',
      mfaNull: '23502',
      versionNull: '23502',
    });
  });

  it('mutation check: with the policy weakened to USING (true) the cross-tenant SELECT assertion fails', async () => {
    const crossCount = () =>
      inTenant(
        A,
        async (cl) =>
          (
            await cl.query(`SELECT count(*)::int AS n FROM app.sso_config WHERE tenant_id = $1`, [
              B,
            ])
          ).rows[0].n,
      );
    expect(await crossCount()).toBe(0);
    await q(`ALTER POLICY tenant_isolation ON app.sso_config USING (true)`);
    try {
      expect(await crossCount()).toBeGreaterThan(0);
    } finally {
      await q(
        `ALTER POLICY tenant_isolation ON app.sso_config USING (tenant_id = app.current_tenant())`,
      );
    }
    expect(await crossCount()).toBe(0);
  });

  it('rolls back to 0018 and re-applies cleanly (repeatable)', async () => {
    await pool.end();
    await migrateDown(c().url('migrator'), { target: 18 });
    expect(
      await q(`SELECT 1 FROM pg_tables WHERE schemaname = 'app' AND tablename = 'sso_config'`),
    ).toEqual([]);
    // 0018 objects are untouched by the 0019 rollback.
    expect(
      await q(`SELECT 1 FROM pg_tables WHERE schemaname = 'app' AND tablename = 'persons'`),
    ).toHaveLength(1);
    await migrateUp(c().url('migrator'), { target: 19 });
    expect(await grantMatrix()).toEqual({ app_rw: 'INSERT,SELECT,UPDATE' });
  });
});
