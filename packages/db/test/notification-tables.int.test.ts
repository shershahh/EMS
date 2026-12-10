// Integration test (needs Docker): S11-C1 — migration 0012 notification tables (R0 LLD §6.4 row 0012;
// §6.2 LLD-R0-DB-043..046). All four are app tables: the security proof runs as the RUNTIME role app_rw
// through the transaction-local tenant context (§5.4.1 / §6.3), never as owner: own rows, cross-tenant
// SELECT / UPDATE / DELETE / INSERT-spoof / re-point, no-context deny, composite-FK tenant binding to
// user accounts, the dedupe UNIQUE, and a policy-mutation check. app.notifications is the one table
// where app_rw holds DELETE (as printed), so its cross-tenant DELETE must affect 0 rows.
// No seed is asserted: R0 names no notification template keys or bodies (OPEN-DECISION N1).
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateDown, migrateUp } from '../src/migrate.js';
import { startCluster, withClient, type EmsRole, type TestCluster } from './support/cluster.js';
import { withTenantContext } from './support/tenant-context.js';

const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';
const POLICY = '(tenant_id = app.current_tenant())';
const CIPHER = `'\\x0102'::bytea`;
const bidx = (hexByte: string) => `'\\x${hexByte.repeat(32)}'::bytea`;

const APP_TABLES = [
  'notification_channel_configs',
  'notification_template_overrides',
  'notifications',
  'push_subscriptions',
] as const;
type AppTable = (typeof APP_TABLES)[number];
const SORTED = [...APP_TABLES].sort();
const WITH_DELETE: ReadonlySet<AppTable> = new Set(['notifications']);

