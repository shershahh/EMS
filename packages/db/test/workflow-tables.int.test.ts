// Integration test (needs Docker): S12-C1 — migration 0013 workflow tables and delegations (R0 LLD §6.4
// row 0013; §6.2 LLD-R0-DB-047..053). All seven are app tables: the security proof runs as the RUNTIME
// role app_rw (and analytics_ro where granted) through the transaction-local tenant context (§5.4.1 /
// §6.3), never as owner: own rows, cross-tenant SELECT / UPDATE / DELETE / INSERT-spoof / re-point,
// no-context deny, composite-FK tenant binding, the published-version freeze trigger, the append-only
// instance timeline, the one-published / one-open partial UNIQUE indexes, and a policy-mutation check.
// Graph validation (cycles, depth), requester ≠ approver and approver resolution are S12 service logic
// (§11.1), not DDL, and are not asserted here.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateDown, migrateUp } from '../src/migrate.js';
import { startCluster, withClient, type EmsRole, type TestCluster } from './support/cluster.js';
import { withTenantContext } from './support/tenant-context.js';

const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';
const POLICY = '(tenant_id = app.current_tenant())';
const bidx = (hexByte: string) => `'\\x${hexByte.repeat(32)}'::bytea`;
const SHA = bidx('cd');

const APP_TABLES = [
  'workflow_definitions',
  'workflow_versions',
  'workflow_instances',
  'workflow_tasks',
  'workflow_timers',
  'workflow_instance_events',
  'delegations',
] as const;
type AppTable = (typeof APP_TABLES)[number];
const SORTED = [...APP_TABLES].sort();
const ANALYTICS: ReadonlySet<AppTable> = new Set([
  'workflow_instances',
  'workflow_tasks',
  'workflow_instance_events',
]);
const NO_UPDATE: ReadonlySet<AppTable> = new Set(['workflow_instance_events']);

