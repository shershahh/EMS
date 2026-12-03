// Integration test (needs Docker): S00-C6 tenant-isolation proof on real PostgreSQL 16.
// Every isolation query runs as `app_rw` (NOSUPERUSER, NOBYPASSRLS) WITHOUT a tenant filter in the SQL,
// so any isolation observed here is enforced by PostgreSQL row-level security, not by the query.
// Contract: R0 LLD §6.2.1 (roles, helper, policy template), §6.3 (fail-closed chain), §5.4.1 (TenantTx
// sets `app.current_tenant` transaction-locally). Each test uses fresh random tenant ids, so tests do
// not depend on order or on each other's rows.
import { randomUUID } from 'node:crypto';

import pg from 'pg';
import { getContainerRuntimeClient } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startPostgres } from './support/postgres.js';
import { withTenantContext } from './support/tenant-context.js';
import {
  APP_ROLE,
  CURRENT_TENANT_BODY,
  OWNER_ROLE,
  POLICY_EXPRESSION,
  PROBE_TABLES,
  applyTenantIsolationFixture,
} from './support/tenant-isolation-fixture.js';

import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';

const INSUFFICIENT_PRIVILEGE = '42501'; // RLS WITH CHECK violation
const FOREIGN_KEY_VIOLATION = '23503';
const INVALID_TEXT_REPRESENTATION = '22P02';

