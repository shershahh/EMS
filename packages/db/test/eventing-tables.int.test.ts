// Integration test (needs Docker): S03-C1 — migration 0004 idempotency / outbox / inbox
// (R0 LLD §6.4 row 0004; §6.2 LLD-R0-DB-025, -026, -027). Security proof runs as the RUNTIME role
// app_rw through the established transaction-local tenant context (§5.4.1 / §6.3), never as owner:
// own-row access, cross-tenant SELECT / UPDATE / DELETE / INSERT-spoof / re-point, no-context deny,
// and a policy-mutation check showing the cross-tenant assertion fails when isolation is broken.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateDown, migrateUp } from '../src/migrate.js';
import { startCluster, withClient, type TestCluster } from './support/cluster.js';
import { withTenantContext } from './support/tenant-context.js';

const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';
const POLICY = '(tenant_id = app.current_tenant())';
const SHA = `'\\x${'11'.repeat(32)}'::bytea`;

// One valid row per table, parameterised by tenant and a distinguishing id.
const insertSql = {
  outbox_events: (t: string, id: string) =>
    `INSERT INTO app.outbox_events (tenant_id, id, aggregate_type, aggregate_id, seq, event_type,
       event_version, payload, correlation_id)
     VALUES ('${t}', '${id}', 'probe', '${id}', 1, 'probe.thing.created', 1, '{}', 'corr')`,
  inbox_events: (t: string, id: string) =>
    `INSERT INTO app.inbox_events (tenant_id, consumer_name, event_id) VALUES ('${t}', 'probe', '${id}')`,
  idempotency_keys: (t: string, id: string) =>
    `INSERT INTO app.idempotency_keys (tenant_id, actor_id, idem_key, method, route, request_sha256,
       state, locked_until, expires_at)
     VALUES ('${t}', 'actor', 'key-${id.slice(-8)}', 'POST', '/r', ${SHA}, 'IN_PROGRESS',
       now() + interval '15 seconds', now() + interval '24 hours')`,
} as const;
type Table = keyof typeof insertSql;
const TABLES = Object.keys(insertSql).sort() as Table[];
// A column every table has and app_rw may UPDATE where UPDATE is granted.
const updateSql: Partial<Record<Table, string>> = {
  outbox_events: `UPDATE app.outbox_events SET attempts = attempts + 1`,
  idempotency_keys: `UPDATE app.idempotency_keys SET state = 'COMPLETED'`,
};

