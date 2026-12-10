// Integration test (needs Docker): S06-C1 — migration 0007 entitlements, quotas, flags, overrides,
// config values, custom field definitions, quota usage (R0 LLD §6.4 row 0007; §6.2 LLD-R0-DB-012..015,
// -036, -037, -023).
// control tables: no RLS by design (LLD-R0-ADR-002), so isolation is by ROLE — exact grant matrix from
// the §6.2.2 GRANT lines, real reads/writes per runtime role and a grant-injection mutation check.
// app tables: the security proof runs as the RUNTIME role app_rw (and analytics_ro where granted)
// through the transaction-local tenant context (§5.4.1 / §6.3), never as owner: own rows, cross-tenant
// SELECT / UPDATE / DELETE / INSERT-spoof / re-point, no-context deny, and a policy-mutation check.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateDown, migrateUp } from '../src/migrate.js';
import { startCluster, withClient, type EmsRole, type TestCluster } from './support/cluster.js';
import { withTenantContext } from './support/tenant-context.js';

const CONTROL_TABLES = [
  'feature_flag_overrides',
  'feature_flags',
  'tenant_entitlements',
  'tenant_quotas',
];

// Exactly the §6.2.2 GRANT lines for DB-012..015.
const EXPECTED_CONTROL_GRANTS: Record<string, Record<string, string>> = {
  control_rw: {
    feature_flag_overrides: 'DELETE,INSERT,SELECT,UPDATE',
    feature_flags: 'INSERT,SELECT,UPDATE',
    tenant_entitlements: 'INSERT,SELECT,UPDATE',
    tenant_quotas: 'INSERT,SELECT,UPDATE',
  },
  platform_ro: {
    feature_flag_overrides: 'SELECT',
    feature_flags: 'SELECT',
    tenant_entitlements: 'SELECT',
    tenant_quotas: 'SELECT',
  },
};

const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';
const UNKNOWN_TENANT = '00000000-0000-7000-8000-0000000000ff';
const POLICY = '(tenant_id = app.current_tenant())';
const LOCATION = '00000000-0000-7000-8000-0000000000c1';

// One valid row per app table, parameterised by tenant and a distinguishing id.
const insertSql = {
  config_values: (t: string, id: string) =>
    `INSERT INTO app.config_values (tenant_id, id, namespace, key, scope_type, value, schema_version,
       effective_from, updated_by)
     VALUES ('${t}', '${id}', 'leave', 'k.${id.slice(-4)}', 'TENANT', '{"v":1}', 1, '2026-01-01', '${id}')`,
  custom_field_definitions: (t: string, id: string) =>
    `INSERT INTO app.custom_field_definitions (tenant_id, id, entity, key, type, label_i18n)
     VALUES ('${t}', '${id}', 'employees', 'f_${id.slice(-4)}', 'TEXT', '{"en":"F","hi":"F"}')`,
  quota_usage: (t: string, id: string) =>
    `INSERT INTO app.quota_usage (tenant_id, quota_code) VALUES ('${t}', 'q_${id.slice(-4)}')`,
} as const;
type AppTable = keyof typeof insertSql;
const APP_TABLES = Object.keys(insertSql).sort() as AppTable[];
// app_rw holds UPDATE on all three tables (§6.2 GRANT lines); DELETE on none.
const updateSql: Record<AppTable, string> = {
  config_values: `UPDATE app.config_values SET version = version + 1`,
  custom_field_definitions: `UPDATE app.custom_field_definitions SET updated_at = now()`,
  quota_usage: `UPDATE app.quota_usage SET used = used + 1`,
};

