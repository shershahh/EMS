// Integration test (needs Docker): S09-C1 — migration 0010 legal entities, org units, parents,
// locations, cost centres (R0 LLD §6.4 row 0010; §6.2 LLD-R0-DB-031..035). All five are app tables:
// the security proof runs as the RUNTIME role app_rw (and analytics_ro) through the transaction-local
// tenant context (§5.4.1 / §6.3), never as owner: own rows, cross-tenant SELECT / UPDATE / DELETE /
// INSERT-spoof / re-point, no-context deny, composite-FK tenant binding, the effective-dated parent
// EXCLUDE, and a policy-mutation check. Hierarchy cycles (A→B→A) are not a DDL rule (OrgFacade, S09).
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateDown, migrateUp } from '../src/migrate.js';
import { startCluster, withClient, type EmsRole, type TestCluster } from './support/cluster.js';
import { withTenantContext } from './support/tenant-context.js';

const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';
const POLICY = '(tenant_id = app.current_tenant())';
const CIPHER = `'\\x0102'::bytea`;

const APP_TABLES = [
  'legal_entities',
  'org_units',
  'org_unit_parents',
  'locations',
  'cost_centres',
] as const;
type AppTable = (typeof APP_TABLES)[number];
const SORTED = [...APP_TABLES].sort();