describe('S11-C1 migration 0012: notification channel configs, template overrides, notifications, push subscriptions', () => {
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
  const U1 = (t: string) => idFor(t, 1); // seeded user account and one row per table

  const insertSql: Record<AppTable, (t: string, id: string, user?: string) => string> = {
    // PK (tenant_id, channel): the seed row takes EMAIL, every other insert IN_APP.
    notification_channel_configs: (t, id) =>
      `INSERT INTO app.notification_channel_configs (tenant_id, channel)
       VALUES ('${t}', '${id.endsWith('0001') ? 'EMAIL' : 'IN_APP'}')`,
    notification_template_overrides: (t, id) =>
      `INSERT INTO app.notification_template_overrides (tenant_id, template_key, channel, locale, body,
         based_on_version, updated_by)
       VALUES ('${t}', 'tpl.k${id.slice(-4)}', 'EMAIL', 'en', 'Hello', 1, '${U1(t)}')`,
    notifications: (t, id, user = U1(t)) =>
      `INSERT INTO app.notifications (tenant_id, id, dedupe_key, recipient_user_id, channel, template_key,
         template_version, locale, category, critical, variables_enc)
       VALUES ('${t}', '${id}', 'dk-${id.slice(-4)}', '${user}', 'IN_APP', 'tpl.k', 1, 'en', 'GENERAL',
         false, ${CIPHER})`,
    push_subscriptions: (t, id, user = U1(t)) =>
      `INSERT INTO app.push_subscriptions (tenant_id, id, user_account_id, endpoint_enc, endpoint_sha256,
         keys_enc)
       VALUES ('${t}', '${id}', '${user}', ${CIPHER}, decode(md5('${t}${id}') || md5('${id}'), 'hex'),
         ${CIPHER})`,
  };
  const updateSql: Record<AppTable, string> = {
    notification_channel_configs: `UPDATE app.notification_channel_configs SET version = version + 1`,
    notification_template_overrides: `UPDATE app.notification_template_overrides SET version = version + 1`,
    notifications: `UPDATE app.notifications SET attempts = attempts + 1`,
    push_subscriptions: `UPDATE app.push_subscriptions SET revoked_at = now()`,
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
  const EXPECTED_GRANTS = {
    app_rw: {
      notification_channel_configs: 'INSERT,SELECT,UPDATE',
      notification_template_overrides: 'INSERT,SELECT,UPDATE',
      notifications: 'DELETE,INSERT,SELECT,UPDATE',
      push_subscriptions: 'INSERT,SELECT,UPDATE',
    },
  };

  beforeAll(async () => {
    cluster = await startCluster();
    await migrateUp(cluster.url('migrator'), { target: 12 });
    pool = new pg.Pool({ connectionString: cluster.url('app_rw'), max: 4 });
    analyticsPool = new pg.Pool({ connectionString: cluster.url('analytics_ro'), max: 2 });
    for (const t of [A, B])
      await inTenant(t, async (cl) => {
        await cl.query(
          `INSERT INTO app.user_accounts (tenant_id, id, login_email_bidx, bidx_key_version, source)
           VALUES ($1, $2, ${bidx('01')}, 1, 'INVITE')`,
          [t, U1(t)],
        );
        for (const table of APP_TABLES) await cl.query(insertSql[table](t, U1(t)));
      });
  });
  afterAll(async () => {
    if (pool && !pool.ended) await pool.end();
    if (analyticsPool && !analyticsPool.ended) await analyticsPool.end();
    await cluster?.stop();
  });

  it('applies 0012 after 0011 (contiguous runner) and seeds no notification templates', async () => {
    const applied = await q<{ version: number }>(
      'SELECT version FROM ems_migrations.applied ORDER BY version',
    );
    expect(applied.map((r) => Number(r.version))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(await q('SELECT count(*)::int AS n FROM ref.notification_templates')).toEqual([
      { n: 0 },
    ]);
  });

  it('each table: ENABLE + FORCE RLS and exactly the tenant_isolation template policy', async () => {
    const rows = await q(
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

  it('grants exactly the §6.2 privileges (app_rw SIU, + DELETE on notifications only; nothing to analytics_ro or control roles)', async () => {
    expect(await grantMatrix()).toEqual(EXPECTED_GRANTS);
    for (const role of ['analytics_ro', 'control_rw', 'platform_ro'] as const)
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

    it("Tenant A cannot UPDATE or DELETE Tenant B's rows (0 rows, or 42501 where DELETE is not granted)", async () => {
      const r = await inTenant(A, (cl) =>
        cl.query(`${updateSql[table]} WHERE tenant_id = $1`, [B]),
      );
      expect(r.rowCount).toBe(0);
      const del = inTenant(A, (cl) =>
        cl.query(`DELETE FROM app.${table} WHERE tenant_id = $1`, [B]),
      );
      if (WITH_DELETE.has(table)) expect((await del).rowCount).toBe(0);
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

  it("composite FKs bind notifications and push subscriptions to the SAME tenant's user account", async () => {
    const onlyB = idFor(B, 5); // same uuid text as idFor(A, 5), which A never creates
    await inTenant(B, (cl) =>
      cl.query(
        `INSERT INTO app.user_accounts (tenant_id, id, login_email_bidx, bidx_key_version, source)
         VALUES ($1, $2, ${bidx('05')}, 1, 'INVITE')`,
        [B, onlyB],
      ),
    );
    const runA = (sql: string) => sqlState(inTenant(A, (cl) => cl.query(sql)));
    expect({
      notification: await runA(insertSql.notifications(A, idFor(A, 6), onlyB)),
      pushSubscription: await runA(insertSql.push_subscriptions(A, idFor(A, 7), onlyB)),
    }).toEqual({ notification: '23503', pushSubscription: '23503' });
  });

  it('mutation check: with the policy weakened to USING (true) the cross-tenant SELECT assertion fails', async () => {
    const crossCount = () =>
      inTenant(
        A,
        async (cl) =>
          (
            await cl.query(
              `SELECT count(*)::int AS n FROM app.notifications WHERE tenant_id = $1`,
              [B],
            )
          ).rows[0].n,
      );
    expect(await crossCount()).toBe(0);
    await q(`ALTER POLICY tenant_isolation ON app.notifications USING (true)`);
    try {
      expect(await crossCount()).toBeGreaterThan(0);
    } finally {
      await q(
        `ALTER POLICY tenant_isolation ON app.notifications USING (tenant_id = app.current_tenant())`,
      );
    }
    expect(await crossCount()).toBe(0);
    const [p] = await q<{ qual: string }>(
      `SELECT pg_get_expr(polqual, polrelid) AS qual FROM pg_policy
        WHERE polrelid = 'app.notifications'::regclass AND polname = 'tenant_isolation'`,
    );
    expect(p?.qual).toBe(POLICY);
  });

  it('enforces the §6.2 CHECK / UNIQUE / PK constraints incl. the per-channel dedupe key', async () => {
    const id = (n: number) => idFor(A, n);
    const n = (k: number) => insertSql.notifications(A, id(k));
    const bad: Record<string, string> = {
      configChannel: `INSERT INTO app.notification_channel_configs (tenant_id, channel) VALUES ('${A}', 'SMS')`,
      configDuplicate: insertSql.notification_channel_configs(A, U1(A)),
      overrideBodyTooLong: insertSql
        .notification_template_overrides(A, id(20))
        .replace(`'Hello'`, `repeat('x', 20001)`),
      overrideStatus: `INSERT INTO app.notification_template_overrides (tenant_id, template_key, channel, locale,
           body, based_on_version, status, updated_by)
         VALUES ('${A}', 'tpl.s', 'EMAIL', 'en', 'b', 1, 'ARCHIVED', '${U1(A)}')`,
      overrideDuplicate: insertSql.notification_template_overrides(A, U1(A)),
      notificationChannel: n(30).replace(`'IN_APP'`, `'SMS'`),
      notificationStatus: n(31)
        .replace(', variables_enc)', ', variables_enc, status)')
        .replace(`${CIPHER})`, `${CIPHER}, 'READ')`),
      notificationDedupeTooLong: n(32).replace(`'dk-0032'`, `repeat('d', 201)`),
      notificationDedupeSameChannel: n(33).replace(`'dk-0033'`, `'dk-0001'`),
      notificationPkDuplicate: insertSql.notifications(A, U1(A)).replace(`'dk-0001'`, `'dk-x'`),
      pushEndpointDuplicate: insertSql
        .push_subscriptions(A, id(40))
        .replace(
          `md5('${A}${id(40)}') || md5('${id(40)}')`,
          `md5('${A}${U1(A)}') || md5('${U1(A)}')`,
        ),
    };
    const got: Record<string, string> = {};
    for (const [name, sql] of Object.entries(bad))
      got[name] = await sqlState(inTenant(A, (cl) => cl.query(sql)));
    expect(got).toEqual({
      configChannel: '23514',
      configDuplicate: '23505',
      overrideBodyTooLong: '23514',
      overrideStatus: '23514',
      overrideDuplicate: '23505',
      notificationChannel: '23514',
      notificationStatus: '23514',
      notificationDedupeTooLong: '23514',
      notificationDedupeSameChannel: '23505',
      notificationPkDuplicate: '23505',
      pushEndpointDuplicate: '23505',
    });
    // The same dedupe key on another channel is a separate delivery row (UNIQUE includes channel).
    await inTenant(A, (cl) =>
      cl.query(n(34).replace(`'dk-0034'`, `'dk-0001'`).replace(`'IN_APP'`, `'EMAIL'`)),
    );
    expect(
      await inTenant(
        A,
        async (cl) =>
          (
            await cl.query(
              `SELECT channel FROM app.notifications WHERE dedupe_key = 'dk-0001' ORDER BY channel`,
            )
          ).rows,
      ),
    ).toEqual([{ channel: 'EMAIL' }, { channel: 'IN_APP' }]);
  });

  it('creates the two §6.2 partial indexes on app.notifications (dispatch queue; IN_APP feed)', async () => {
    expect(
      await q(
        `SELECT indexname, indexdef FROM pg_indexes
          WHERE schemaname = 'app' AND tablename = 'notifications' AND indexname LIKE 'notifications\\_%\\_idx'
          ORDER BY indexname`,
      ),
    ).toEqual([
      {
        indexname: 'notifications_dispatch_idx',
        indexdef:
          "CREATE INDEX notifications_dispatch_idx ON app.notifications USING btree (tenant_id, status, next_attempt_at) WHERE (status = ANY (ARRAY['QUEUED'::text, 'RETRY_WAIT'::text]))",
      },
      {
        indexname: 'notifications_feed_idx',
        indexdef:
          "CREATE INDEX notifications_feed_idx ON app.notifications USING btree (tenant_id, recipient_user_id, created_at DESC) WHERE (channel = 'IN_APP'::text)",
      },
    ]);
  });

  it('rolls back to 0011 and re-applies cleanly (repeatable)', async () => {
    await pool.end();
    await analyticsPool.end();
    await migrateDown(c().url('migrator'), { target: 11 });
    expect(
      await q(`SELECT tablename FROM pg_tables WHERE schemaname = 'app' AND tablename = ANY($1)`, [
        SORTED,
      ]),
    ).toEqual([]);
    // 0011 objects are untouched by the 0012 rollback.
    expect(
      await q(`SELECT 1 FROM pg_tables WHERE schemaname = 'app' AND tablename = 'storage_objects'`),
    ).toHaveLength(1);
    await migrateUp(c().url('migrator'), { target: 12 });
    expect(await grantMatrix()).toEqual(EXPECTED_GRANTS);
  });
});