describe('S03-C1 migration 0004: idempotency, outbox, inbox', () => {
  let cluster: TestCluster | undefined;
  let pool: pg.Pool;
  const c = (): TestCluster => {
    if (!cluster) throw new Error('cluster did not start');
    return cluster;
  };
  const q = <T extends object>(sql: string, params: unknown[] = []) =>
    withClient(c().url('migrator'), async (m) => (await m.query<T>(sql, params)).rows);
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

  beforeAll(async () => {
    cluster = await startCluster();
    await migrateUp(cluster.url('migrator'));
    pool = new pg.Pool({ connectionString: cluster.url('app_rw'), max: 4 });
    // Each tenant writes its own rows through the runtime role (owner is bound by FORCE RLS too).
    for (const t of [A, B])
      for (const table of TABLES)
        await inTenant(t, (cl) => cl.query(insertSql[table](t, idFor(t, 1))));
  });
  afterAll(async () => {
    await pool?.end();
    await cluster?.stop();
  });

  it('applies 0003 before 0004 (contiguous runner, CONF-IMPL-R0-03)', async () => {
    const rows = await q<{ version: number }>(
      'SELECT version FROM ems_migrations.applied ORDER BY applied_at, version',
    );
    const versions = rows.map((r) => Number(r.version));
    expect(versions.indexOf(3)).toBeGreaterThan(-1);
    expect(versions.indexOf(4)).toBeGreaterThan(versions.indexOf(3));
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
      [TABLES],
    );
    expect(rows).toEqual(
      TABLES.map((t) => ({
        t,
        rls: true,
        force: true,
        pol: 'tenant_isolation',
        qual: POLICY,
        chk: POLICY,
      })),
    );
  });

  it('grants exactly the §6.2 privileges to app_rw and nothing to the other runtime roles', async () => {
    const rows = await q<{ grantee: string; t: string; p: string }>(
      `SELECT grantee, table_name AS t, string_agg(privilege_type, ',' ORDER BY privilege_type) AS p
         FROM information_schema.role_table_grants
        WHERE table_schema = 'app' AND table_name = ANY($1) AND grantee <> 'migrator'
        GROUP BY grantee, table_name ORDER BY grantee, table_name`,
      [TABLES],
    );
    expect(rows).toEqual([
      { grantee: 'app_rw', t: 'idempotency_keys', p: 'DELETE,INSERT,SELECT,UPDATE' },
      { grantee: 'app_rw', t: 'inbox_events', p: 'DELETE,INSERT,SELECT' },
      { grantee: 'app_rw', t: 'outbox_events', p: 'DELETE,INSERT,SELECT,UPDATE' },
    ]);
    for (const role of ['analytics_ro', 'control_rw', 'platform_ro'] as const)
      for (const t of TABLES)
        expect(
          `${role}:${t}:${await sqlState(withClient(c().url(role), (m) => m.query(`SELECT 1 FROM app.${t}`)))}`,
        ).toBe(`${role}:${t}:42501`);
  });

  describe.each(TABLES)('app.%s tenant isolation as app_rw', (table) => {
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

    it("Tenant A cannot UPDATE or DELETE Tenant B's rows (0 rows affected)", async () => {
      const upd = updateSql[table];
      if (upd) {
        const r = await inTenant(A, (cl) => cl.query(`${upd} WHERE tenant_id = $1`, [B]));
        expect(r.rowCount).toBe(0);
      } else {
        // inbox_events: UPDATE is not granted at all (§6.2) — privilege error, not 0 rows.
        expect(
          await sqlState(
            inTenant(A, (cl) => cl.query(`UPDATE app.${table} SET consumer_name = 'x'`)),
          ),
        ).toBe('42501');
      }
      const d = await inTenant(A, (cl) =>
        cl.query(`DELETE FROM app.${table} WHERE tenant_id = $1`, [B]),
      );
      expect(d.rowCount).toBe(0);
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

  it('outbox / idempotency: Tenant A cannot re-point its own row to Tenant B (42501)', async () => {
    expect(
      await sqlState(
        inTenant(A, (cl) => cl.query(`UPDATE app.outbox_events SET tenant_id = $1`, [B])),
      ),
    ).toBe('42501');
    expect(
      await sqlState(
        inTenant(A, (cl) => cl.query(`UPDATE app.idempotency_keys SET tenant_id = $1`, [B])),
      ),
    ).toBe('42501');
  });

  it('mutation check: with the policy weakened to USING (true) the cross-tenant SELECT assertion fails', async () => {
    const crossCount = () =>
      inTenant(
        A,
        async (cl) =>
          (
            await cl.query(
              `SELECT count(*)::int AS n FROM app.outbox_events WHERE tenant_id = $1`,
              [B],
            )
          ).rows[0].n,
      );
    expect(await crossCount()).toBe(0);
    await q(`ALTER POLICY tenant_isolation ON app.outbox_events USING (true)`);
    try {
      expect(await crossCount()).toBeGreaterThan(0); // the isolation test would now catch the leak
    } finally {
      await q(
        `ALTER POLICY tenant_isolation ON app.outbox_events USING (tenant_id = app.current_tenant())`,
      );
    }
    expect(await crossCount()).toBe(0);
    const [p] = await q<{ qual: string }>(
      `SELECT pg_get_expr(polqual, polrelid) AS qual FROM pg_policy
        WHERE polrelid = 'app.outbox_events'::regclass AND polname = 'tenant_isolation'`,
    );
    expect(p?.qual).toBe(POLICY);
  });

  it('enforces the §6.2 CHECK / UNIQUE constraints', async () => {
    const id = idFor(A, 50);
    const bad: Record<string, string> = {
      seqZero: insertSql
        .outbox_events(A, id)
        .replace("'probe', '" + id + "', 1,", `'probe', '${id}', 0,`),
      payloadTooBig: insertSql
        .outbox_events(A, id)
        .replace(`'{}'`, `jsonb_build_object('x', repeat('a', 70000))`),
      aggregateSeqDup: insertSql
        .outbox_events(A, idFor(A, 51))
        .replace(`'${idFor(A, 51)}', 1,`, `'${idFor(A, 1)}', 1,`),
      inboxDup: insertSql.inbox_events(A, idFor(A, 1)),
      keyTooShort: insertSql.idempotency_keys(A, id).replace(`'key-${id.slice(-8)}'`, `'short'`),
      shaLength: insertSql.idempotency_keys(A, id).replace(SHA, `'\\x00'::bytea`),
      stateValue: insertSql.idempotency_keys(A, id).replace(`'IN_PROGRESS'`, `'DONE'`),
    };
    const got: Record<string, string> = {};
    for (const [name, sql] of Object.entries(bad))
      got[name] = await sqlState(inTenant(A, (cl) => cl.query(sql)));
    expect(got).toEqual({
      seqZero: '23514',
      payloadTooBig: '23514',
      aggregateSeqDup: '23505',
      inboxDup: '23505',
      keyTooShort: '23514',
      shaLength: '23514',
      stateValue: '23514',
    });
  });

  it('rolls back to 0003 and re-applies cleanly (repeatable)', async () => {
    await pool.end();
    await migrateDown(c().url('migrator'), { target: 3 });
    expect(
      await q(`SELECT 1 FROM pg_tables WHERE schemaname = 'app' AND tablename = ANY($1)`, [TABLES]),
    ).toEqual([]);
    await migrateUp(c().url('migrator'));
    expect(
      await q(`SELECT 1 FROM pg_tables WHERE schemaname = 'app' AND tablename = ANY($1)`, [TABLES]),
    ).toHaveLength(3);
    pool = new pg.Pool({ connectionString: c().url('app_rw'), max: 4 });
  });
});
