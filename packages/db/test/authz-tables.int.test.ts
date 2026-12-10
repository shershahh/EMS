// Integration test (needs Docker): S08-C1 — migration 0009 roles, role permissions, role assignments,
// scim group mappings (R0 LLD §6.4 row 0009; §6.2 LLD-R0-DB-028, -029, -030, -011). All four are app
// tables: the security proof runs as the RUNTIME role app_rw (and analytics_ro where granted) through
// the transaction-local tenant context (§5.4.1 / §6.3), never as owner: own rows, cross-tenant
// SELECT / UPDATE / DELETE / INSERT-spoof / re-point, no-context deny, composite-FK tenant binding,
// the SoD no-self-grant CHECK, the effective-dated EXCLUDE, and a policy-mutation check.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateDown, migrateUp } from '../src/migrate.js';
import { startCluster, withClient, type EmsRole, type TestCluster } from './support/cluster.js';
import { withTenantContext } from './support/tenant-context.js';

const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';
const POLICY = '(tenant_id = app.current_tenant())';
const UNIT = '00000000-0000-7000-8000-0000000000c1';
const bidx = (hexByte: string) => `'\\x${hexByte.repeat(32)}'::bytea`;

// Insert order matters (permissions, assignments and SCIM mappings reference roles).
const APP_TABLES = [
  'roles',
  'role_permissions',
  'role_assignments',
  'scim_group_mappings',
] as const;
type AppTable = (typeof APP_TABLES)[number];
const SORTED = [...APP_TABLES].sort();

