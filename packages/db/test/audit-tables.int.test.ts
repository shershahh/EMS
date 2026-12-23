// Integration test (needs Docker): S04-C1 — migration 0005 audit tables (R0 LLD §6.4 row 0005;
// §6.2.4 LLD-R0-DB-038 audit_pending, -039 audit_events, -040 audit_chain_heads, -041 audit_exports;
// LLD-R0-ADR-007). Security proof runs as the RUNTIME role app_rw through the established
// transaction-local tenant context (§5.4.1 / §6.3), never as owner: own-row access, cross-tenant
// SELECT / UPDATE / DELETE / INSERT-spoof / re-point, no-context deny, partition-child denial, and a
// policy-mutation check showing the cross-tenant assertion fails when isolation is broken.
// Immutability ([BP] §1.4): app_rw holds no UPDATE / DELETE / TRUNCATE on the ledgers, and the
// app.reject_mutation() triggers stop even the owning role (migrator) with EMS_LEDGER_IMMUTABLE.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateDown, migrateUp } from '../src/migrate.js';
import { startCluster, withClient, type TestCluster } from './support/cluster.js';
import { withTenantContext } from './support/tenant-context.js';

const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';
const POLICY = '(tenant_id = app.current_tenant())';
const H = (b: string) => `'\\x${b.repeat(32)}'::bytea`;
const ZERO32 = '\\x' + '00'.repeat(32);

const insertSql = {
  audit_pending: (t: string, id: string) =>
    `INSERT INTO app.audit_pending (tenant_id, id, actor_type, actor_id, action, resource_type,
       resource_id, before_hash, after_hash, correlation_id, source_channel)
     VALUES ('${t}', '${id}', 'USER', 'actor', 'org.unit.move', 'org_unit', '${id}', ${H('11')},
       ${H('22')}, 'corr', 'API')`,
  audit_events: (t: string, id: string, seq = 1, at = 'now()') =>
    `INSERT INTO app.audit_events (tenant_id, seq, actor_type, actor_id, action, resource_type,
       resource_id, sensitive_read, correlation_id, source_channel, prev_hash, hash, at)
     VALUES ('${t}', ${seq}, 'USER', 'actor', 'org.unit.move', 'org_unit', '${id}', false, 'corr',
       'API', ${H('00')}, ${H('33')}, ${at})`,
  audit_chain_heads: (t: string) => `INSERT INTO app.audit_chain_heads (tenant_id) VALUES ('${t}')`,
  audit_exports: (t: string, id: string, from = 1) =>
    `INSERT INTO app.audit_exports (tenant_id, id, from_seq, to_seq, head_hash, object_key,
       worm_provider, object_sha256, retain_until)
     VALUES ('${t}', '${id}', ${from}, ${from}, ${H('33')}, 'k/${id}', 'S3', ${H('44')},
       current_date + 1)`,
} as const;
type Table = keyof typeof insertSql;
const TABLES = Object.keys(insertSql).sort() as Table[];