describe('S09-C1 migration 0010: legal entities, org units, parents, locations, cost centres', () => {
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
  const E1 = (t: string) => idFor(t, 1); // seeded legal entity, org unit (parent), location, cost centre
  const U2 = (t: string) => idFor(t, 2); // seeded child org unit

  const insertSql: Record<AppTable, (t: string, id: string) => string> = {
    legal_entities: (t, id) =>
      `INSERT INTO app.legal_entities (tenant_id, id, code, legal_name, effective_from)
       VALUES ('${t}', '${id}', 'LE_${id.slice(-4)}', 'Entity', '2026-01-01')`,
    org_units: (t, id) =>
      `INSERT INTO app.org_units (tenant_id, id, legal_entity_id, kind, code, name, effective_from)
       VALUES ('${t}', '${id}', '${E1(t)}', 'DEPARTMENT', 'OU_${id.slice(-4)}', 'Unit', '2026-01-01')`,
    org_unit_parents: (t, id) =>
      `INSERT INTO app.org_unit_parents (tenant_id, child_id, parent_id, effective_from)
       VALUES ('${t}', '${id}', '${E1(t)}', '2026-01-01')`,
    locations: (t, id) =>
      `INSERT INTO app.locations (tenant_id, id, legal_entity_id, code, name, effective_from)
       VALUES ('${t}', '${id}', '${E1(t)}', 'LOC_${id.slice(-4)}', 'Office', '2026-01-01')`,
    cost_centres: (t, id) =>
      `INSERT INTO app.cost_centres (tenant_id, id, legal_entity_id, code, name, effective_from)
       VALUES ('${t}', '${id}', '${E1(t)}', 'CC_${id.slice(-4)}', 'Centre', '2026-01-01')`,
  };
  const updateSql: Record<AppTable, string> = {
    legal_entities: `UPDATE app.legal_entities SET version = version + 1`,
    org_units: `UPDATE app.org_units SET version = version + 1`,
    org_unit_parents: `UPDATE app.org_unit_parents SET created_at = now()`,
    locations: `UPDATE app.locations SET version = version + 1`,
    cost_centres: `UPDATE app.cost_centres SET version = version + 1`,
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
    await migrateUp(cluster.url('migrator'), { target: 10 });
    pool = new pg.Pool({ connectionString: cluster.url('app_rw'), max: 4 });
    analyticsPool = new pg.Pool({ connectionString: cluster.url('analytics_ro'), max: 2 });
    for (const t of [A, B])
      await inTenant(t, async (cl) => {
        await cl.query(
          `INSERT INTO app.persons (tenant_id, id, display_name_enc) VALUES ($1, $2, ${CIPHER})`,
          [t, E1(t)],
        );
        await cl.query(insertSql.legal_entities(t, E1(t)));
        await cl.query(insertSql.org_units(t, E1(t)));
        await cl.query(insertSql.org_units(t, U2(t)));
        await cl.query(insertSql.org_unit_parents(t, U2(t)));
        await cl.query(insertSql.locations(t, E1(t)));
        await cl.query(insertSql.cost_centres(t, E1(t)));
      });
  });
  afterAll(async () => {
    if (pool && !pool.ended) await pool.end();
    if (analyticsPool && !analyticsPool.ended) await analyticsPool.end();
    await cluster?.stop();
  });

  it('applies 0010 after 0009 (contiguous runner)', async () => {
    const applied = await q<{ version: number }>(
      'SELECT version FROM ems_migrations.applied ORDER BY version',
    );
    expect(applied.map((r) => Number(r.version))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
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

  it('grants exactly the §6.2 privileges (app_rw SIU, analytics_ro SELECT; no DELETE; nothing to control roles)', async () => {
    const expected: Record<string, Record<string, string>> = { analytics_ro: {}, app_rw: {} };
    for (const t of SORTED) {
      expected.analytics_ro![t] = 'SELECT';
      expected.app_rw![t] = 'INSERT,SELECT,UPDATE';
    }
    expect(await grantMatrix()).toEqual(expected);
    for (const role of ['control_rw', 'platform_ro'] as const)
      for (const t of APP_TABLES)
        expect(`${role}:${t}:${await sqlState(as(role, `SELECT 1 FROM app.${t}`))}`).toBe(
          `${role}:${t}:42501`,
        );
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

    it('analytics_ro reads it only inside a tenant context', async () => {
      const rows = await withTenantContext(
        analyticsPool,
        A,
        async (cl) => (await cl.query(`SELECT tenant_id FROM app.${table}`)).rows,
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r: { tenant_id: string }) => r.tenant_id === A)).toBe(true);
      expect(
        await as<{ n: number }>('analytics_ro', `SELECT count(*)::int AS n FROM app.${table}`),
      ).toEqual([{ n: 0 }]);
    });
  });

  it("composite FKs bind org data to the SAME tenant's legal entity, person and org units", async () => {
    const onlyB = idFor(B, 5); // same uuid text as idFor(A, 5), which A never creates
    await inTenant(B, async (cl) => {
      await cl.query(insertSql.legal_entities(B, onlyB));
      await cl.query(
        `INSERT INTO app.persons (tenant_id, id, display_name_enc) VALUES ($1, $2, ${CIPHER})`,
        [B, onlyB],
      );
      await cl.query(insertSql.org_units(B, onlyB));
    });
    const got: Record<string, string> = {};
    const runA = (sql: string) => sqlState(inTenant(A, (cl) => cl.query(sql)));
    got.unitEntity = await runA(
      insertSql.org_units(A, idFor(A, 6)).replace(`'${E1(A)}'`, `'${onlyB}'`),
    );
    got.unitHead = await runA(
      `INSERT INTO app.org_units (tenant_id, id, legal_entity_id, kind, code, name, head_person_id, effective_from)
       VALUES ('${A}', '${idFor(A, 7)}', '${E1(A)}', 'TEAM', 'OU_X7', 'T', '${onlyB}', '2026-01-01')`,
    );
    got.parentEdge = await runA(
      `INSERT INTO app.org_unit_parents (tenant_id, child_id, parent_id, effective_from)
       VALUES ('${A}', '${E1(A)}', '${onlyB}', '2026-01-01')`,
    );
    got.location = await runA(
      insertSql.locations(A, idFor(A, 8)).replace(`'${E1(A)}'`, `'${onlyB}'`),
    );
    got.costCentre = await runA(
      insertSql.cost_centres(A, idFor(A, 9)).replace(`'${E1(A)}'`, `'${onlyB}'`),
    );
    expect(got).toEqual({
      unitEntity: '23503',
      unitHead: '23503',
      parentEdge: '23503',
      location: '23503',
      costCentre: '23503',
    });
  });

  it('analytics_ro cannot write', async () => {
    expect(
      await sqlState(
        withTenantContext(analyticsPool, A, (cl) =>
          cl.query(insertSql.legal_entities(A, idFor(A, 90))),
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
              `SELECT count(*)::int AS n FROM app.org_unit_parents WHERE tenant_id = $1`,
              [B],
            )
          ).rows[0].n,
      );
    expect(await crossCount()).toBe(0);
    await q(`ALTER POLICY tenant_isolation ON app.org_unit_parents USING (true)`);
    try {
      expect(await crossCount()).toBeGreaterThan(0); // the isolation test would now catch the leak
    } finally {
      await q(
        `ALTER POLICY tenant_isolation ON app.org_unit_parents USING (tenant_id = app.current_tenant())`,
      );
    }
    expect(await crossCount()).toBe(0);
    const [p] = await q<{ qual: string }>(
      `SELECT pg_get_expr(polqual, polrelid) AS qual FROM pg_policy
        WHERE polrelid = 'app.org_unit_parents'::regclass AND polname = 'tenant_isolation'`,
    );
    expect(p?.qual).toBe(POLICY);
  });

  it('enforces the §6.2 CHECK / UNIQUE / FK / EXCLUDE constraints', async () => {
    const id = (n: number) => idFor(A, n);
    const le = (lid: string, cols: string, vals: string) =>
      `INSERT INTO app.legal_entities (tenant_id, id, code, legal_name, effective_from${cols})
       VALUES ('${A}', '${lid}', 'LE_${lid.slice(-4)}', 'E', '2026-01-01'${vals})`;
    const edge = (child: string, parent: string, from: string, to = 'NULL') =>
      `INSERT INTO app.org_unit_parents (tenant_id, child_id, parent_id, effective_from, effective_to)
       VALUES ('${A}', '${child}', '${parent}', '${from}', ${to})`;
    const bad: Record<string, string> = {
      lePan: le(id(20), ', pan', `, 'abcde1234f'`),
      leGstin: le(id(21), ', gstin', `, '27ABCDE1234F1Z'`),
      leFiscalMonth: le(id(22), ', fiscal_year_start_month', `, 13`),
      leRangeInverted: le(id(23), ', effective_to', `, '2025-12-31'`),
      leCustomFieldsTooBig: le(
        id(24),
        ', custom_fields',
        `, jsonb_build_object('x', repeat('a', 9000))`,
      ),
      leCodeDuplicate: insertSql.legal_entities(A, id(25)).replace(`'LE_0025'`, `'LE_0001'`),
      lePkDuplicate: le(E1(A), '', '').replace(`'LE_0001'`, `'LE_X26'`),
      unitKind: insertSql.org_units(A, id(30)).replace(`'DEPARTMENT'`, `'DIVISION'`),
      unitUnknownEntity: insertSql.org_units(A, id(31)).replace(`'${E1(A)}'`, `'${id(99)}'`),
      unitCodeDuplicate: insertSql.org_units(A, id(32)).replace(`'OU_0032'`, `'OU_0001'`),
      unitRangeInverted: `INSERT INTO app.org_units (tenant_id, id, legal_entity_id, kind, code, name,
           effective_from, effective_to)
         VALUES ('${A}', '${id(33)}', '${E1(A)}', 'TEAM', 'OU_X33', 'U', '2026-01-01', '2025-01-01')`,
      edgeSelfParent: edge(E1(A), E1(A), '2026-01-01'),
      edgeOverlap: edge(U2(A), E1(A), '2026-06-01'), // seeded edge U2→E1 from 2026-01-01, open
      edgeRangeInverted: edge(E1(A), U2(A), '2026-03-01', `'2026-02-01'`),
      edgeUnknownParent: edge(E1(A), id(98), '2026-01-01'),
      locCountry: `INSERT INTO app.locations (tenant_id, id, legal_entity_id, code, name, country_code,
           effective_from)
         VALUES ('${A}', '${id(40)}', '${E1(A)}', 'LOC_X40', 'O', 'IND', '2026-01-01')`,
      locUnknownEntity: insertSql.locations(A, id(41)).replace(`'${E1(A)}'`, `'${id(99)}'`),
      locCodeDuplicate: insertSql.locations(A, id(42)).replace(`'LOC_0042'`, `'LOC_0001'`),
      ccUnknownEntity: insertSql.cost_centres(A, id(50)).replace(`'${E1(A)}'`, `'${id(99)}'`),
      ccCodeDuplicate: insertSql.cost_centres(A, id(51)).replace(`'CC_0051'`, `'CC_0001'`),
    };
    const got: Record<string, string> = {};
    for (const [name, sql] of Object.entries(bad))
      got[name] = await sqlState(inTenant(A, (cl) => cl.query(sql)));
    expect(got).toEqual({
      lePan: '23514',
      leGstin: '23514',
      leFiscalMonth: '23514',
      leRangeInverted: '23514',
      leCustomFieldsTooBig: '23514',
      leCodeDuplicate: '23505',
      lePkDuplicate: '23505',
      unitKind: '23514',
      unitUnknownEntity: '23503',
      unitCodeDuplicate: '23505',
      unitRangeInverted: '23514',
      edgeSelfParent: '23514',
      edgeOverlap: '23P01',
      edgeRangeInverted: '23514',
      edgeUnknownParent: '23503',
      locCountry: '23514',
      locUnknownEntity: '23503',
      locCodeDuplicate: '23505',
      ccUnknownEntity: '23503',
      ccCodeDuplicate: '23505',
    });

    // Valid PAN / GSTIN accepted; a unit may change parent over time with adjacent '[)' edges.
    await inTenant(A, async (cl) => {
      await cl.query(le(id(60), ', pan, gstin', `, 'ABCDE1234F', '27ABCDE1234F1Z5'`));
      await cl.query(insertSql.org_units(A, id(61)));
      await cl.query(edge(id(61), E1(A), '2026-01-01', `'2026-03-01'`));
      await cl.query(edge(id(61), U2(A), '2026-03-01'));
    });
    expect(
      await inTenant(
        A,
        async (cl) =>
          (
            await cl.query(
              `SELECT parent_id FROM app.org_unit_parents
                WHERE child_id = $1 AND daterange(effective_from, effective_to, '[)') @> $2::date`,
              [id(61), '2026-04-15'],
            )
          ).rows,
      ),
    ).toEqual([{ parent_id: U2(A) }]);
  });

  it('rolls back to 0009 and re-applies cleanly (repeatable)', async () => {
    await pool.end();
    await analyticsPool.end();
    await migrateDown(c().url('migrator'), { target: 9 });
    expect(
      await q(`SELECT tablename FROM pg_tables WHERE schemaname = 'app' AND tablename = ANY($1)`, [
        SORTED,
      ]),
    ).toEqual([]);
    // 0009 objects are untouched by the 0010 rollback.
    expect(
      await q(
        `SELECT 1 FROM pg_tables WHERE schemaname = 'app' AND tablename = 'role_assignments'`,
      ),
    ).toHaveLength(1);
    await migrateUp(c().url('migrator'), { target: 10 });
    expect(Object.keys(await grantMatrix()).sort()).toEqual(['analytics_ro', 'app_rw']);
  });
});
