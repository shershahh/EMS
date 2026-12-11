// Integration test (needs Docker): S07-C1 — migration 0008 persons, person_pii, user_accounts,
// credential & webhook mappings (R0 LLD §6.4 row 0008; §6.2 LLD-R0-DB-008, -009, -021, -022, -010).
// control tables: no RLS by design (LLD-R0-ADR-002) — isolation by ROLE: exact grant matrix from the
// §6.2.2 GRANT lines, real reads/writes per runtime role, grant-injection mutation check.
// app tables: the security proof runs as the RUNTIME role app_rw (and analytics_ro where granted)
// through the transaction-local tenant context (§5.4.1 / §6.3), never as owner: own rows, cross-tenant
// SELECT / UPDATE / DELETE / INSERT-spoof / re-point, no-context deny, composite-FK tenant binding, and
// a policy-mutation check. Ciphertext columns hold opaque bytes here; encryption is S05's CryptoFacade.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateDown, migrateUp } from '../src/migrate.js';
import { startCluster, withClient, type EmsRole, type TestCluster } from './support/cluster.js';
import { withTenantContext } from './support/tenant-context.js';

const CONTROL_TABLES = ['credential_mappings', 'webhook_mappings'];

// Exactly the §6.2.2 GRANT lines for DB-008 and DB-009.
const EXPECTED_CONTROL_GRANTS: Record<string, Record<string, string>> = {
  control_rw: {
    credential_mappings: 'INSERT,SELECT,UPDATE',
    webhook_mappings: 'INSERT,SELECT,UPDATE',
  },
  platform_ro: { credential_mappings: 'SELECT', webhook_mappings: 'SELECT' },
};

const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';
const UNKNOWN_TENANT = '00000000-0000-7000-8000-0000000000ff';
const POLICY = '(tenant_id = app.current_tenant())';
const bytes = (hexByte: string, n = 32) => `'\\x${hexByte.repeat(n)}'::bytea`;
const CIPHER = bytes('01', 8);

// Insert order matters (person_pii and user_accounts reference persons).
const APP_TABLES = ['persons', 'person_pii', 'user_accounts'] as const;
type AppTable = (typeof APP_TABLES)[number];
const insertSql: Record<AppTable, (t: string, id: string) => string> = {
  persons: (t, id) =>
    `INSERT INTO app.persons (tenant_id, id, display_name_enc) VALUES ('${t}', '${id}', ${CIPHER})`,
  person_pii: (t, id) =>
    `INSERT INTO app.person_pii (tenant_id, person_id, field_key, data_class, value_enc)
     VALUES ('${t}', '${id}', 'email', 'A', ${CIPHER})`,
  user_accounts: (t, id) =>
    `INSERT INTO app.user_accounts (tenant_id, id, login_email_bidx, bidx_key_version, source)
     VALUES ('${t}', '${id}', ${bytes(id.slice(-2))}, 1, 'INVITE')`,
};
// app_rw holds UPDATE on all three tables (§6.2 GRANT lines); DELETE on none.
const updateSql: Record<AppTable, string> = {
  persons: `UPDATE app.persons SET version = version + 1`,
  person_pii: `UPDATE app.person_pii SET version = version + 1`,
  user_accounts: `UPDATE app.user_accounts SET version = version + 1`,
};