describe('S00-C6 tenant isolation (RLS + transaction-local tenant context)', () => {
  let container: StartedPostgreSqlContainer | undefined;
  let admin: pg.Client | undefined;
  let appRwPassword = '';
  const pools: pg.Pool[] = [];

  const started = (): StartedPostgreSqlContainer => {
    if (!container) throw new Error('PostgreSQL container did not start');
    return container;
  };
  const adminClient = (): pg.Client => {
    if (!admin) throw new Error('admin connection missing');
    return admin;
  };

  /** A pool that logs in as `app_rw`, the tenant-plane runtime role. */
  const appPool = (max: number): pg.Pool => {
    const c = started();
    const pool = new pg.Pool({
      host: c.getHost(),
      port: c.getPort(),
      database: c.getDatabase(),
      user: APP_ROLE,
      password: appRwPassword,
      max,
    });
    pools.push(pool);
    return pool;
  };

  const insertProbe = async (pool: pg.Pool, tenant: string, payload: string): Promise<string> => {
    const id = randomUUID();
    await withTenantContext(pool, tenant, (c) =>
      c.query('INSERT INTO app.c6_probe (tenant_id, id, payload) VALUES ($1, $2, $3)', [
        tenant,
        id,
        payload,
      ]),
    );
    return id;
  };

  /** Every probe row visible in the tenant's context, with NO tenant predicate in the SQL. */
  const visibleRows = (pool: pg.Pool, tenant: string) =>
    withTenantContext(pool, tenant, async (c) => {
      const r = await c.query<{ tenant_id: string; id: string; payload: string }>(
        'SELECT tenant_id, id, payload FROM app.c6_probe ORDER BY payload',
      );
      return r.rows;
    });

  /** Two tenants with two rows each, created through the RLS path. */
  const twoTenants = async (pool: pg.Pool) => {
    const a = randomUUID();
    const b = randomUUID();
    const a1 = await insertProbe(pool, a, 'a1');
    const a2 = await insertProbe(pool, a, 'a2');
    const b1 = await insertProbe(pool, b, 'b1');
    const b2 = await insertProbe(pool, b, 'b2');
    return { a, b, a1, a2, b1, b2 };
  };

  beforeAll(async () => {
    container = await startPostgres();
    admin = new pg.Client({ connectionString: container.getConnectionUri() });
    await admin.connect();
    appRwPassword = await applyTenantIsolationFixture(admin);
  });

  afterAll(async () => {
    await Promise.all(pools.map((p) => p.end()));
    await admin?.end();
    if (!container) return;
    const id = container.getId();
    await container.stop();
    const runtime = await getContainerRuntimeClient();
    await expect(runtime.container.inspect(runtime.container.getById(id))).rejects.toThrow();
  });

  describe('frozen contract shape (R0 LLD §6.2.1)', () => {
    it('runtime and owner roles are neither superuser nor BYPASSRLS', async () => {
      const r = await adminClient().query<{
        rolname: string;
        rolsuper: boolean;
        rolbypassrls: boolean;
      }>(
        'SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = ANY($1) ORDER BY 1',
        [[APP_ROLE, OWNER_ROLE]],
      );
      expect(r.rows).toEqual([
        { rolname: APP_ROLE, rolsuper: false, rolbypassrls: false },
        { rolname: OWNER_ROLE, rolsuper: false, rolbypassrls: false },
      ]);
    });

    it('tests really connect as app_rw (not the container superuser)', async () => {
      const r = await appPool(1).query<{ who: string; su: string }>(
        "SELECT current_user AS who, current_setting('is_superuser') AS su",
      );
      expect(r.rows[0]).toEqual({ who: APP_ROLE, su: 'off' });
    });

    it('every probe table has ENABLE + FORCE RLS, owned by migrator', async () => {
      const r = await adminClient().query<{
        relname: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
        owner: string;
      }>(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, pg_get_userbyid(c.relowner) AS owner
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'app' AND c.relkind = 'r' ORDER BY 1`,
      );
      expect(r.rows).toEqual(
        PROBE_TABLES.map((relname) => ({
          relname,
          relrowsecurity: true,
          relforcerowsecurity: true,
          owner: OWNER_ROLE,
        })),
      );
    });

    it('each table has exactly the tenant_isolation template policy', async () => {
      const r = await adminClient().query<{
        tablename: string;
        policyname: string;
        cmd: string;
        permissive: string;
        qual: string;
        with_check: string;
      }>(
        `SELECT tablename, policyname, cmd, permissive, qual, with_check
           FROM pg_policies WHERE schemaname = 'app' ORDER BY 1`,
      );
      expect(r.rows).toEqual(
        PROBE_TABLES.map((tablename) => ({
          tablename,
          policyname: 'tenant_isolation',
          cmd: 'ALL',
          permissive: 'PERMISSIVE',
          qual: POLICY_EXPRESSION,
          with_check: POLICY_EXPRESSION,
        })),
      );
    });

    it('app.current_tenant() is the Blueprint expression, STABLE', async () => {
      const r = await adminClient().query<{ body: string; volatility: string }>(
        `SELECT btrim(p.prosrc) AS body, p.provolatile AS volatility
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'app' AND p.proname = 'current_tenant'`,
      );
      expect(r.rows).toEqual([{ body: CURRENT_TENANT_BODY, volatility: 's' }]);
    });
  });

  describe('cross-tenant access (forced RLS, no tenant filter in SQL)', () => {
    it('A: Tenant A sees exactly its own rows', async () => {
      const pool = appPool(2);
      const t = await twoTenants(pool);
      const rows = await visibleRows(pool, t.a);
      expect(rows.map((r) => r.id).sort()).toEqual([t.a1, t.a2].sort());
      expect(rows.every((r) => r.tenant_id === t.a)).toBe(true);
    });

    it("B: Tenant A cannot read Tenant B's row even by its primary key", async () => {
      const pool = appPool(2);
      const t = await twoTenants(pool);
      const r = await withTenantContext(pool, t.a, (c) =>
        c.query('SELECT * FROM app.c6_probe WHERE id = $1', [t.b1]),
      );
      expect(r.rowCount).toBe(0);
    });

    it("C: Tenant A cannot update or delete Tenant B's rows (0 rows affected)", async () => {
      const pool = appPool(2);
      const t = await twoTenants(pool);
      const affected = await withTenantContext(pool, t.a, async (c) => {
        const u = await c.query("UPDATE app.c6_probe SET payload = 'hijacked' WHERE id = $1", [
          t.b1,
        ]);
        const uAll = await c.query("UPDATE app.c6_probe SET payload = payload || '-touched'");
        const d = await c.query('DELETE FROM app.c6_probe WHERE id = $1', [t.b2]);
        return { u: u.rowCount, uAll: uAll.rowCount, d: d.rowCount };
      });
      // The unfiltered UPDATE touches only A's two rows.
      expect(affected).toEqual({ u: 0, uAll: 2, d: 0 });
      const bRows = await visibleRows(pool, t.b);
      expect(bRows.map((r) => r.payload)).toEqual(['b1', 'b2']);
    });

    it('C: Tenant A cannot insert a row for Tenant B or move its row to Tenant B (42501)', async () => {
      const pool = appPool(2);
      const t = await twoTenants(pool);
      await expect(
        withTenantContext(pool, t.a, (c) =>
          c.query("INSERT INTO app.c6_probe (tenant_id, id, payload) VALUES ($1, $2, 'x')", [
            t.b,
            randomUUID(),
          ]),
        ),
      ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
      await expect(
        withTenantContext(pool, t.a, (c) =>
          c.query('UPDATE app.c6_probe SET tenant_id = $1 WHERE id = $2', [t.b, t.a1]),
        ),
      ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
      expect((await visibleRows(pool, t.b)).map((r) => r.payload)).toEqual(['b1', 'b2']);
    });

    it('D: isolation is symmetric — Tenant B sees only its rows', async () => {
      const pool = appPool(2);
      const t = await twoTenants(pool);
      const rows = await visibleRows(pool, t.b);
      expect(rows.map((r) => r.id).sort()).toEqual([t.b1, t.b2].sort());
      const r = await withTenantContext(pool, t.b, (c) =>
        c.query('SELECT * FROM app.c6_probe WHERE id = ANY($1)', [[t.a1, t.a2]]),
      );
      expect(r.rowCount).toBe(0);
    });

    it("composite FK: Tenant A cannot reference Tenant B's parent row (23503)", async () => {
      const pool = appPool(2);
      const t = await twoTenants(pool);
      // Positive control: a same-tenant reference works.
      await withTenantContext(pool, t.a, (c) =>
        c.query('INSERT INTO app.c6_probe_child (tenant_id, id, probe_id) VALUES ($1, $2, $3)', [
          t.a,
          randomUUID(),
          t.a1,
        ]),
      );
      await expect(
        withTenantContext(pool, t.a, (c) =>
          c.query('INSERT INTO app.c6_probe_child (tenant_id, id, probe_id) VALUES ($1, $2, $3)', [
            t.a,
            randomUUID(),
            t.b1,
          ]),
        ),
      ).rejects.toMatchObject({ code: FOREIGN_KEY_VIOLATION });
    });
  });

  describe('E: missing or invalid tenant context fails closed (LLD §6.2.1, §6.3)', () => {
    it('no context: reads return zero rows, updates and deletes affect nothing', async () => {
      const pool = appPool(1);
      await twoTenants(pool);
      const sel = await pool.query('SELECT * FROM app.c6_probe');
      const upd = await pool.query("UPDATE app.c6_probe SET payload = 'x'");
      const del = await pool.query('DELETE FROM app.c6_probe');
      expect([sel.rowCount, upd.rowCount, del.rowCount]).toEqual([0, 0, 0]);
    });

    it('no context: writes are rejected (42501)', async () => {
      const pool = appPool(1);
      await expect(
        pool.query("INSERT INTO app.c6_probe (tenant_id, id, payload) VALUES ($1, $2, 'x')", [
          randomUUID(),
          randomUUID(),
        ]),
      ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    });

    it('a transaction that never sets the context sees zero rows', async () => {
      const pool = appPool(1);
      await twoTenants(pool);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const r = await client.query('SELECT * FROM app.c6_probe');
        await client.query('ROLLBACK');
        expect(r.rowCount).toBe(0);
      } finally {
        client.release();
      }
    });

    it("an empty-string context ('') is treated as unset: zero rows", async () => {
      const pool = appPool(1);
      await twoTenants(pool);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.current_tenant', '', true)");
        const r = await client.query('SELECT * FROM app.c6_probe');
        await client.query('ROLLBACK');
        expect(r.rowCount).toBe(0);
      } finally {
        client.release();
      }
    });

    it('a non-UUID context raises an error instead of matching anything (22P02)', async () => {
      const pool = appPool(1);
      await twoTenants(pool);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.current_tenant', 'not-a-uuid', true)");
        await expect(client.query('SELECT * FROM app.c6_probe')).rejects.toMatchObject({
          code: INVALID_TEXT_REPRESENTATION,
        });
        await client.query('ROLLBACK');
      } finally {
        client.release();
      }
    });

    it('FORCE RLS binds the table owner too: migrator without context sees zero rows', async () => {
      const pool = appPool(1);
      const t = await twoTenants(pool);
      const c = adminClient();
      await c.query('BEGIN');
      try {
        await c.query(`SET LOCAL ROLE ${OWNER_ROLE}`);
        const none = await c.query('SELECT * FROM app.c6_probe');
        await c.query("SELECT set_config('app.current_tenant', $1, true)", [t.a]);
        const own = await c.query<{ tenant_id: string }>('SELECT tenant_id FROM app.c6_probe');
        expect(none.rowCount).toBe(0);
        expect(own.rows.map((r) => r.tenant_id)).toEqual([t.a, t.a]);
      } finally {
        await c.query('ROLLBACK');
      }
    });
  });

  describe('tenant-context lifecycle on pooled connections', () => {
    const contextAndPid = (c: pg.PoolClient | pg.Pool) =>
      c
        .query<{ pid: number; ctx: string | null }>(
          "SELECT pg_backend_pid() AS pid, current_setting('app.current_tenant', true) AS ctx",
        )
        .then((r) => r.rows[0]);

    it('context ends with the transaction: the same connection is clean afterwards', async () => {
      const pool = appPool(1);
      const t = await twoTenants(pool);
      const inside = await withTenantContext(pool, t.a, contextAndPid);
      const after = await contextAndPid(pool);
      // Same physical backend (max 1), so a session-level leak would be visible here.
      expect(after?.pid).toBe(inside?.pid);
      expect(inside?.ctx).toBe(t.a);
      expect(after?.ctx === null || after?.ctx === '').toBe(true);
      expect((await pool.query('SELECT * FROM app.c6_probe')).rowCount).toBe(0);
    });

    it("A then B on one reused connection: B never inherits A's context", async () => {
      const pool = appPool(1);
      const t = await twoTenants(pool);
      const first = await withTenantContext(pool, t.a, contextAndPid);
      const second = await withTenantContext(pool, t.b, async (c) => ({
        ...(await contextAndPid(c)),
        rows: (await c.query<{ tenant_id: string }>('SELECT tenant_id FROM app.c6_probe')).rows,
      }));
      expect(second.pid).toBe(first?.pid);
      expect(second.ctx).toBe(t.b);
      expect(second.rows.map((r) => r.tenant_id)).toEqual([t.b, t.b]);
    });

    it('error path: a failed transaction rolls back and leaves no context behind', async () => {
      const pool = appPool(1);
      const t = await twoTenants(pool);
      const ghost = randomUUID();
      let pidInside: number | undefined;
      await expect(
        withTenantContext(pool, t.a, async (c) => {
          pidInside = (await contextAndPid(c))?.pid;
          await c.query("INSERT INTO app.c6_probe (tenant_id, id, payload) VALUES ($1, $2, 'g')", [
            t.a,
            ghost,
          ]);
          throw new Error('handler failure');
        }),
      ).rejects.toThrow('handler failure');

      const after = await contextAndPid(pool);
      expect(after?.pid).toBe(pidInside);
      expect(after?.ctx === null || after?.ctx === '').toBe(true);
      expect((await visibleRows(pool, t.a)).map((r) => r.id)).not.toContain(ghost);
    });

    it('error path: a database error inside the transaction also leaves no context', async () => {
      const pool = appPool(1);
      const t = await twoTenants(pool);
      await expect(
        withTenantContext(pool, t.a, (c) =>
          c.query("INSERT INTO app.c6_probe (tenant_id, id, payload) VALUES ($1, $2, 'x')", [
            t.b,
            randomUUID(),
          ]),
        ),
      ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
      const after = await contextAndPid(pool);
      expect(after?.ctx === null || after?.ctx === '').toBe(true);
      expect((await pool.query('SELECT * FROM app.c6_probe')).rowCount).toBe(0);
    });

    it('concurrent interleaved tenants on a small pool never see each other', async () => {
      const pool = appPool(3);
      const t = await twoTenants(pool);
      const runs = Array.from({ length: 60 }, (_, i) => (i % 2 === 0 ? t.a : t.b));
      const results = await Promise.all(
        runs.map((tenant) =>
          withTenantContext(pool, tenant, async (c) => {
            await c.query('SELECT pg_sleep(0.005)'); // hold the connection so transactions overlap
            const ctx = await contextAndPid(c);
            const rows = await c.query<{ tenant_id: string }>('SELECT tenant_id FROM app.c6_probe');
            return {
              tenant,
              pid: ctx?.pid,
              ctx: ctx?.ctx,
              seen: rows.rows.map((r) => r.tenant_id),
            };
          }),
        ),
      );
      for (const r of results) {
        expect(r.ctx).toBe(r.tenant);
        expect(r.seen).toEqual([r.tenant, r.tenant]);
      }
      // 60 transactions over at most 3 backends: connections were reused across tenants.
      const pids = new Set(results.map((r) => r.pid));
      expect(pids.size).toBeLessThanOrEqual(3);
      expect(
        [...pids].some(
          (pid) => new Set(results.filter((r) => r.pid === pid).map((r) => r.tenant)).size === 2,
        ),
      ).toBe(true);
    });
  });
});