describe('S12-C1 migration 0013: workflow definitions, versions, instances, tasks, timers, events, delegations', () => {
  let cluster: TestCluster | undefined;
  let pool: pg.Pool;
  let analyticsPool: pg.Pool;
  let ownerPool: pg.Pool; // migrator = table owner, also bound by FORCE RLS, so it needs a tenant context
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
  const errorOf = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
    } catch (e) {
      const err = e as { code?: string; message?: string };
      return `${err.code}:${err.message}`;
    }
    return 'OK';
  };
  const asOwnerIn = (sql: string, params: unknown[] = []) =>
    withTenantContext(ownerPool, A, (cl) => cl.query(sql, params));
  const idFor = (t: string, n: number) => `${t.slice(0, -4)}${String(n).padStart(4, '0')}`;
  const S = (t: string) => idFor(t, 1); // seeded row in every table; first user account
  const U2 = (t: string) => idFor(t, 2); // second user account (delegate)
  // Definition keys must match '^[a-z_]+\.[a-z_]+$': spell the id's last 4 digits as letters.
  const alpha = (id: string) => id.slice(-4).replace(/\d/g, (d) => 'abcdefghij'[Number(d)]!);

  const insertSql: Record<AppTable, (t: string, id: string) => string> = {
    workflow_definitions: (t, id) =>
      `INSERT INTO app.workflow_definitions (tenant_id, id, key, owner_module, name, subject_type,
         tenant_authored)
       VALUES ('${t}', '${id}', 'leave.k_${alpha(id)}', 'leave', 'Leave approval', 'leave_request', false)`,
    workflow_versions: (t, id) =>
      `INSERT INTO app.workflow_versions (tenant_id, id, definition_id, version_no, graph, schema_version)
       VALUES ('${t}', '${id}', '${S(t)}', ${Number(id.slice(-4))}, '{}', 1)`,
    workflow_instances: (t, id) =>
      `INSERT INTO app.workflow_instances (tenant_id, id, version_id, definition_key, subject_type,
         subject_id, requester_user_id)
       VALUES ('${t}', '${id}', '${S(t)}', 'leave.k_aaab', 'leave_request', '${id}', '${S(t)}')`,
    workflow_tasks: (t, id) =>
      `INSERT INTO app.workflow_tasks (tenant_id, id, instance_id, node_id, kind, assignee_user_id,
         resolution_trace)
       VALUES ('${t}', '${id}', '${S(t)}', 'n${id.slice(-4)}', 'APPROVAL', '${S(t)}', '[]')`,
    workflow_timers: (t, id) =>
      `INSERT INTO app.workflow_timers (tenant_id, id, instance_id, node_id, purpose, due_at)
       VALUES ('${t}', '${id}', '${S(t)}', 'n1', 'SLA', now() + interval '1 day')`,
    workflow_instance_events: (t, id) =>
      `INSERT INTO app.workflow_instance_events (tenant_id, id, instance_id, kind)
       VALUES ('${t}', '${id}', '${S(t)}', 'STARTED')`,
    delegations: (t, id) =>
      `INSERT INTO app.delegations (tenant_id, id, delegator_user_id, delegate_user_id, starts_at, ends_at)
       VALUES ('${t}', '${id}', '${S(t)}', '${U2(t)}', '2026-01-01', '2026-02-01')`,
  };
  const updateSql: Record<AppTable, string> = {
    workflow_definitions: `UPDATE app.workflow_definitions SET version = version + 1`,
    workflow_versions: `UPDATE app.workflow_versions SET version = version + 1`,
    workflow_instances: `UPDATE app.workflow_instances SET retry_no = retry_no + 1`,
    workflow_tasks: `UPDATE app.workflow_tasks SET version = version + 1`,
    workflow_timers: `UPDATE app.workflow_timers SET due_at = due_at`,
    workflow_instance_events: `UPDATE app.workflow_instance_events SET detail = '{}'`,
    delegations: `UPDATE app.delegations SET version = version + 1`,
  };
  const user = (t: string, id: string, hex: string) =>
    `INSERT INTO app.user_accounts (tenant_id, id, login_email_bidx, bidx_key_version, source)
     VALUES ('${t}', '${id}', ${bidx(hex)}, 1, 'INVITE')`;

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
  const EXPECTED_GRANTS: Record<string, Record<string, string>> = {
    analytics_ro: {
      workflow_instance_events: 'SELECT',
      workflow_instances: 'SELECT',
      workflow_tasks: 'SELECT',
    },
    app_rw: {
      delegations: 'INSERT,SELECT,UPDATE',
      workflow_definitions: 'INSERT,SELECT,UPDATE',
      workflow_instance_events: 'INSERT,SELECT',
      workflow_instances: 'INSERT,SELECT,UPDATE',
      workflow_tasks: 'INSERT,SELECT,UPDATE',
      workflow_timers: 'INSERT,SELECT,UPDATE',
      workflow_versions: 'INSERT,SELECT,UPDATE',
    },
  };

  beforeAll(async () => {
    cluster = await startCluster();
    await migrateUp(cluster.url('migrator'), { target: 13 });
    pool = new pg.Pool({ connectionString: cluster.url('app_rw'), max: 4 });
    analyticsPool = new pg.Pool({ connectionString: cluster.url('analytics_ro'), max: 2 });
    ownerPool = new pg.Pool({ connectionString: cluster.url('migrator'), max: 1 });
    for (const t of [A, B])
      await inTenant(t, async (cl) => {
        await cl.query(user(t, S(t), '01'));
        await cl.query(user(t, U2(t), '02'));
        for (const table of APP_TABLES) await cl.query(insertSql[table](t, S(t)));
      });
  });
  afterAll(async () => {
    if (pool && !pool.ended) await pool.end();
    if (analyticsPool && !analyticsPool.ended) await analyticsPool.end();
    if (ownerPool && !ownerPool.ended) await ownerPool.end();
    await cluster?.stop();
  });

  it('applies 0013 after 0012 (contiguous runner)', async () => {
    const applied = await q<{ version: number }>(
      'SELECT version FROM ems_migrations.applied ORDER BY version',
    );
    expect(applied.map((r) => Number(r.version))).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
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

  it('grants exactly the §6.2 privileges (no DELETE; events INSERT-only; analytics_ro on instances, tasks, events)', async () => {
    expect(await grantMatrix()).toEqual(EXPECTED_GRANTS);
    for (const role of ['control_rw', 'platform_ro'] as const)
      for (const t of APP_TABLES)
        expect(`${role}:${t}:${await sqlState(as(role, `SELECT 1 FROM app.${t}`))}`).toBe(
          `${role}:${t}:42501`,
        );
    for (const t of APP_TABLES.filter((x) => !ANALYTICS.has(x)))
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
          (await cl.query(`SELECT count(*)::int AS n FROM app.${table} WHERE tenant_id = $1`, [B]))
            .rows[0].n,
      );
      expect(n).toBe(0);
    });

    it("Tenant A cannot UPDATE Tenant B's rows (0 rows, or 42501 where UPDATE is not granted); DELETE is not granted", async () => {
      const upd = inTenant(A, (cl) => cl.query(`${updateSql[table]} WHERE tenant_id = $1`, [B]));
      if (NO_UPDATE.has(table)) expect(await sqlState(upd)).toBe('42501');
      else expect((await upd).rowCount).toBe(0);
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

    if (ANALYTICS.has(table))
      it('analytics_ro reads it only inside a tenant context and cannot write', async () => {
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
        expect(
          await sqlState(
            withTenantContext(analyticsPool, A, (cl) =>
              cl.query(insertSql[table](A, idFor(A, 90))),
            ),
          ),
        ).toBe('25006');
      });
  });

  it("composite FKs bind every workflow row to the SAME tenant's definition, version, instance, task and users", async () => {
    const onlyB = idFor(B, 5); // same uuid text as idFor(A, 5), which A never creates
    await inTenant(B, async (cl) => {
      await cl.query(user(B, onlyB, '05'));
      for (const table of [
        'workflow_definitions',
        'workflow_versions',
        'workflow_instances',
        'workflow_tasks',
      ] as const)
        await cl.query(insertSql[table](B, onlyB));
    });
    const runA = (sql: string) => sqlState(inTenant(A, (cl) => cl.query(sql)));
    const swap = (sql: string) => sql.replace(`'${S(A)}'`, `'${onlyB}'`);
    const got = {
      versionDefinition: await runA(swap(insertSql.workflow_versions(A, idFor(A, 6)))),
      instanceVersion: await runA(swap(insertSql.workflow_instances(A, idFor(A, 7)))),
      instanceRequester: await runA(
        insertSql.workflow_instances(A, idFor(A, 8)).replace(`'${S(A)}')`, `'${onlyB}')`),
      ),
      taskInstance: await runA(swap(insertSql.workflow_tasks(A, idFor(A, 9)))),
      taskAssignee: await runA(
        insertSql
          .workflow_tasks(A, idFor(A, 10))
          .replace(`'APPROVAL', '${S(A)}'`, `'APPROVAL', '${onlyB}'`),
      ),
      timerInstance: await runA(swap(insertSql.workflow_timers(A, idFor(A, 11)))),
      timerTask: await runA(
        `INSERT INTO app.workflow_timers (tenant_id, id, instance_id, task_id, node_id, purpose, due_at)
         VALUES ('${A}', '${idFor(A, 12)}', '${S(A)}', '${onlyB}', 'n1', 'SLA', now())`,
      ),
      eventInstance: await runA(swap(insertSql.workflow_instance_events(A, idFor(A, 13)))),
      delegationDelegator: await runA(swap(insertSql.delegations(A, idFor(A, 14)))),
      delegationDelegate: await runA(
        insertSql.delegations(A, idFor(A, 15)).replace(`'${U2(A)}'`, `'${onlyB}'`),
      ),
    };
    expect(got).toEqual({
      versionDefinition: '23503',
      instanceVersion: '23503',
      instanceRequester: '23503',
      taskInstance: '23503',
      taskAssignee: '23503',
      timerInstance: '23503',
      timerTask: '23503',
      eventInstance: '23503',
      delegationDelegator: '23503',
      delegationDelegate: '23503',
    });
  });

  it('mutation check: with the policy weakened to USING (true) the cross-tenant SELECT assertion fails', async () => {
    const crossCount = () =>
      inTenant(
        A,
        async (cl) =>
          (
            await cl.query(
              `SELECT count(*)::int AS n FROM app.workflow_tasks WHERE tenant_id = $1`,
              [B],
            )
          ).rows[0].n,
      );
    expect(await crossCount()).toBe(0);
    await q(`ALTER POLICY tenant_isolation ON app.workflow_tasks USING (true)`);
    try {
      expect(await crossCount()).toBeGreaterThan(0);
    } finally {
      await q(
        `ALTER POLICY tenant_isolation ON app.workflow_tasks USING (tenant_id = app.current_tenant())`,
      );
    }
    expect(await crossCount()).toBe(0);
    const [p] = await q<{ qual: string }>(
      `SELECT pg_get_expr(polqual, polrelid) AS qual FROM pg_policy
        WHERE polrelid = 'app.workflow_tasks'::regclass AND polname = 'tenant_isolation'`,
    );
    expect(p?.qual).toBe(POLICY);
  });

  it('a published version is frozen (EMS_WORKFLOW_VERSION_IMMUTABLE) and only one version per definition is PUBLISHED', async () => {
    const v = (n: number) => idFor(A, n);
    const publish = (id: string) =>
      `UPDATE app.workflow_versions SET status = 'PUBLISHED', graph_sha256 = ${SHA},
         published_at = now() WHERE id = '${id}'`;
    await inTenant(A, async (cl) => {
      await cl.query(insertSql.workflow_versions(A, v(20)));
      await cl.query(insertSql.workflow_versions(A, v(21)));
      // DRAFT graphs are editable; publishing needs graph_sha256 + published_at (CHECK).
      await cl.query(`UPDATE app.workflow_versions SET graph = '{"nodes":[]}' WHERE id = $1`, [
        v(20),
      ]);
      await cl.query(publish(v(20)));
    });
    expect(
      await errorOf(
        inTenant(A, (cl) =>
          cl.query(`UPDATE app.workflow_versions SET graph = '{"x":1}' WHERE id = $1`, [v(20)]),
        ),
      ),
    ).toBe('P0001:EMS_WORKFLOW_VERSION_IMMUTABLE');
    expect(
      await errorOf(
        inTenant(A, (cl) =>
          cl.query(`UPDATE app.workflow_versions SET graph_sha256 = ${bidx('ee')} WHERE id = $1`, [
            v(20),
          ]),
        ),
      ),
    ).toBe('P0001:EMS_WORKFLOW_VERSION_IMMUTABLE');
    // The owner is stopped too (trigger, not a grant).
    expect(
      await errorOf(
        asOwnerIn(`UPDATE app.workflow_versions SET graph = '{"y":1}' WHERE id = $1`, [v(20)]),
      ),
    ).toBe('P0001:EMS_WORKFLOW_VERSION_IMMUTABLE');
    // A second PUBLISHED version of the same definition violates the partial UNIQUE index.
    expect(await sqlState(inTenant(A, (cl) => cl.query(publish(v(21)))))).toBe('23505');
    // Retiring keeps the graph; then another version may be published.
    await inTenant(A, async (cl) => {
      await cl.query(`UPDATE app.workflow_versions SET status = 'RETIRED' WHERE id = $1`, [v(20)]);
      await cl.query(publish(v(21)));
    });
    expect(
      await inTenant(
        A,
        async (cl) =>
          (
            await cl.query(
              `SELECT version_no, status, graph FROM app.workflow_versions
                WHERE id = ANY($1) ORDER BY version_no`,
              [[v(20), v(21)]],
            )
          ).rows,
      ),
    ).toEqual([
      { version_no: 20, status: 'RETIRED', graph: { nodes: [] } },
      { version_no: 21, status: 'PUBLISHED', graph: {} },
    ]);
  });

  it('the instance timeline is append-only: app_rw has no UPDATE/DELETE and the owner is stopped by reject_mutation()', async () => {
    const where = `WHERE id = '${S(A)}'`;
    expect(
      await sqlState(
        inTenant(A, (cl) =>
          cl.query(`UPDATE app.workflow_instance_events SET kind = 'RETRIED' ${where}`),
        ),
      ),
    ).toBe('42501');
    expect(
      await errorOf(asOwnerIn(`UPDATE app.workflow_instance_events SET kind = 'RETRIED' ${where}`)),
    ).toBe('P0001:EMS_LEDGER_IMMUTABLE');
    expect(await errorOf(asOwnerIn(`DELETE FROM app.workflow_instance_events ${where}`))).toBe(
      'P0001:EMS_LEDGER_IMMUTABLE',
    );
  });

  it('enforces the §6.2 CHECK / UNIQUE / FK constraints', async () => {
    const id = (n: number) => idFor(A, n);
    const task = (n: number, cols: string, vals: string) =>
      `INSERT INTO app.workflow_tasks (tenant_id, id, instance_id, node_id, kind, resolution_trace${cols})
       VALUES ('${A}', '${id(n)}', '${S(A)}', 'n${n}', 'APPROVAL', '[]'${vals})`;
    const inst = (n: number, cols: string, vals: string) =>
      `INSERT INTO app.workflow_instances (tenant_id, id, version_id, definition_key, subject_type,
         subject_id, requester_user_id${cols})
       VALUES ('${A}', '${id(n)}', '${S(A)}', 'leave.k_aaab', 'leave_request', '${id(n)}', '${S(A)}'${vals})`;
    const user1 = `'${S(A)}'`;
    const bad: Record<string, string> = {
      defKeyPattern: insertSql
        .workflow_definitions(A, id(30))
        .replace(`'leave.k_${alpha(id(30))}'`, `'Leave.Request'`),
      defKeyDuplicate: insertSql
        .workflow_definitions(A, id(31))
        .replace(`'leave.k_${alpha(id(31))}'`, `'leave.k_aaab'`),
      versionNoZero: insertSql.workflow_versions(A, id(32)).replace(', 32, ', ', 0, '),
      versionGraphTooBig: insertSql
        .workflow_versions(A, id(33))
        .replace(`'{}', 1)`, `jsonb_build_object('x', repeat('a', 262200)), 1)`),
      versionStatus: `INSERT INTO app.workflow_versions (tenant_id, id, definition_id, version_no, graph,
           schema_version, status)
         VALUES ('${A}', '${id(34)}', '${S(A)}', 34, '{}', 1, 'ACTIVE')`,
      versionPublishedWithoutSha: `INSERT INTO app.workflow_versions (tenant_id, id, definition_id,
           version_no, graph, schema_version, status, published_at)
         VALUES ('${A}', '${id(35)}', '${S(A)}', 35, '{}', 1, 'PUBLISHED', now())`,
      versionNoDuplicate: insertSql.workflow_versions(A, id(36)).replace(', 36, ', ', 1, '),
      instanceStatus: inst(40, ', status', `, 'PAUSED'`),
      instanceOutcome: inst(41, ', outcome', `, 'MAYBE'`),
      instanceCompletedWithoutTime: inst(42, ', status', `, 'COMPLETED'`),
      instanceRunningWithTime: inst(43, ', completed_at', ', now()'),
      instanceContextTooBig: inst(44, ', context', `, jsonb_build_object('x', repeat('a', 33000))`),
      instanceSecondOpen: inst(45, '', '').replace(
        `'${id(45)}', '${S(A)}')`,
        `'${S(A)}', '${S(A)}')`,
      ),
      taskKind: task(50, ', assignee_user_id', `, ${user1}`).replace(`'APPROVAL'`, `'REVIEW'`),
      taskQueue: task(51, ', assignee_queue', `, 'FINANCE'`),
      taskBothAssignees: task(52, ', assignee_user_id, assignee_queue', `, ${user1}, 'HR'`),
      taskNoAssignee: task(53, '', ''),
      taskDecidedWithoutDecision: task(54, ', assignee_queue, status', `, 'HR', 'DECIDED'`),
      taskOpenWithDecision: task(
        55,
        ', assignee_queue, decision, decided_by, decided_at',
        `, 'HR', 'APPROVE', ${user1}, now()`,
      ),
      taskDecisionUnknown: task(
        56,
        ', assignee_queue, status, decision, decided_by, decided_at',
        `, 'HR', 'DECIDED', 'MAYBE', ${user1}, now()`,
      ),
      taskCommentTooLong: task(57, ', assignee_queue, comment', `, 'HR', repeat('c', 2001)`),
      taskActivationDuplicate: task(58, ', assignee_queue', `, 'HR'`).replace(`'n58'`, `'n0001'`),
      timerPurpose: insertSql.workflow_timers(A, id(60)).replace(`'SLA'`, `'ESCALATE'`),
      timerStatus: `INSERT INTO app.workflow_timers (tenant_id, id, instance_id, node_id, purpose, due_at, status)
         VALUES ('${A}', '${id(61)}', '${S(A)}', 'n1', 'WAIT', now(), 'PAUSED')`,
      eventKind: insertSql.workflow_instance_events(A, id(70)).replace(`'STARTED'`, `'PAUSED'`),
      delegationSelf: insertSql.delegations(A, id(80)).replace(`'${U2(A)}'`, `'${S(A)}'`),
      delegationRangeInverted: insertSql
        .delegations(A, id(81))
        .replace(`'2026-02-01'`, `'2025-12-31'`),
      delegationStatus: `INSERT INTO app.delegations (tenant_id, id, delegator_user_id, delegate_user_id,
           starts_at, ends_at, status)
         VALUES ('${A}', '${id(82)}', '${S(A)}', '${U2(A)}', '2026-01-01', '2026-02-01', 'PAUSED')`,
    };
    const got: Record<string, string> = {};
    for (const [name, sql] of Object.entries(bad))
      got[name] = await sqlState(inTenant(A, (cl) => cl.query(sql)));
    expect(got).toEqual({
      defKeyPattern: '23514',
      defKeyDuplicate: '23505',
      versionNoZero: '23514',
      versionGraphTooBig: '23514',
      versionStatus: '23514',
      versionPublishedWithoutSha: '23514',
      versionNoDuplicate: '23505',
      instanceStatus: '23514',
      instanceOutcome: '23514',
      instanceCompletedWithoutTime: '23514',
      instanceRunningWithTime: '23514',
      instanceContextTooBig: '23514',
      instanceSecondOpen: '23505',
      taskKind: '23514',
      taskQueue: '23514',
      taskBothAssignees: '23514',
      taskNoAssignee: '23514',
      taskDecidedWithoutDecision: '23514',
      taskOpenWithDecision: '23514',
      taskDecisionUnknown: '23514',
      taskCommentTooLong: '23514',
      taskActivationDuplicate: '23505',
      timerPurpose: '23514',
      timerStatus: '23514',
      eventKind: '23514',
      delegationSelf: '23514',
      delegationRangeInverted: '23514',
      delegationStatus: '23514',
    });

    // Valid: a queue task decided with all decision fields; once the subject's instance is COMPLETED
    // (completed_at set) a new open instance for the same subject + definition key is allowed.
    await inTenant(A, async (cl) => {
      await cl.query(
        task(
          90,
          ', assignee_queue, status, decision, decided_by, decided_at',
          `, 'TENANT_ADMIN', 'DECIDED', 'APPROVE', ${user1}, now()`,
        ),
      );
      await cl.query(
        `UPDATE app.workflow_instances SET status = 'COMPLETED', outcome = 'APPROVED',
           completed_at = now() WHERE id = $1`,
        [S(A)],
      );
      await cl.query(inst(91, '', '').replace(`'${id(91)}', '${S(A)}')`, `'${S(A)}', '${S(A)}')`));
    });
    expect(
      await inTenant(
        A,
        async (cl) =>
          (
            await cl.query(
              `SELECT status FROM app.workflow_instances WHERE subject_id = $1 ORDER BY status`,
              [S(A)],
            )
          ).rows,
      ),
    ).toEqual([{ status: 'COMPLETED' }, { status: 'RUNNING' }]);
  });

  it('creates the §6.2 indexes', async () => {
    const rows = await q<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
        WHERE schemaname = 'app' AND tablename = ANY($1) AND indexname NOT LIKE '%\\_pkey'
          AND indexname NOT LIKE '%\\_key' ORDER BY indexname`,
      [SORTED],
    );
    expect(rows.map((r) => r.indexname)).toEqual([
      'delegations_active_idx',
      'workflow_instance_events_idx',
      'workflow_instances_one_open',
      'workflow_instances_stuck_idx',
      'workflow_tasks_assignee_idx',
      'workflow_tasks_queue_idx',
      'workflow_timers_due_idx',
      'workflow_versions_one_published',
    ]);
  });

  it('rolls back to 0012 and re-applies cleanly (repeatable)', async () => {
    await pool.end();
    await analyticsPool.end();
    await ownerPool.end();
    await migrateDown(c().url('migrator'), { target: 12 });
    expect(
      await q(`SELECT tablename FROM pg_tables WHERE schemaname = 'app' AND tablename = ANY($1)`, [
        SORTED,
      ]),
    ).toEqual([]);
    expect(await q(`SELECT 1 FROM pg_proc WHERE proname = 'workflow_version_freeze'`)).toHaveLength(
      0,
    );
    // 0012 objects and reject_mutation() from 0001 are untouched by the 0013 rollback.
    expect(
      await q(`SELECT 1 FROM pg_tables WHERE schemaname = 'app' AND tablename = 'notifications'`),
    ).toHaveLength(1);
    expect(
      await q(`SELECT 1 FROM pg_proc WHERE oid = 'app.reject_mutation'::regproc`),
    ).toHaveLength(1);
    await migrateUp(c().url('migrator'), { target: 13 });
    expect(await grantMatrix()).toEqual(EXPECTED_GRANTS);
  });
});