/** The 13 partition names migration 0005 must create: current UTC month + the next 12. */
function expectedChildren(now = new Date()): string[] {
  const out: string[] = [];
  for (let i = 0; i <= 12; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1));
    out.push(`audit_events_y${d.getUTCFullYear()}m${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

describe('S04-C1 migration 0005: audit pending, events, chain heads, exports', () => {
  let cluster: TestCluster | undefined;
  let pool: pg.Pool;
  let ownerPool: pg.Pool;
  const c = (): TestCluster => {
    if (!cluster) throw new Error('cluster did not start');
    return cluster;
  };
  const q = <T extends object>(sql: string, params: unknown[] = []) =>
    withClient(c().url('migrator'), async (m) => (await m.query<T>(sql, params)).rows);
  const inTenant = <T>(t: string, fn: (cl: pg.PoolClient) => Promise<T>) =>
    withTenantContext(pool, t, fn);
  const err = async (p: Promise<unknown>): Promise<{ code: string; message: string }> => {
    try {
      await p;
    } catch (e) {
      const x = e as { code?: string; message?: string };
      return { code: String(x.code), message: String(x.message) };
    }
    return { code: 'OK', message: '' };
  };
  const sqlState = async (p: Promise<unknown>) => (await err(p)).code;
  const idFor = (t: string, n: number) => `${t.slice(0, -4)}${String(n).padStart(4, '0')}`;
  const children = expectedChildren();

  beforeAll(async () => {
    cluster = await startCluster();
    await migrateUp(cluster.url('migrator'));
    pool = new pg.Pool({ connectionString: cluster.url('app_rw'), max: 4 });
    ownerPool = new pg.Pool({ connectionString: cluster.url('migrator'), max: 2 });
    for (const t of [A, B])
      await inTenant(t, async (cl) => {
        await cl.query(insertSql.audit_pending(t, idFor(t, 1)));
        await cl.query(insertSql.audit_events(t, idFor(t, 1)));
        await cl.query(insertSql.audit_chain_heads(t));
        await cl.query(insertSql.audit_exports(t, idFor(t, 1)));
      });
  });
  afterAll(async () => {
    if (pool && !pool.ended) await pool.end();
    if (ownerPool && !ownerPool.ended) await ownerPool.end();
    await cluster?.stop();
  });

  it('applies 0004 before 0005 (contiguous runner)', async () => {
    const rows = await q<{ version: number }>(
      'SELECT version FROM ems_migrations.applied ORDER BY applied_at, version',
    );
    const versions = rows.map((r) => Number(r.version));
    expect(versions.indexOf(4)).toBeGreaterThan(-1);
    expect(versions.indexOf(5)).toBeGreaterThan(versions.indexOf(4));
  });

  it('audit_events is RANGE(at) partitioned with the default + 13 contiguous UTC monthly children', async () => {
    const [parent] = await q<{ strat: string }>(
      `SELECT pg_get_partkeydef('app.audit_events'::regclass) AS strat`,
    );
    expect(parent?.strat).toBe('RANGE (at)');
    const rows = await q<{ name: string; bound: string }>(
      `SELECT c.relname AS name, pg_get_expr(c.relpartbound, c.oid) AS bound
         FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
        WHERE i.inhparent = 'app.audit_events'::regclass ORDER BY c.relname`,
    );
    expect(rows.map((r) => r.name).sort()).toEqual(['audit_events_default', ...children].sort());
    expect(rows.find((r) => r.name === 'audit_events_default')?.bound).toBe('DEFAULT');
    // Bounds: [first of month, first of next month) at 00:00 UTC, each child abutting the next.
    const ranges = await q<{ name: string; lo: string; hi: string }>(
      `SELECT c.relname AS name,
              to_char((regexp_match(pg_get_expr(c.relpartbound, c.oid), 'FROM \\(''([^'']+)''\\)'))[1]::timestamptz
                AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS lo,
              to_char((regexp_match(pg_get_expr(c.relpartbound, c.oid), 'TO \\(''([^'']+)''\\)'))[1]::timestamptz
                AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS hi
         FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
        WHERE i.inhparent = 'app.audit_events'::regclass AND c.relname <> 'audit_events_default'
        ORDER BY 2`,
    );
    expect(ranges.map((r) => r.name)).toEqual(children);
    ranges.forEach((r, i) => {
      const y = r.name.slice(14, 18);
      const m = r.name.slice(19, 21);
      expect(r.lo).toBe(`${y}-${m}-01 00:00`);
      if (i > 0) expect(r.lo).toBe(ranges[i - 1]?.hi);
    });
  });

  it('every table and every partition: ENABLE + FORCE RLS and exactly the tenant_isolation template policy', async () => {
    const rels = [...TABLES, 'audit_events_default', ...children].sort();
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
      [rels],
    );
    expect(rows).toEqual(
      rels.map((t) => ({
        t,
        rls: true,
        force: true,
        pol: 'tenant_isolation',
        qual: POLICY,
        chk: POLICY,
      })),
    );
  });

  it('grants exactly the §6.2.4 privileges; no grants on partition children; other roles denied', async () => {
    const rows = await q<{ grantee: string; t: string; p: string }>(
      `SELECT grantee, table_name AS t, string_agg(privilege_type, ',' ORDER BY privilege_type) AS p
         FROM information_schema.role_table_grants
        WHERE table_schema = 'app' AND table_name LIKE 'audit\\_%' AND grantee <> 'migrator'
        GROUP BY grantee, table_name ORDER BY grantee, table_name`,
    );
    expect(rows).toEqual([
      { grantee: 'analytics_ro', t: 'audit_events', p: 'SELECT' },
      { grantee: 'app_rw', t: 'audit_chain_heads', p: 'INSERT,SELECT,UPDATE' },
      { grantee: 'app_rw', t: 'audit_events', p: 'INSERT,SELECT' },
      { grantee: 'app_rw', t: 'audit_exports', p: 'INSERT,SELECT' },
      { grantee: 'app_rw', t: 'audit_pending', p: 'DELETE,INSERT,SELECT' },
    ]);
    for (const role of ['control_rw', 'platform_ro'] as const)
      for (const t of TABLES)
        expect(
          `${role}:${t}:${await sqlState(withClient(c().url(role), (m) => m.query(`SELECT 1 FROM app.${t}`)))}`,
        ).toBe(`${role}:${t}:42501`);
    for (const t of ['audit_pending', 'audit_chain_heads', 'audit_exports'])
      expect(
        `analytics_ro:${t}:${await sqlState(withClient(c().url('analytics_ro'), (m) => m.query(`SELECT 1 FROM app.${t}`)))}`,
      ).toBe(`analytics_ro:${t}:42501`);
    // Direct access to a partition child is denied to the runtime role (§6.3, TEST-013).
    for (const child of ['audit_events_default', children[0]])
      expect(await sqlState(inTenant(A, (cl) => cl.query(`SELECT 1 FROM app.${child}`)))).toBe(
        '42501',
      );
  });

  it('analytics_ro reads audit_events only through RLS: nothing without a tenant context, own tenant with one', async () => {
    const ro = new pg.Pool({ connectionString: c().url('analytics_ro'), max: 1 });
    try {
      const none = await withClient(c().url('analytics_ro'), async (m) =>
        Number((await m.query('SELECT count(*) AS n FROM app.audit_events')).rows[0].n),
      );
      expect(none).toBe(0);
      const own = await withTenantContext(
        ro,
        A,
        async (cl) => (await cl.query('SELECT DISTINCT tenant_id FROM app.audit_events')).rows,
      );
      expect(own).toEqual([{ tenant_id: A }]);
      // analytics_ro is a read-only role (25006); forcing a READ WRITE transaction still fails on
      // privilege (42501), so the denial does not rest on the session setting alone.
      expect(
        await sqlState(
          withTenantContext(ro, A, (cl) => cl.query(insertSql.audit_events(A, idFor(A, 9), 9))),
        ),
      ).toBe('25006');
      expect(
        await sqlState(
          withClient(c().url('analytics_ro'), async (m) => {
            await m.query('BEGIN READ WRITE');
            await m.query("SELECT set_config('app.current_tenant', $1, true)", [A]);
            await m.query(insertSql.audit_events(A, idFor(A, 9), 9));
          }),
        ),
      ).toBe('42501');
    } finally {
      await ro.end();
    }
  });

  it('routes a row stamped in the current month to its monthly child and an out-of-window row to DEFAULT', async () => {
    await inTenant(A, async (cl) => {
      await cl.query(insertSql.audit_events(A, idFor(A, 2), 2));
      await cl.query(insertSql.audit_events(A, idFor(A, 3), 3, `'2099-01-15 00:00:00+00'`));
    });
    const rows = await withTenantContext(
      ownerPool,
      A,
      async (cl) =>
        (
          await cl.query(`SELECT seq::int, tableoid::regclass::text AS part FROM app.audit_events
                        WHERE seq IN (2, 3) ORDER BY seq`)
        ).rows,
    );
    expect(rows).toEqual([
      { seq: 2, part: `app.${children[0]}` },
      { seq: 3, part: 'app.audit_events_default' },
    ]);
  });

  describe.each(TABLES)('app.%s tenant isolation as app_rw', (table) => {
    const anyInsert = (t: string, n: number) =>
      table === 'audit_chain_heads'
        ? insertSql.audit_chain_heads(t)
        : table === 'audit_events'
          ? insertSql.audit_events(t, idFor(t, n), n)
          : insertSql[table](t, idFor(t, n));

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
      // Only audit_chain_heads grants UPDATE and only audit_pending grants DELETE (§6.2.4); everywhere
      // else the privilege itself is missing, so the statement fails with 42501 before RLS.
      const upd = inTenant(A, (cl) =>
        cl.query(`UPDATE app.${table} SET tenant_id = tenant_id WHERE tenant_id = $1`, [B]),
      );
      if (table === 'audit_chain_heads') expect((await upd).rowCount).toBe(0);
      else expect(await sqlState(upd)).toBe('42501');
      const del = inTenant(A, (cl) =>
        cl.query(`DELETE FROM app.${table} WHERE tenant_id = $1`, [B]),
      );
      if (table === 'audit_pending') expect((await del).rowCount).toBe(0);
      else expect(await sqlState(del)).toBe('42501');
      const stillThere = await inTenant(
        B,
        async (cl) => (await cl.query(`SELECT count(*)::int AS n FROM app.${table}`)).rows[0].n,
      );
      expect(stillThere).toBeGreaterThan(0);
    });

    it("Tenant A cannot INSERT a row carrying Tenant B's tenant_id (WITH CHECK, 42501)", async () => {
      // audit_chain_heads: B already has a head, so use a fresh tenant id to reach the policy check.
      const other = table === 'audit_chain_heads' ? '00000000-0000-7000-8000-0000000000cc' : B;
      expect(await sqlState(inTenant(A, (cl) => cl.query(anyInsert(other, 77))))).toBe('42501');
    });

    it('without a tenant context nothing is visible and nothing can be written', async () => {
      const visible = await withClient(c().url('app_rw'), async (m) =>
        Number((await m.query(`SELECT count(*) AS n FROM app.${table}`)).rows[0].n),
      );
      expect(visible).toBe(0);
      expect(await sqlState(withClient(c().url('app_rw'), (m) => m.query(anyInsert(A, 88))))).toBe(
        '42501',
      );
    });
  });

  it('audit_chain_heads: Tenant A cannot re-point its own head to Tenant B (42501)', async () => {
    expect(
      await sqlState(
        inTenant(A, (cl) => cl.query(`UPDATE app.audit_chain_heads SET tenant_id = $1`, [B])),
      ),
    ).toBe('42501');
  });

  it('audit_chain_heads: a new head starts at the §6.2.4 genesis defaults (seq 0, 32 zero bytes)', async () => {
    const t = '00000000-0000-7000-8000-0000000000dd';
    const [row] = await inTenant(t, async (cl) => {
      await cl.query(insertSql.audit_chain_heads(t));
      return (
        await cl.query(`SELECT last_seq::int, '\\x' || encode(last_hash, 'hex') AS h, last_exported_seq::int,
                               last_chained_at, last_exported_at FROM app.audit_chain_heads`)
      ).rows;
    });
    expect(row).toEqual({
      last_seq: 0,
      h: ZERO32,
      last_exported_seq: 0,
      last_chained_at: null,
      last_exported_at: null,
    });
  });

  it('immutability: the owning role is stopped by the reject_mutation triggers (EMS_LEDGER_IMMUTABLE)', async () => {
    const asOwner = (sql: string) => err(withTenantContext(ownerPool, A, (cl) => cl.query(sql)));
    const cases = {
      eventsUpdate: await asOwner(`UPDATE app.audit_events SET reason = 'x'`),
      eventsDelete: await asOwner(`DELETE FROM app.audit_events`),
      eventsTruncate: await asOwner(`TRUNCATE app.audit_events`),
      exportsUpdate: await asOwner(`UPDATE app.audit_exports SET object_key = 'x'`),
      exportsDelete: await asOwner(`DELETE FROM app.audit_exports`),
    };
    for (const [name, e] of Object.entries(cases))
      expect(`${name}:${e.code}:${e.message}`).toBe(`${name}:P0001:EMS_LEDGER_IMMUTABLE`);
    const intact = await inTenant(A, async (cl) => ({
      events: (await cl.query('SELECT count(*)::int AS n FROM app.audit_events')).rows[0].n,
      exports: (await cl.query('SELECT count(*)::int AS n FROM app.audit_exports')).rows[0].n,
    }));
    expect(intact.events).toBeGreaterThan(0);
    expect(intact.exports).toBeGreaterThan(0);
  });

  it('immutability: app_rw holds no UPDATE / DELETE / TRUNCATE on audit_events, even on its own rows', async () => {
    for (const sql of [
      `UPDATE app.audit_events SET reason = 'x'`,
      `DELETE FROM app.audit_events`,
      `TRUNCATE app.audit_events`,
      `UPDATE app.audit_pending SET reason = 'x'`,
    ])
      expect(`${sql}:${await sqlState(inTenant(A, (cl) => cl.query(sql)))}`).toBe(`${sql}:42501`);
  });

  it('mutation check: with the audit_events policy weakened to USING (true) the cross-tenant SELECT assertion fails', async () => {
    const crossCount = () =>
      inTenant(
        A,
        async (cl) =>
          (
            await cl.query(`SELECT count(*)::int AS n FROM app.audit_events WHERE tenant_id = $1`, [
              B,
            ])
          ).rows[0].n,
      );
    expect(await crossCount()).toBe(0);
    await q(`ALTER POLICY tenant_isolation ON app.audit_events USING (true)`);
    try {
      expect(await crossCount()).toBeGreaterThan(0); // the isolation test would now catch the leak
    } finally {
      await q(
        `ALTER POLICY tenant_isolation ON app.audit_events USING (tenant_id = app.current_tenant())`,
      );
    }
    expect(await crossCount()).toBe(0);
    const [p] = await q<{ qual: string }>(
      `SELECT pg_get_expr(polqual, polrelid) AS qual FROM pg_policy
        WHERE polrelid = 'app.audit_events'::regclass AND polname = 'tenant_isolation'`,
    );
    expect(p?.qual).toBe(POLICY);
  });

  it('enforces the §6.2.4 CHECK / PRIMARY KEY / UNIQUE constraints', async () => {
    const id = idFor(A, 50);
    const p = insertSql.audit_pending(A, id);
    const e = insertSql.audit_events(A, id, 50);
    const x = insertSql.audit_exports(A, idFor(A, 51), 50);
    const bad: Record<string, string> = {
      actorType: p.replace(`'USER'`, `'ROBOT'`),
      actionShape: p.replace(`'org.unit.move'`, `'Org.Unit'`),
      beforeHashLen: p.replace(H('11'), `'\\x00'::bytea`),
      afterHashLen: p.replace(H('22'), `'\\x00'::bytea`),
      sourceChannel: p.replace(`'API')`, `'FAX')`),
      pendingPkDup: insertSql.audit_pending(A, idFor(A, 1)),
      seqZero: e.replace(`, 50, 'USER'`, `, 0, 'USER'`),
      prevHashLen: e.replace(H('00'), `'\\x00'::bytea`),
      hashLen: e.replace(H('33'), `'\\x00'::bytea`),
      // Same (tenant_id, seq, at) twice in one transaction: the second insert violates the PK.
      eventsPkDup: `${insertSql.audit_events(A, idFor(A, 1), 77, `'2099-03-01 00:00:00+00'`)};
        ${insertSql.audit_events(A, idFor(A, 1), 77, `'2099-03-01 00:00:00+00'`)}`,
      exportsRange: x.replace(`50, 50,`, `50, 49,`),
      exportsFromSeqDup: insertSql.audit_exports(A, idFor(A, 52), 1),
      headDup: insertSql.audit_chain_heads(A),
    };
    const got: Record<string, string> = {};
    for (const [name, sql] of Object.entries(bad))
      got[name] = await sqlState(inTenant(A, (cl) => cl.query(sql)));
    expect(got).toEqual({
      actorType: '23514',
      actionShape: '23514',
      beforeHashLen: '23514',
      afterHashLen: '23514',
      sourceChannel: '23514',
      pendingPkDup: '23505',
      seqZero: '23514',
      prevHashLen: '23514',
      hashLen: '23514',
      eventsPkDup: '23505',
      exportsRange: '23514',
      exportsFromSeqDup: '23505',
      headDup: '23505',
    });
  });

  it('rolls back to 0004 and re-applies cleanly (repeatable); reject_mutation() from 0001 survives', async () => {
    await pool.end();
    await ownerPool.end();
    await migrateDown(c().url('migrator'), { target: 4 });
    expect(
      await q(`SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'app' AND relname LIKE 'audit\\_%'`),
    ).toEqual([]);
    expect(
      await q(`SELECT 1 FROM pg_proc WHERE oid = 'app.reject_mutation'::regproc`),
    ).toHaveLength(1);
    await migrateUp(c().url('migrator'));
    expect(
      await q(`SELECT 1 FROM pg_tables WHERE schemaname = 'app' AND tablename = ANY($1)`, [TABLES]),
    ).toHaveLength(4); // pg_tables lists ordinary and partitioned (relkind 'p') tables
    expect(
      await q(`SELECT 1 FROM pg_inherits WHERE inhparent = 'app.audit_events'::regclass`),
    ).toHaveLength(14);
    pool = new pg.Pool({ connectionString: c().url('app_rw'), max: 4 });
    ownerPool = new pg.Pool({ connectionString: c().url('migrator'), max: 2 });
  });
});