describe('S06-C1 migration 0007: entitlements, quotas, flags, config values, custom fields, quota usage', () => {
  let cluster: TestCluster | undefined;
  let pool: pg.Pool;
  let analyticsPool: pg.Pool;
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

  async function grantMatrix(
    schema: string,
    tables: readonly string[],
  ): Promise<Record<string, Record<string, string>>> {
    const rows = await q<{ grantee: string; t: string; p: string }>(
      `SELECT grantee, table_name AS t, string_agg(privilege_type, ',' ORDER BY privilege_type) AS p
         FROM information_schema.role_table_grants
        WHERE table_schema = $1 AND grantee <> 'migrator' AND table_name = ANY($2)
        GROUP BY grantee, table_name ORDER BY grantee, table_name`,
      [schema, tables],
    );
    const out: Record<string, Record<string, string>> = {};
    for (const r of rows) (out[r.grantee] ??= {})[r.t] = r.p;
    return out;
  }

  beforeAll(async () => {
    cluster = await startCluster();
    // Pinned to 0007: this suite asserts the exact 0007 version list; 0008 tables are covered by
    // identity-tables.int.test.ts.
    await migrateUp(cluster.url('migrator'), { target: 7 });
    pool = new pg.Pool({ connectionString: cluster.url('app_rw'), max: 4 });
    analyticsPool = new pg.Pool({ connectionString: cluster.url('analytics_ro'), max: 2 });
    await q(
      `INSERT INTO control.tenants (id, slug, legal_name) VALUES ($1,'acme','Acme'), ($2,'beta','Beta')`,
      [A, B],
    );
    // Each tenant writes its own app rows through the runtime role (owner is bound by FORCE RLS too).
    for (const t of [A, B])
      for (const table of APP_TABLES)
        await inTenant(t, (cl) => cl.query(insertSql[table](t, idFor(t, 1))));
  });
  afterAll(async () => {
    if (pool && !pool.ended) await pool.end();
    if (analyticsPool && !analyticsPool.ended) await analyticsPool.end();
    await cluster?.stop();
  });

  it('applies 0007 after 0006 (contiguous runner)', async () => {
    const applied = await q<{ version: number }>(
      'SELECT version FROM ems_migrations.applied ORDER BY version',
    );
    expect(applied.map((r) => Number(r.version))).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  describe('control tables (role isolation, LLD-R0-ADR-002)', () => {
    it('creates the four control tables without RLS', async () => {
      const rows = await q<{ t: string; rls: boolean }>(
        `SELECT c.relname AS t, c.relrowsecurity AS rls FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'control' AND c.relname = ANY($1) AND c.relkind = 'r' ORDER BY c.relname`,
        [CONTROL_TABLES],
      );
      expect(rows).toEqual(CONTROL_TABLES.map((t) => ({ t, rls: false })));
    });

    it('grants exactly the §6.2.2 privileges (DELETE only on overrides; nothing to app_rw / analytics_ro)', async () => {
      expect(await grantMatrix('control', CONTROL_TABLES)).toEqual(EXPECTED_CONTROL_GRANTS);
    });

    it('mutation check: an injected grant to app_rw is caught by the matrix assertion', async () => {
      await q('GRANT SELECT ON control.tenant_entitlements TO app_rw');
      try {
        expect((await grantMatrix('control', CONTROL_TABLES)).app_rw).toEqual({
          tenant_entitlements: 'SELECT',
        });
        expect(await grantMatrix('control', CONTROL_TABLES)).not.toEqual(EXPECTED_CONTROL_GRANTS);
      } finally {
        await q('REVOKE SELECT ON control.tenant_entitlements FROM app_rw');
      }
      expect(await grantMatrix('control', CONTROL_TABLES)).toEqual(EXPECTED_CONTROL_GRANTS);
    });

    it('runtime roles: app_rw / analytics_ro cannot read; platform_ro cannot write; control_rw writes', async () => {
      for (const role of ['app_rw', 'analytics_ro'] as const)
        for (const t of CONTROL_TABLES)
          expect(
            `${role}:${t}:${await sqlState(as(role, `SELECT 1 FROM control.${t} LIMIT 1`))}`,
          ).toBe(`${role}:${t}:42501`);

      const insertEnt = `INSERT INTO control.tenant_entitlements (tenant_id, module_code, enabled, source, updated_by)
                         VALUES ('${A}','core_hr',true,'PLAN','op')`;
      expect(await sqlState(as('platform_ro', insertEnt))).toBe('25006');
      expect(
        await sqlState(
          withClient(c().url('platform_ro'), async (m) => {
            await m.query('BEGIN READ WRITE');
            try {
              await m.query(insertEnt);
            } finally {
              await m.query('ROLLBACK');
            }
          }),
        ),
      ).toBe('42501');

      await as('control_rw', insertEnt);
      await as(
        'control_rw',
        `UPDATE control.tenant_entitlements SET enabled = false, version = version + 1 WHERE tenant_id = $1`,
        [A],
      );
      await as(
        'control_rw',
        `INSERT INTO control.tenant_quotas (tenant_id, quota_code, limit_value, updated_by) VALUES ($1,'employees',250,'op')`,
        [A],
      );
      await as(
        'control_rw',
        `INSERT INTO control.feature_flags (key, description, value_type, default_value, owner_module)
         VALUES ('idp.scim.enabled','SCIM provisioning','BOOLEAN','false','identity')`,
      );
      await as(
        'control_rw',
        `INSERT INTO control.feature_flag_overrides (flag_key, scope, scope_ref, value, updated_by)
         VALUES ('idp.scim.enabled','TENANT',$1,'true','op')`,
        [A],
      );
      expect(
        await as(
          'platform_ro',
          `SELECT module_code, enabled, version FROM control.tenant_entitlements`,
        ),
      ).toEqual([{ module_code: 'core_hr', enabled: false, version: 2 }]);
      expect(
        await as('platform_ro', `SELECT limit_value::text AS v FROM control.tenant_quotas`),
      ).toEqual([{ v: '250.0000' }]);
      expect(
        await as('platform_ro', `SELECT scope, value FROM control.feature_flag_overrides`),
      ).toEqual([{ scope: 'TENANT', value: true }]);

      // DELETE of an override = revert (R0 LLD lifecycle table, row control.feature_flags / overrides);
      // the other three tables grant no DELETE.
      for (const t of ['feature_flags', 'tenant_entitlements', 'tenant_quotas'])
        expect(`${t}:${await sqlState(as('control_rw', `DELETE FROM control.${t}`))}`).toBe(
          `${t}:42501`,
        );
      expect(await sqlState(as('control_rw', 'TRUNCATE control.feature_flag_overrides'))).toBe(
        '42501',
      );
      await as('control_rw', `DELETE FROM control.feature_flag_overrides WHERE scope_ref = $1`, [
        A,
      ]);
      expect(await as('platform_ro', `SELECT 1 FROM control.feature_flag_overrides`)).toEqual([]);
    });

    it('enforces the §6.2.2 CHECK / PK / FK constraints', async () => {
      const ent = (vals: string) =>
        `INSERT INTO control.tenant_entitlements (tenant_id, module_code, enabled, source, updated_by) VALUES (${vals})`;
      const quota = (vals: string) =>
        `INSERT INTO control.tenant_quotas (tenant_id, quota_code, limit_value, updated_by) VALUES (${vals})`;
      const flag = (key: string, type = 'BOOLEAN') =>
        `INSERT INTO control.feature_flags (key, description, value_type, default_value, owner_module)
         VALUES ('${key}','d','${type}','false','config')`;
      const ovr = (vals: string) =>
        `INSERT INTO control.feature_flag_overrides (flag_key, scope, scope_ref, value, updated_by) VALUES (${vals})`;
      const bad: Record<string, string> = {
        entSource: ent(`'${B}','core_hr',true,'GIFT','op'`),
        entUnknownTenant: ent(`'${UNKNOWN_TENANT}','core_hr',true,'PLAN','op'`),
        entDuplicate: ent(`'${A}','core_hr',true,'CONSOLE','op'`),
        quotaNegative: quota(`'${B}','employees',-1,'op'`),
        quotaUnknownTenant: quota(`'${UNKNOWN_TENANT}','employees',1,'op'`),
        quotaDuplicate: quota(`'${A}','employees',1,'op'`),
        flagKeyUpper: flag('Idp.scim'),
        flagKeyShort: flag('ab'),
        flagValueType: flag('ops.thing', 'JSON'),
        flagDuplicate: flag('idp.scim.enabled'),
        ovrScope: ovr(`'idp.scim.enabled','REGION','*','true','op'`),
        ovrUnknownFlag: ovr(`'no.such.flag','GLOBAL','*','true','op'`),
      };
      const got: Record<string, string> = {};
      for (const [name, sql] of Object.entries(bad)) got[name] = await sqlState(q(sql));
      expect(got).toEqual({
        entSource: '23514',
        entUnknownTenant: '23503',
        entDuplicate: '23505',
        quotaNegative: '23514',
        quotaUnknownTenant: '23503',
        quotaDuplicate: '23505',
        flagKeyUpper: '23514',
        flagKeyShort: '23514',
        flagValueType: '23514',
        flagDuplicate: '23505',
        ovrScope: '23514',
        ovrUnknownFlag: '23503',
      });
      await q(ovr(`'idp.scim.enabled','GLOBAL','*','true','op'`));
      expect(await sqlState(q(ovr(`'idp.scim.enabled','GLOBAL','*','false','op'`)))).toBe('23505');
    });
  });

  describe('app tables (RLS, §6.3 template)', () => {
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
        [APP_TABLES],
      );
      expect(rows).toEqual(
        APP_TABLES.map((t) => ({
          t,
          rls: true,
          force: true,
          pol: 'tenant_isolation',
          qual: POLICY,
          chk: POLICY,
        })),
      );
    });

    it('grants exactly the §6.2 privileges (app_rw SIU, analytics_ro SELECT on custom fields only)', async () => {
      expect(await grantMatrix('app', APP_TABLES)).toEqual({
        analytics_ro: { custom_field_definitions: 'SELECT' },
        app_rw: {
          config_values: 'INSERT,SELECT,UPDATE',
          custom_field_definitions: 'INSERT,SELECT,UPDATE',
          quota_usage: 'INSERT,SELECT,UPDATE',
        },
      });
      for (const role of ['control_rw', 'platform_ro'] as const)
        for (const t of APP_TABLES)
          expect(`${role}:${t}:${await sqlState(as(role, `SELECT 1 FROM app.${t}`))}`).toBe(
            `${role}:${t}:42501`,
          );
      for (const t of ['config_values', 'quota_usage'])
        expect(
          `analytics_ro:${t}:${await sqlState(as('analytics_ro', `SELECT 1 FROM app.${t}`))}`,
        ).toBe(`analytics_ro:${t}:42501`);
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
            (
              await cl.query(`SELECT count(*)::int AS n FROM app.${table} WHERE tenant_id = $1`, [
                B,
              ])
            ).rows[0].n,
        );
        expect(n).toBe(0);
      });

      it("Tenant A cannot UPDATE Tenant B's rows (0 rows); DELETE is not granted (42501)", async () => {
        const r = await inTenant(A, (cl) =>
          cl.query(`${updateSql[table]} WHERE tenant_id = $1`, [B]),
        );
        expect(r.rowCount).toBe(0);
        expect(
          await sqlState(
            inTenant(A, (cl) => cl.query(`DELETE FROM app.${table} WHERE tenant_id = $1`, [B])),
          ),
        ).toBe('42501');
        const stillThere = await inTenant(
          B,
          async (cl) => (await cl.query(`SELECT count(*)::int AS n FROM app.${table}`)).rows[0].n,
        );
        expect(stillThere).toBeGreaterThan(0);
      });

      it("Tenant A cannot INSERT a row carrying Tenant B's tenant_id (WITH CHECK, 42501)", async () => {
        expect(
          await sqlState(inTenant(A, (cl) => cl.query(insertSql[table](B, idFor(B, 77))))),
        ).toBe('42501');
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

    it('analytics_ro reads custom_field_definitions only inside a tenant context and cannot write', async () => {
      const rows = await withTenantContext(
        analyticsPool,
        A,
        async (cl) => (await cl.query(`SELECT tenant_id FROM app.custom_field_definitions`)).rows,
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r: { tenant_id: string }) => r.tenant_id === A)).toBe(true);
      expect(
        await as<{ n: number }>(
          'analytics_ro',
          `SELECT count(*)::int AS n FROM app.custom_field_definitions`,
        ),
      ).toEqual([{ n: 0 }]);
      expect(
        await sqlState(
          withTenantContext(analyticsPool, A, (cl) =>
            cl.query(insertSql.custom_field_definitions(A, idFor(A, 90))),
          ),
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
                `SELECT count(*)::int AS n FROM app.config_values WHERE tenant_id = $1`,
                [B],
              )
            ).rows[0].n,
        );
      expect(await crossCount()).toBe(0);
      await q(`ALTER POLICY tenant_isolation ON app.config_values USING (true)`);
      try {
        expect(await crossCount()).toBeGreaterThan(0); // the isolation test would now catch the leak
      } finally {
        await q(
          `ALTER POLICY tenant_isolation ON app.config_values USING (tenant_id = app.current_tenant())`,
        );
      }
      expect(await crossCount()).toBe(0);
      const [p] = await q<{ qual: string }>(
        `SELECT pg_get_expr(polqual, polrelid) AS qual FROM pg_policy
          WHERE polrelid = 'app.config_values'::regclass AND polname = 'tenant_isolation'`,
      );
      expect(p?.qual).toBe(POLICY);
    });

    it('enforces the §6.2 CHECK / UNIQUE / EXCLUDE constraints', async () => {
      const cfg = (
        id: string,
        over: Partial<Record<'namespace' | 'key' | 'scope' | 'value' | 'from' | 'to', string>> = {},
      ) =>
        `INSERT INTO app.config_values (tenant_id, id, namespace, key, scope_type, scope_id, value,
           schema_version, effective_from, effective_to, updated_by)
         VALUES ('${A}', '${id}', ${over.namespace ?? `'leave'`}, ${over.key ?? `'k.0001'`},
           ${over.scope ?? `'TENANT', NULL`}, ${over.value ?? `'{"v":2}'`}, 1,
           ${over.from ?? `'2026-06-01'`}, ${over.to ?? 'NULL'}, '${id}')`;
      const cf = (
        id: string,
        over: Partial<
          Record<'entity' | 'key' | 'type' | 'version' | 'pii' | 'status', string>
        > = {},
      ) =>
        `INSERT INTO app.custom_field_definitions (tenant_id, id, entity, key, type, version, pii_class,
           reportable, label_i18n, status)
         VALUES ('${A}', '${id}', ${over.entity ?? `'employees'`}, ${over.key ?? `'f_new'`},
           ${over.type ?? `'TEXT'`}, ${over.version ?? '1'}, ${over.pii ?? 'NULL, false'},
           '{"en":"F"}', ${over.status ?? `'DRAFT'`})`;
      const id = (n: number) => idFor(A, n);
      const bad: Record<string, string> = {
        cfgNamespace: cfg(id(50), { namespace: `'Leave'`, key: `'x.one'` }),
        cfgKey: cfg(id(51), { key: `'9key'` }),
        cfgScopeType: cfg(id(52), { key: `'x.two'`, scope: `'REGION', NULL` }),
        cfgTenantWithScopeId: cfg(id(53), { key: `'x.three'`, scope: `'TENANT', '${LOCATION}'` }),
        cfgLocationWithoutScopeId: cfg(id(54), { key: `'x.four'`, scope: `'LOCATION', NULL` }),
        cfgRangeInverted: cfg(id(55), {
          key: `'x.five'`,
          from: `'2026-03-01'`,
          to: `'2026-02-01'`,
        }),
        cfgValueTooBig: cfg(id(56), {
          key: `'x.six'`,
          value: `jsonb_build_object('x', repeat('a', 17000))`,
        }),
        cfgOverlap: cfg(id(57)), // overlaps the seeded open-ended k.0001 TENANT row from 2026-01-01
        cfgPkDuplicate: cfg(idFor(A, 1), { key: `'x.seven'` }),
        cfEntity: cf(id(60), { entity: `'payslips'` }),
        cfKey: cf(id(61), { key: `'F_upper'` }),
        cfType: cf(id(62), { type: `'JSON'` }),
        cfPiiClass: cf(id(63), { pii: `'C', false` }),
        cfPiiReportable: cf(id(64), { pii: `'A', true` }),
        cfStatus: cf(id(65), { status: `'ARCHIVED'` }),
        cfEntityKeyVersionDup: cf(id(66), { key: `'f_0001'` }),
        quotaNegative: `INSERT INTO app.quota_usage (tenant_id, quota_code, used) VALUES ('${A}', 'q_neg', -1)`,
        quotaDuplicate: insertSql.quota_usage(A, idFor(A, 1)),
      };
      const got: Record<string, string> = {};
      for (const [name, sql] of Object.entries(bad))
        got[name] = await sqlState(inTenant(A, (cl) => cl.query(sql)));
      expect(got).toEqual({
        cfgNamespace: '23514',
        cfgKey: '23514',
        cfgScopeType: '23514',
        cfgTenantWithScopeId: '23514',
        cfgLocationWithoutScopeId: '23514',
        cfgRangeInverted: '23514',
        cfgValueTooBig: '23514',
        cfgOverlap: '23P01',
        cfgPkDuplicate: '23505',
        cfEntity: '23514',
        cfKey: '23514',
        cfType: '23514',
        cfPiiClass: '23514',
        cfPiiReportable: '23514',
        cfStatus: '23514',
        cfEntityKeyVersionDup: '23505',
        quotaNegative: '23514',
        quotaDuplicate: '23505',
      });

      // EXCLUDE allows adjacent '[)' ranges, a different scope, and the same key in another tenant.
      await inTenant(A, async (cl) => {
        await cl.query(cfg(id(70), { key: `'adj.key'`, from: `'2026-01-01'`, to: `'2026-02-01'` }));
        await cl.query(cfg(id(71), { key: `'adj.key'`, from: `'2026-02-01'` }));
        await cl.query(cfg(id(72), { scope: `'LOCATION', '${LOCATION}'` }));
      });
      // Same namespace/key/scope and an overlapping range as A's adj.key rows, but tenant B.
      await inTenant(B, (cl) =>
        cl.query(
          cfg(idFor(B, 70), { key: `'adj.key'`, from: `'2026-01-01'` }).replace(`'${A}'`, `'${B}'`),
        ),
      );
      expect(
        await sqlState(
          inTenant(A, (cl) => cl.query(cfg(id(73), { scope: `'LOCATION', '${LOCATION}'` }))),
        ),
      ).toBe('23P01');

      // One ACTIVE definition per (tenant, entity, key); a new version may be DRAFT alongside it.
      await inTenant(A, async (cl) => {
        await cl.query(cf(id(80), { key: `'f_life'`, status: `'ACTIVE'` }));
        await cl.query(cf(id(81), { key: `'f_life'`, version: '2' }));
      });
      expect(
        await sqlState(
          inTenant(A, (cl) =>
            cl.query(cf(id(82), { key: `'f_life'`, version: '3', status: `'ACTIVE'` })),
          ),
        ),
      ).toBe('23505');
    });
  });

  it('rolls back to 0006 and re-applies cleanly (repeatable)', async () => {
    await pool.end();
    await analyticsPool.end();
    await migrateDown(c().url('migrator'), { target: 6 });
    expect(
      await q(
        `SELECT schemaname || '.' || tablename AS t FROM pg_tables
          WHERE (schemaname = 'control' AND tablename = ANY($1)) OR (schemaname = 'app' AND tablename = ANY($2))`,
        [CONTROL_TABLES, APP_TABLES],
      ),
    ).toEqual([]);
    // 0006 objects are untouched by the 0007 rollback.
    expect(
      await q(`SELECT 1 FROM pg_tables WHERE schemaname = 'control' AND tablename = 'tenant_keys'`),
    ).toHaveLength(1);
    await migrateUp(c().url('migrator'), { target: 7 });
    expect(await grantMatrix('control', CONTROL_TABLES)).toEqual(EXPECTED_CONTROL_GRANTS);
    expect(Object.keys(await grantMatrix('app', APP_TABLES)).sort()).toEqual([
      'analytics_ro',
      'app_rw',
    ]);
  });
});