describe('S07-C1 migration 0008: persons, person_pii, user_accounts, credential & webhook mappings', () => {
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
    // Pinned to 0008: this suite asserts the exact 0008 version list; 0009 tables are covered by
    // authz-tables.int.test.ts.
    await migrateUp(cluster.url('migrator'), { target: 8 });
    pool = new pg.Pool({ connectionString: cluster.url('app_rw'), max: 4 });
    analyticsPool = new pg.Pool({ connectionString: cluster.url('analytics_ro'), max: 2 });
    await q(
      `INSERT INTO control.tenants (id, slug, legal_name) VALUES ($1,'acme','Acme'), ($2,'beta','Beta')`,
      [A, B],
    );
    for (const t of [A, B])
      for (const table of APP_TABLES)
        await inTenant(t, (cl) => cl.query(insertSql[table](t, idFor(t, 1))));
  });
  afterAll(async () => {
    if (pool && !pool.ended) await pool.end();
    if (analyticsPool && !analyticsPool.ended) await analyticsPool.end();
    await cluster?.stop();
  });

  it('applies 0008 after 0007 (contiguous runner)', async () => {
    const applied = await q<{ version: number }>(
      'SELECT version FROM ems_migrations.applied ORDER BY version',
    );
    expect(applied.map((r) => Number(r.version))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('does not create app.scim_group_mappings (owned by 0009, S08)', async () => {
    expect(
      await q(
        `SELECT 1 FROM pg_tables WHERE schemaname = 'app' AND tablename = 'scim_group_mappings'`,
      ),
    ).toEqual([]);
  });

  describe('control tables (role isolation, LLD-R0-ADR-002)', () => {
    it('creates the two control tables without RLS', async () => {
      const rows = await q<{ t: string; rls: boolean }>(
        `SELECT c.relname AS t, c.relrowsecurity AS rls FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'control' AND c.relname = ANY($1) AND c.relkind = 'r' ORDER BY c.relname`,
        [CONTROL_TABLES],
      );
      expect(rows).toEqual(CONTROL_TABLES.map((t) => ({ t, rls: false })));
    });

    it('grants exactly the §6.2.2 privileges (no DELETE; nothing to app_rw / analytics_ro)', async () => {
      expect(await grantMatrix('control', CONTROL_TABLES)).toEqual(EXPECTED_CONTROL_GRANTS);
    });

    it('mutation check: an injected grant to app_rw is caught by the matrix assertion', async () => {
      await q('GRANT SELECT ON control.credential_mappings TO app_rw');
      try {
        expect((await grantMatrix('control', CONTROL_TABLES)).app_rw).toEqual({
          credential_mappings: 'SELECT',
        });
        expect(await grantMatrix('control', CONTROL_TABLES)).not.toEqual(EXPECTED_CONTROL_GRANTS);
      } finally {
        await q('REVOKE SELECT ON control.credential_mappings FROM app_rw');
      }
      expect(await grantMatrix('control', CONTROL_TABLES)).toEqual(EXPECTED_CONTROL_GRANTS);
    });

    it('runtime roles: app_rw / analytics_ro cannot read; platform_ro cannot write; control_rw writes', async () => {
      for (const role of ['app_rw', 'analytics_ro'] as const)
        for (const t of CONTROL_TABLES)
          expect(
            `${role}:${t}:${await sqlState(as(role, `SELECT 1 FROM control.${t} LIMIT 1`))}`,
          ).toBe(`${role}:${t}:42501`);

      const insertHook = `INSERT INTO control.webhook_mappings (provider, external_id, tenant_id)
                          VALUES ('idp','org_acme','${A}')`;
      expect(await sqlState(as('platform_ro', insertHook))).toBe('25006');
      expect(
        await sqlState(
          withClient(c().url('platform_ro'), async (m) => {
            await m.query('BEGIN READ WRITE');
            try {
              await m.query(insertHook);
            } finally {
              await m.query('ROLLBACK');
            }
          }),
        ),
      ).toBe('42501');

      await as('control_rw', insertHook);
      await as(
        'control_rw',
        `INSERT INTO control.credential_mappings (id, credential_kind, secret_sha256, prefix, tenant_id, created_by)
         VALUES ($1,'SCIM_TOKEN',${bytes('aa')},'scim_ab1',$2,'op')`,
        [idFor(A, 1), A],
      );
      await as(
        'control_rw',
        `UPDATE control.credential_mappings SET status = 'REVOKED', revoked_at = now() WHERE id = $1`,
        [idFor(A, 1)],
      );
      expect(
        await as(
          'platform_ro',
          `SELECT tenant_id FROM control.webhook_mappings WHERE external_id = 'org_acme'`,
        ),
      ).toEqual([{ tenant_id: A }]);
      expect(
        await as('platform_ro', `SELECT credential_kind, status FROM control.credential_mappings`),
      ).toEqual([{ credential_kind: 'SCIM_TOKEN', status: 'REVOKED' }]);

      for (const t of CONTROL_TABLES)
        expect(`${t}:${await sqlState(as('control_rw', `DELETE FROM control.${t}`))}`).toBe(
          `${t}:42501`,
        );
      expect(await sqlState(as('control_rw', 'TRUNCATE control.webhook_mappings'))).toBe('42501');
    });

    it('enforces the §6.2.2 CHECK / PK / UNIQUE / FK constraints', async () => {
      const hook = (vals: string) =>
        `INSERT INTO control.webhook_mappings (provider, external_id, tenant_id, status) VALUES (${vals})`;
      const cred = (
        id: string,
        kind: string,
        sha: string,
        prefix: string,
        tenant: string,
        status = 'ACTIVE',
      ) =>
        `INSERT INTO control.credential_mappings (id, credential_kind, secret_sha256, prefix, tenant_id, status, created_by)
         VALUES ('${id}','${kind}',${sha},'${prefix}','${tenant}','${status}','op')`;
      const bad: Record<string, string> = {
        hookProvider: hook(`'paypal','x1','${B}','ACTIVE'`),
        hookStatus: hook(`'idp','x2','${B}','PAUSED'`),
        hookUnknownTenant: hook(`'idp','x3','${UNKNOWN_TENANT}','ACTIVE'`),
        hookDuplicate: hook(`'idp','org_acme','${B}','ACTIVE'`),
        credKind: cred(idFor(B, 2), 'PASSWORD', bytes('b1'), 'scim_ab2', B),
        credShaLength: cred(idFor(B, 3), 'API_KEY', bytes('b2', 16), 'key_ab03', B),
        credShaDuplicate: cred(idFor(B, 4), 'API_KEY', bytes('aa'), 'key_ab04', B),
        credPrefixLength: cred(idFor(B, 5), 'API_KEY', bytes('b3'), 'short', B),
        credStatus: cred(idFor(B, 6), 'API_KEY', bytes('b4'), 'key_ab06', B, 'EXPIRED'),
        credUnknownTenant: cred(idFor(B, 7), 'API_KEY', bytes('b5'), 'key_ab07', UNKNOWN_TENANT),
        credPkDuplicate: cred(idFor(A, 1), 'API_KEY', bytes('b6'), 'key_ab08', B),
      };
      const got: Record<string, string> = {};
      for (const [name, sql] of Object.entries(bad)) got[name] = await sqlState(q(sql));
      expect(got).toEqual({
        hookProvider: '23514',
        hookStatus: '23514',
        hookUnknownTenant: '23503',
        hookDuplicate: '23505',
        credKind: '23514',
        credShaLength: '23514',
        credShaDuplicate: '23505',
        credPrefixLength: '23514',
        credStatus: '23514',
        credUnknownTenant: '23503',
        credPkDuplicate: '23505',
      });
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
        [[...APP_TABLES]],
      );
      expect(rows).toEqual(
        [...APP_TABLES].sort().map((t) => ({
          t,
          rls: true,
          force: true,
          pol: 'tenant_isolation',
          qual: POLICY,
          chk: POLICY,
        })),
      );
    });

    it('grants exactly the §6.2 privileges (app_rw SIU; analytics_ro SELECT on persons, user_accounts — never person_pii)', async () => {
      expect(await grantMatrix('app', APP_TABLES)).toEqual({
        analytics_ro: { persons: 'SELECT', user_accounts: 'SELECT' },
        app_rw: {
          person_pii: 'INSERT,SELECT,UPDATE',
          persons: 'INSERT,SELECT,UPDATE',
          user_accounts: 'INSERT,SELECT,UPDATE',
        },
      });
      for (const role of ['control_rw', 'platform_ro'] as const)
        for (const t of APP_TABLES)
          expect(`${role}:${t}:${await sqlState(as(role, `SELECT 1 FROM app.${t}`))}`).toBe(
            `${role}:${t}:42501`,
          );
      expect(
        await sqlState(
          withTenantContext(analyticsPool, A, (cl) => cl.query(`SELECT 1 FROM app.person_pii`)),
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

    it("composite FK binds person_pii / user_accounts to a person of the SAME tenant (B's person is not referenceable by A)", async () => {
      const onlyB = idFor(B, 5);
      await inTenant(B, (cl) => cl.query(insertSql.persons(B, onlyB)));
      expect(await sqlState(inTenant(A, (cl) => cl.query(insertSql.person_pii(A, onlyB))))).toBe(
        '23503',
      );
      expect(
        await sqlState(
          inTenant(A, (cl) =>
            cl.query(
              `INSERT INTO app.user_accounts (tenant_id, id, person_id, login_email_bidx, bidx_key_version, source)
               VALUES ($1, $2, $3, ${bytes('c5')}, 1, 'INVITE')`,
              [A, idFor(A, 5), onlyB],
            ),
          ),
        ),
      ).toBe('23503');
    });

    it('analytics_ro reads persons / user_accounts only inside a tenant context and cannot write', async () => {
      for (const t of ['persons', 'user_accounts']) {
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
          withTenantContext(analyticsPool, A, (cl) => cl.query(insertSql.persons(A, idFor(A, 90)))),
        ),
      ).toBe('25006');
    });

    it('mutation check: with the policy weakened to USING (true) the cross-tenant SELECT assertion fails', async () => {
      const crossCount = () =>
        inTenant(
          A,
          async (cl) =>
            (
              await cl.query(`SELECT count(*)::int AS n FROM app.person_pii WHERE tenant_id = $1`, [
                B,
              ])
            ).rows[0].n,
        );
      expect(await crossCount()).toBe(0);
      await q(`ALTER POLICY tenant_isolation ON app.person_pii USING (true)`);
      try {
        expect(await crossCount()).toBeGreaterThan(0); // the isolation test would now catch the leak
      } finally {
        await q(
          `ALTER POLICY tenant_isolation ON app.person_pii USING (tenant_id = app.current_tenant())`,
        );
      }
      expect(await crossCount()).toBe(0);
      const [p] = await q<{ qual: string }>(
        `SELECT pg_get_expr(polqual, polrelid) AS qual FROM pg_policy
          WHERE polrelid = 'app.person_pii'::regclass AND polname = 'tenant_isolation'`,
      );
      expect(p?.qual).toBe(POLICY);
    });

    it('enforces the §6.2 CHECK / PK / UNIQUE / FK constraints', async () => {
      const P1 = idFor(A, 1); // seeded person (and seeded INVITED account with bidx 01…)
      const person = (id: string, extra = '', vals = '') =>
        `INSERT INTO app.persons (tenant_id, id, display_name_enc${extra}) VALUES ('${A}', '${id}', ${CIPHER}${vals})`;
      const pii = (field: string, cls: string, extraCols = '', extraVals = '', personId = P1) =>
        `INSERT INTO app.person_pii (tenant_id, person_id, field_key, data_class, value_enc${extraCols})
         VALUES ('${A}', '${personId}', '${field}', '${cls}', ${CIPHER}${extraVals})`;
      const ua = (
        id: string,
        o: Partial<
          Record<'bidx' | 'status' | 'source' | 'subject' | 'person' | 'scim', string>
        > = {},
      ) =>
        `INSERT INTO app.user_accounts (tenant_id, id, person_id, idp_subject, login_email_bidx,
           bidx_key_version, status, source, scim_external_id)
         VALUES ('${A}', '${id}', ${o.person ?? 'NULL'}, ${o.subject ?? 'NULL'},
           ${o.bidx ?? bytes(id.slice(-2))}, 1, ${o.status ?? `'INVITED'`}, ${o.source ?? `'INVITE'`},
           ${o.scim ?? 'NULL'})`;
      const id = (n: number) => idFor(A, n);
      // Valid setup: an ACTIVE account bound to P1 with subject + SCIM id; a second person P2.
      await inTenant(A, async (cl) => {
        await cl.query(person(id(2)));
        await cl.query(
          ua(id(10), {
            status: `'ACTIVE'`,
            subject: `'sub-1'`,
            person: `'${P1}'`,
            scim: `'scim-1'`,
            source: `'SCIM'`,
          }),
        );
      });
      const bad: Record<string, string> = {
        personStatus: person(id(20), ', status', `, 'DELETED'`),
        personLocale: person(id(21), ', locale', `, 'fr'`),
        personPkDuplicate: person(P1),
        piiFieldKey: pii('Email', 'A'),
        piiDataClass: pii('phone', 'C'),
        piiBidxLength: pii(
          'phone',
          'A',
          ', value_bidx, bidx_key_version',
          `, ${bytes('d1', 16)}, 1`,
        ),
        piiBidxWithoutVersion: pii('phone', 'A', ', value_bidx', `, ${bytes('d2')}`),
        piiVersionWithoutBidx: pii('phone', 'A', ', bidx_key_version', `, 1`),
        piiLast4: pii('phone', 'B', ', value_last4', `, '12-4'`),
        piiUnknownPerson: pii('phone', 'A', '', '', id(99)),
        piiPkDuplicate: pii('email', 'A'),
        uaBidxLength: ua(id(30), { bidx: bytes('e1', 31) }),
        uaStatus: ua(id(31), { status: `'LOCKED'` }),
        uaSource: ua(id(32), { source: `'SSO'` }),
        uaActiveWithoutSubject: ua(id(33), { status: `'ACTIVE'`, person: `'${id(2)}'` }),
        uaActiveWithoutPerson: ua(id(34), { status: `'ACTIVE'`, subject: `'sub-34'` }),
        uaEmailDuplicate: ua(id(35), { bidx: bytes('01') }),
        uaSubjectDuplicate: ua(id(36), {
          status: `'ACTIVE'`,
          subject: `'sub-1'`,
          person: `'${id(2)}'`,
        }),
        uaScimDuplicate: ua(id(37), { scim: `'scim-1'` }),
        uaPersonDuplicate: ua(id(38), { person: `'${P1}'` }),
        uaUnknownPerson: ua(id(39), { person: `'${id(98)}'` }),
        uaPkDuplicate: ua(id(10), { bidx: bytes('e2') }),
      };
      const got: Record<string, string> = {};
      for (const [name, sql] of Object.entries(bad))
        got[name] = await sqlState(inTenant(A, (cl) => cl.query(sql)));
      expect(got).toEqual({
        personStatus: '23514',
        personLocale: '23514',
        personPkDuplicate: '23505',
        piiFieldKey: '23514',
        piiDataClass: '23514',
        piiBidxLength: '23514',
        piiBidxWithoutVersion: '23514',
        piiVersionWithoutBidx: '23514',
        piiLast4: '23514',
        piiUnknownPerson: '23503',
        piiPkDuplicate: '23505',
        uaBidxLength: '23514',
        uaStatus: '23514',
        uaSource: '23514',
        uaActiveWithoutSubject: '23514',
        uaActiveWithoutPerson: '23514',
        uaEmailDuplicate: '23505',
        uaSubjectDuplicate: '23505',
        uaScimDuplicate: '23505',
        uaPersonDuplicate: '23505',
        uaUnknownPerson: '23503',
        uaPkDuplicate: '23505',
      });

      // As printed, the DB-010 CHECK lets only INVITED rows lack idp_subject / person_id, so an
      // invitation that never reached the IdP cannot be set to DEACTIVATED (recorded for the owner,
      // BLOCKERS 2026-12-10 I1; DDL unchanged).
      expect(
        await sqlState(
          inTenant(A, (cl) =>
            cl.query(`UPDATE app.user_accounts SET status = 'DEACTIVATED' WHERE id = $1`, [P1]),
          ),
        ),
      ).toBe('23514');
      // Partial unique indexes exclude DEACTIVATED: once the bound ACTIVE account (bidx 10…, person
      // P1) is deactivated, the same login email and the same person may be used again.
      await inTenant(A, async (cl) => {
        await cl.query(`UPDATE app.user_accounts SET status = 'DEACTIVATED' WHERE id = $1`, [
          id(10),
        ]);
        await cl.query(ua(id(40), { bidx: bytes('10') }));
        await cl.query(ua(id(41), { person: `'${P1}'` }));
      });
      // A valid blind-index row (both columns set) and a last-4 hint are accepted.
      await inTenant(A, (cl) =>
        cl.query(
          pii(
            'phone',
            'B',
            ', value_bidx, bidx_key_version, value_last4',
            `, ${bytes('d3')}, 1, '1234'`,
          ),
        ),
      );
    });
  });

  it('rolls back to 0007 and re-applies cleanly (repeatable)', async () => {
    await pool.end();
    await analyticsPool.end();
    await migrateDown(c().url('migrator'), { target: 7 });
    expect(
      await q(
        `SELECT schemaname || '.' || tablename AS t FROM pg_tables
          WHERE (schemaname = 'control' AND tablename = ANY($1)) OR (schemaname = 'app' AND tablename = ANY($2))`,
        [CONTROL_TABLES, [...APP_TABLES]],
      ),
    ).toEqual([]);
    // 0007 objects are untouched by the 0008 rollback.
    expect(
      await q(`SELECT 1 FROM pg_tables WHERE schemaname = 'app' AND tablename = 'config_values'`),
    ).toHaveLength(1);
    await migrateUp(c().url('migrator'), { target: 8 });
    expect(await grantMatrix('control', CONTROL_TABLES)).toEqual(EXPECTED_CONTROL_GRANTS);
    expect(Object.keys(await grantMatrix('app', APP_TABLES)).sort()).toEqual([
      'analytics_ro',
      'app_rw',
    ]);
  });
});