describe('S08-C1 migration 0009: roles, role permissions, role assignments, scim group mappings', () => {
  let cluster: TestCluster | undefined;
  let pool: pg.Pool;
  let analyticsPool: pg.Pool;
  let PERM = '';
  let PERM2 = '';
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
  const idFor = (t: string, n: number) => `${t.slice(0, -4)}${String(n).padStart(4, '0')}`;
  const R1 = (t: string) => idFor(t, 1); // seeded role, user account

  const insertSql: Record<AppTable, (t: string, id: string) => string> = {
    roles: (t, id) =>
      `INSERT INTO app.roles (tenant_id, id, code, name) VALUES ('${t}', '${id}', 'R_${id.slice(-4)}', 'Role')`,
    role_permissions: (t, id) =>
      `INSERT INTO app.role_permissions (tenant_id, role_id, permission_key) VALUES ('${t}', '${id}', '${PERM}')`,
    role_assignments: (t, id) =>
      `INSERT INTO app.role_assignments (tenant_id, id, user_account_id, role_id, scope_type,
         effective_from, granted_by, source)
       VALUES ('${t}', '${id}', '${R1(t)}', '${R1(t)}', 'TENANT', '2026-01-01', 'SYSTEM', 'PROVISIONING')`,
    scim_group_mappings: (t, id) =>
      `INSERT INTO app.scim_group_mappings (tenant_id, id, scim_group_id, display_name, role_id, scope_type)
       VALUES ('${t}', '${id}', 'grp-${id.slice(-4)}', 'Group', '${R1(t)}', 'TENANT')`,
  };
  // UPDATE where app_rw holds it (§6.2 GRANT lines); role_permissions has no UPDATE grant.
  const updateSql: Partial<Record<AppTable, string>> = {
    roles: `UPDATE app.roles SET version = version + 1`,
    role_assignments: `UPDATE app.role_assignments SET version = version + 1`,
    scim_group_mappings: `UPDATE app.scim_group_mappings SET version = version + 1`,
  };
  const deleteGranted: Record<AppTable, boolean> = {
    roles: false,
    role_permissions: true,
    role_assignments: false,
    scim_group_mappings: true,
  };

  async function grantMatrix(): Promise<Record<string, Record<string, string>>> {
    const rows = await q<{ grantee: string; t: string; p: string }>(
      `SELECT grantee, table_name AS t, string_agg(privilege_type, ',' ORDER BY privilege_type) AS p
         FROM information_schema.role_table_grants
        WHERE table_schema = 'app' AND grantee <> 'migrator' AND table_name = ANY($1)
        GROUP BY grantee, table_name ORDER BY grantee, table_name`,
      [SORTED],
    );
    const out: Record<string, Record<string, string>> = {};
    for (const r of rows) (out[r.grantee] ??= {})[r.t] = r.p;
    return out;
  }

  beforeAll(async () => {
    cluster = await startCluster();
    // Pinned to 0009: this suite asserts the exact 0009 version list; 0010 tables are covered by
    // org-tables.int.test.ts.
    await migrateUp(cluster.url('migrator'), { target: 9 });
    pool = new pg.Pool({ connectionString: cluster.url('app_rw'), max: 4 });
    analyticsPool = new pg.Pool({ connectionString: cluster.url('analytics_ro'), max: 2 });
    const perms = await q<{ key: string }>('SELECT key FROM ref.permissions ORDER BY key LIMIT 2');
    PERM = perms[0]!.key;
    PERM2 = perms[1]!.key;
    for (const t of [A, B]) {
      await inTenant(t, (cl) =>
        cl.query(
          `INSERT INTO app.user_accounts (tenant_id, id, login_email_bidx, bidx_key_version, source)
           VALUES ($1, $2, ${bidx('01')}, 1, 'INVITE')`,
          [t, R1(t)],
        ),
      );
      for (const table of APP_TABLES)
        await inTenant(t, (cl) => cl.query(insertSql[table](t, R1(t))));
    }
  });
  afterAll(async () => {
    if (pool && !pool.ended) await pool.end();
    if (analyticsPool && !analyticsPool.ended) await analyticsPool.end();
    await cluster?.stop();
  });

  it('applies 0009 after 0008 (contiguous runner)', async () => {
    const applied = await q<{ version: number }>(
      'SELECT version FROM ems_migrations.applied ORDER BY version',
    );
    expect(applied.map((r) => Number(r.version))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('migration seeds no tenant roles (system-role copies are provisioning step PV-04)', async () => {
    // Only the rows this suite wrote exist; the migration itself wrote none.
    expect(await q(`SELECT count(*)::int AS n FROM app.roles WHERE is_system`)).toEqual([{ n: 0 }]);
  });

  it('each table: ENABLE + FORCE RLS and exactly the tenant_isolation template policy', async () => {
    const rows = await q<{
      t: string;
      rls: boolean;
      force: boolean;
      pol: string;
      qual: string;
      chk: string;
    }>(
      `SELECT c.relname AS t, c.relrowsecurity AS rls, c.relforcerowsecurity AS force,
              p.polname AS pol, pg_get_expr(p.polqual, p.polrelid) AS qual,
              pg_get_expr(p.polwithcheck, p.polrelid) AS chk
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_policy p ON p.polrelid = c.oid
        WHERE n.nspname = 'app' AND c.relname = ANY($1) ORDER BY c.relname`,
      [SORTED],
    );
    expect(rows).toEqual(
      SORTED.map((t) => ({
        t,
        rls: true,
        force: true,
        pol: 'tenant_isolation',
        qual: POLICY,
        chk: POLICY,
      })),
    );
  });

  it('grants exactly the §6.2 privileges to app_rw / analytics_ro and nothing to control roles', async () => {
    expect(await grantMatrix()).toEqual({
      analytics_ro: { role_assignments: 'SELECT', role_permissions: 'SELECT', roles: 'SELECT' },
      app_rw: {
        role_assignments: 'INSERT,SELECT,UPDATE',
        role_permissions: 'DELETE,INSERT,SELECT',
        roles: 'INSERT,SELECT,UPDATE',
        scim_group_mappings: 'DELETE,INSERT,SELECT,UPDATE',
      },
    });
    for (const role of ['control_rw', 'platform_ro'] as const)
      for (const t of APP_TABLES)
        expect(`${role}:${t}:${await sqlState(as(role, `SELECT 1 FROM app.${t}`))}`).toBe(
          `${role}:${t}:42501`,
        );
    expect(
      await sqlState(
        withTenantContext(analyticsPool, A, (cl) =>
          cl.query(`SELECT 1 FROM app.scim_group_mappings`),
        ),
      ),
    ).toBe('42501');
  });

  describe.each(APP_TABLES)('app.%s tenant isolation as app_rw', (table) => {
    it('Tenant A sees exactly its own rows', async () => {
      const rows = await inTenant(
        A,
        async (cl) => (await cl.query(`SELECT tenant_id FROM app.${table}`)).rows,
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r: { tenant_id: string }) => r.tenant_id === A)).toBe(true);
    });

    it("Tenant A cannot SELECT Tenant B's rows, even filtering by B explicitly", async () => {
      const n = await inTenant(
        A,
        async (cl) =>
          (await cl.query(`SELECT count(*)::int AS n FROM app.${table} WHERE tenant_id = $1`, [B]))
            .rows[0].n,
      );
      expect(n).toBe(0);
    });

    it("Tenant A cannot UPDATE or DELETE Tenant B's rows", async () => {
      const upd = updateSql[table];
      if (upd) {
        const r = await inTenant(A, (cl) => cl.query(`${upd} WHERE tenant_id = $1`, [B]));
        expect(r.rowCount).toBe(0);
      } else {
        expect(
          await sqlState(
            inTenant(A, (cl) => cl.query(`UPDATE app.${table} SET permission_key = $1`, [PERM2])),
          ),
        ).toBe('42501');
      }
      const del = inTenant(A, (cl) =>
        cl.query(`DELETE FROM app.${table} WHERE tenant_id = $1`, [B]),
      );
      if (deleteGranted[table]) expect((await del).rowCount).toBe(0);
      else expect(await sqlState(del)).toBe('42501');
      const stillThere = await inTenant(
        B,
        async (cl) => (await cl.query(`SELECT count(*)::int AS n FROM app.${table}`)).rows[0].n,
      );
      expect(stillThere).toBeGreaterThan(0);
    });

    it("Tenant A cannot INSERT a row carrying Tenant B's tenant_id (WITH CHECK, 42501)", async () => {
      expect(await sqlState(inTenant(A, (cl) => cl.query(insertSql[table](B, idFor(B, 77)))))).toBe(
        '42501',
      );
    });

    it('Tenant A cannot re-point its own row to Tenant B (42501)', async () => {
      expect(
        await sqlState(
          inTenant(A, (cl) => cl.query(`UPDATE app.${table} SET tenant_id = $1`, [B])),
        ),
      ).toBe('42501');
    });

    it('without a tenant context nothing is visible and nothing can be written', async () => {
      const visible = await withClient(c().url('app_rw'), async (m) =>
        Number((await m.query(`SELECT count(*) AS n FROM app.${table}`)).rows[0].n),
      );
      expect(visible).toBe(0);
      expect(
        await sqlState(
          withClient(c().url('app_rw'), (m) => m.query(insertSql[table](A, idFor(A, 88)))),
        ),
      ).toBe('42501');
    });
  });

  it('composite FKs bind permissions, assignments and SCIM mappings to a role of the SAME tenant', async () => {
    const onlyB = idFor(B, 5); // same uuid text as idFor(A, 5), which A never creates
    await inTenant(B, (cl) => cl.query(insertSql.roles(B, onlyB)));
    const got: Record<string, string> = {};
    got.permission = await sqlState(
      inTenant(A, (cl) =>
        cl.query(
          `INSERT INTO app.role_permissions (tenant_id, role_id, permission_key) VALUES ($1, $2, $3)`,
          [A, onlyB, PERM],
        ),
      ),
    );
    got.assignment = await sqlState(
      inTenant(A, (cl) =>
        cl.query(
          `INSERT INTO app.role_assignments (tenant_id, id, user_account_id, role_id, scope_type,
             effective_from, granted_by, source)
           VALUES ($1, $2, $3, $4, 'TENANT', '2026-01-01', 'SYSTEM', 'ADMIN')`,
          [A, idFor(A, 6), R1(A), onlyB],
        ),
      ),
    );
    got.scim = await sqlState(
      inTenant(A, (cl) =>
        cl.query(
          `INSERT INTO app.scim_group_mappings (tenant_id, id, scim_group_id, display_name, role_id, scope_type)
           VALUES ($1, $2, 'grp-b5', 'G', $3, 'TENANT')`,
          [A, idFor(A, 7), onlyB],
        ),
      ),
    );
    expect(got).toEqual({ permission: '23503', assignment: '23503', scim: '23503' });
  });

  it('analytics_ro reads roles / permissions / assignments only inside a tenant context and cannot write', async () => {
    for (const t of ['roles', 'role_permissions', 'role_assignments']) {
      const rows = await withTenantContext(
        analyticsPool,
        A,
        async (cl) => (await cl.query(`SELECT tenant_id FROM app.${t}`)).rows,
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r: { tenant_id: string }) => r.tenant_id === A)).toBe(true);
      expect(
        await as<{ n: number }>('analytics_ro', `SELECT count(*)::int AS n FROM app.${t}`),
      ).toEqual([{ n: 0 }]);
    }
    expect(
      await sqlState(
        withTenantContext(analyticsPool, A, (cl) => cl.query(insertSql.roles(A, idFor(A, 90)))),
      ),
    ).toBe('25006');
  });

  it('mutation check: with the policy weakened to USING (true) the cross-tenant SELECT assertion fails', async () => {
    const crossCount = () =>
      inTenant(
        A,
        async (cl) =>
          (
            await cl.query(
              `SELECT count(*)::int AS n FROM app.role_assignments WHERE tenant_id = $1`,
              [B],
            )
          ).rows[0].n,
      );
    expect(await crossCount()).toBe(0);
    await q(`ALTER POLICY tenant_isolation ON app.role_assignments USING (true)`);
    try {
      expect(await crossCount()).toBeGreaterThan(0); // the isolation test would now catch the leak
    } finally {
      await q(
        `ALTER POLICY tenant_isolation ON app.role_assignments USING (tenant_id = app.current_tenant())`,
      );
    }
    expect(await crossCount()).toBe(0);
    const [p] = await q<{ qual: string }>(
      `SELECT pg_get_expr(polqual, polrelid) AS qual FROM pg_policy
        WHERE polrelid = 'app.role_assignments'::regclass AND polname = 'tenant_isolation'`,
    );
    expect(p?.qual).toBe(POLICY);
  });

  it('enforces the §6.2 CHECK / PK / UNIQUE / FK / EXCLUDE constraints (incl. SoD no self-grant)', async () => {
    const id = (n: number) => idFor(A, n);
    const role = (rid: string, code: string, status = 'ACTIVE') =>
      `INSERT INTO app.roles (tenant_id, id, code, name, status) VALUES ('${A}', '${rid}', '${code}', 'R', '${status}')`;
    const perm = (rid: string, key: string) =>
      `INSERT INTO app.role_permissions (tenant_id, role_id, permission_key) VALUES ('${A}', '${rid}', '${key}')`;
    const ra = (
      rid: string,
      o: Partial<Record<'scope' | 'from' | 'to' | 'by' | 'source' | 'user' | 'role', string>> = {},
    ) =>
      `INSERT INTO app.role_assignments (tenant_id, id, user_account_id, role_id, scope_type, scope_id,
         effective_from, effective_to, granted_by, source)
       VALUES ('${A}', '${rid}', ${o.user ?? `'${R1(A)}'`}, ${o.role ?? `'${R1(A)}'`},
         ${o.scope ?? `'TENANT', NULL`}, ${o.from ?? `'2026-06-01'`}, ${o.to ?? 'NULL'},
         ${o.by ?? `'SYSTEM'`}, ${o.source ?? `'ADMIN'`})`;
    const scim = (sid: string, group: string, roleId = R1(A)) =>
      `INSERT INTO app.scim_group_mappings (tenant_id, id, scim_group_id, display_name, role_id, scope_type)
       VALUES ('${A}', '${sid}', '${group}', 'G', '${roleId}', 'TENANT')`;
    const bad: Record<string, string> = {
      roleCodeLower: role(id(20), 'admin'),
      roleCodeShort: role(id(21), 'A'),
      roleStatus: role(id(22), 'R_X22', 'DELETED'),
      roleCodeDuplicate: role(id(23), 'R_0001'),
      rolePkDuplicate: role(R1(A), 'R_X24'),
      permUnknownKey: perm(R1(A), 'no.such.permission'),
      permUnknownRole: perm(id(99), PERM),
      permDuplicate: perm(R1(A), PERM),
      raScopeType: ra(id(30), { scope: `'REGION', NULL` }),
      raTenantWithScopeId: ra(id(31), { scope: `'TENANT', '${UNIT}'` }),
      raOrgUnitWithoutScopeId: ra(id(32), { scope: `'ORG_UNIT', NULL` }),
      raSelfWithScopeId: ra(id(33), { scope: `'SELF', '${UNIT}'` }),
      raRangeInverted: ra(id(34), {
        scope: `'ORG_UNIT', '${UNIT}'`,
        from: `'2026-03-01'`,
        to: `'2026-02-01'`,
      }),
      raSelfGrant: ra(id(35), { scope: `'ORG_UNIT', '${UNIT}'`, by: `'${R1(A)}'` }),
      raSource: ra(id(36), { scope: `'ORG_UNIT', '${UNIT}'`, source: `'MANUAL'` }),
      raOverlap: ra(id(37)), // overlaps the seeded open-ended TENANT assignment from 2026-01-01
      raUnknownUser: ra(id(38), { user: `'${id(98)}'` }),
      raUnknownRole: ra(id(39), { role: `'${id(97)}'` }),
      raPkDuplicate: ra(R1(A), { scope: `'ORG_UNIT', '${UNIT}'` }),
      scimGroupDuplicate: scim(id(40), 'grp-0001'),
      scimUnknownRole: scim(id(41), 'grp-x41', id(96)),
      scimPkDuplicate: scim(R1(A), 'grp-x42'),
    };
    const got: Record<string, string> = {};
    for (const [name, sql] of Object.entries(bad))
      got[name] = await sqlState(inTenant(A, (cl) => cl.query(sql)));
    expect(got).toEqual({
      roleCodeLower: '23514',
      roleCodeShort: '23514',
      roleStatus: '23514',
      roleCodeDuplicate: '23505',
      rolePkDuplicate: '23505',
      permUnknownKey: '23503',
      permUnknownRole: '23503',
      permDuplicate: '23505',
      raScopeType: '23514',
      raTenantWithScopeId: '23514',
      raOrgUnitWithoutScopeId: '23514',
      raSelfWithScopeId: '23514',
      raRangeInverted: '23514',
      raSelfGrant: '23514',
      raSource: '23514',
      raOverlap: '23P01',
      raUnknownUser: '23503',
      raUnknownRole: '23503',
      raPkDuplicate: '23505',
      scimGroupDuplicate: '23505',
      scimUnknownRole: '23503',
      scimPkDuplicate: '23505',
    });

    // EXCLUDE allows adjacent '[)' ranges and a different scope; a second permission is fine and the
    // granted DELETE removes it.
    await inTenant(A, async (cl) => {
      await cl.query(
        ra(id(50), { scope: `'ORG_UNIT', '${UNIT}'`, from: `'2026-01-01'`, to: `'2026-02-01'` }),
      );
      await cl.query(ra(id(51), { scope: `'ORG_UNIT', '${UNIT}'`, from: `'2026-02-01'` }));
      await cl.query(ra(id(52), { scope: `'SELF', NULL`, by: `'SCIM'`, source: `'SCIM'` }));
      await cl.query(perm(R1(A), PERM2));
      const d = await cl.query(
        `DELETE FROM app.role_permissions WHERE role_id = $1 AND permission_key = $2`,
        [R1(A), PERM2],
      );
      expect(d.rowCount).toBe(1);
    });
    expect(
      await sqlState(
        inTenant(A, (cl) =>
          cl.query(
            ra(id(53), {
              scope: `'ORG_UNIT', '${UNIT}'`,
              from: `'2026-05-01'`,
              to: `'2026-07-01'`,
            }),
          ),
        ),
      ),
    ).toBe('23P01');
  });

  it('rolls back to 0008 and re-applies cleanly (repeatable)', async () => {
    await pool.end();
    await analyticsPool.end();
    await migrateDown(c().url('migrator'), { target: 8 });
    expect(
      await q(`SELECT tablename FROM pg_tables WHERE schemaname = 'app' AND tablename = ANY($1)`, [
        SORTED,
      ]),
    ).toEqual([]);
    // 0008 objects are untouched by the 0009 rollback.
    expect(
      await q(`SELECT 1 FROM pg_tables WHERE schemaname = 'app' AND tablename = 'user_accounts'`),
    ).toHaveLength(1);
    await migrateUp(c().url('migrator'), { target: 9 });
    expect(Object.keys(await grantMatrix()).sort()).toEqual(['analytics_ro', 'app_rw']);
  });
});
