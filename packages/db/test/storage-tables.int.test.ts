// Integration test (needs Docker): S10-C1 — migration 0011 storage providers, tenant storage configs,
// storage objects (R0 LLD §6.4 row 0011; §6.2 LLD-R0-DB-016, -017, -042).
// control tables (DB-016/017): no RLS by design (LLD-R0-ADR-002), so isolation is by ROLE — exact grant
// matrix from the §6.2.2 GRANT lines, real reads/writes per runtime role, a grant-injection mutation
// check, and the R0 single-provider CHECK (CONF-R0-08, LLD-R0-ADR-008).
// app.storage_objects (DB-042): the security proof runs as the RUNTIME role app_rw through the
// transaction-local tenant context (§5.4.1 / §6.3), never as owner: own rows, cross-tenant SELECT /
// UPDATE / DELETE / INSERT-spoof / re-point, no-context deny, composite-FK tenant binding, the
// lifecycle CHECKs, and a policy-mutation check. No seed is asserted: providers are seeded by a
// deployment job (§6.5) and no upload purpose list exists in R0 (OPEN-DECISION U1).
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateDown, migrateUp } from '../src/migrate.js';
import { startCluster, withClient, type EmsRole, type TestCluster } from './support/cluster.js';
import { withTenantContext } from './support/tenant-context.js';

const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';
const UNKNOWN_TENANT = '00000000-0000-7000-8000-0000000000ff';
const POLICY = '(tenant_id = app.current_tenant())';
const bidx = (hexByte: string) => `'\\x${hexByte.repeat(32)}'::bytea`;
const SHA = bidx('ab'); // 32 bytes
const ENC = `'{"format":"esdk-v2","kek_ref":"k","dek_wrapped":"d","iv":"i"}'::jsonb`;

const CONTROL_TABLES = ['storage_providers', 'tenant_storage_configs'];
// Exactly the §6.2.2 GRANT lines for DB-016 / DB-017 (no DELETE anywhere).
const EXPECTED_CONTROL_GRANTS: Record<string, Record<string, string>> = {
  control_rw: {
    storage_providers: 'INSERT,SELECT,UPDATE',
    tenant_storage_configs: 'INSERT,SELECT,UPDATE',
  },
  platform_ro: { storage_providers: 'SELECT', tenant_storage_configs: 'SELECT' },
};

const PROVIDER = 'cf-r2-test';
const BUCKETS = `'{"A":"a","B":"b","PUBLIC":"p","QUARANTINE":"q"}'::jsonb`;
const providerSql = (id: string, kind = 'CF_R2', extra = '', extraVals = '') =>
  `INSERT INTO control.storage_providers (id, kind, endpoint, region, force_path_style, bucket_map,
     credentials_ref, india_region${extra})
   VALUES ('${id}', '${kind}', 'https://example.invalid', 'auto', false, ${BUCKETS},
     'secret/storage/${id}', true${extraVals})`;
const configSql = (tenant: string, extra = '', extraVals = '') =>
  `INSERT INTO control.tenant_storage_configs (tenant_id, primary_provider, worm_provider${extra})
   VALUES ('${tenant}', '${PROVIDER}', '${PROVIDER}'${extraVals})`;

describe('S10-C1 migration 0011: storage providers, tenant storage configs, storage objects', () => {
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
  const U1 = (t: string) => idFor(t, 1); // seeded user account (created_by) and storage object

  const objectSql = (
    t: string,
    id: string,
    { cls = 'A', enc = ENC, createdBy = U1(t), extra = '', extraVals = '' } = {},
  ) =>
    `INSERT INTO app.storage_objects (tenant_id, id, class, purpose, provider_id, sha256, size,
       content_type, encryption, created_by${extra})
     VALUES ('${t}', '${id}', '${cls}', 'org.entity_document', '${PROVIDER}', ${SHA}, 1024,
       'application/pdf', ${enc}, '${createdBy}'${extraVals})`;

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
    await migrateUp(cluster.url('migrator'), { target: 11 });
    pool = new pg.Pool({ connectionString: cluster.url('app_rw'), max: 4 });
    analyticsPool = new pg.Pool({ connectionString: cluster.url('analytics_ro'), max: 2 });
    await q(
      `INSERT INTO control.tenants (id, slug, legal_name) VALUES ($1,'acme','Acme'), ($2,'beta','Beta')`,
      [A, B],
    );
    for (const t of [A, B])
      await inTenant(t, async (cl) => {
        await cl.query(
          `INSERT INTO app.user_accounts (tenant_id, id, login_email_bidx, bidx_key_version, source)
           VALUES ($1, $2, ${bidx('01')}, 1, 'INVITE')`,
          [t, U1(t)],
        );
        await cl.query(objectSql(t, U1(t)));
      });
  });
  afterAll(async () => {
    if (pool && !pool.ended) await pool.end();
    if (analyticsPool && !analyticsPool.ended) await analyticsPool.end();
    await cluster?.stop();
  });

  it('applies 0011 after 0010 (contiguous runner) and seeds nothing', async () => {
    const applied = await q<{ version: number }>(
      'SELECT version FROM ems_migrations.applied ORDER BY version',
    );
    expect(applied.map((r) => Number(r.version))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    // §6.5: providers are seeded by the deployment job, configs by PV-03; no upload purpose list (U1).
    expect(
      await q(
        `SELECT (SELECT count(*)::int FROM control.storage_providers) AS providers,
                (SELECT count(*)::int FROM control.tenant_storage_configs) AS configs,
                (SELECT count(*)::int FROM ref.upload_purposes) AS purposes`,
      ),
    ).toEqual([{ providers: 0, configs: 0, purposes: 0 }]);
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
      await q('GRANT SELECT ON control.storage_providers TO app_rw');
      try {
        expect((await grantMatrix('control', CONTROL_TABLES)).app_rw).toEqual({
          storage_providers: 'SELECT',
        });
        expect(await grantMatrix('control', CONTROL_TABLES)).not.toEqual(EXPECTED_CONTROL_GRANTS);
      } finally {
        await q('REVOKE SELECT ON control.storage_providers FROM app_rw');
      }
      expect(await grantMatrix('control', CONTROL_TABLES)).toEqual(EXPECTED_CONTROL_GRANTS);
    });

    it('runtime roles: app_rw / analytics_ro cannot read; platform_ro cannot write; control_rw writes, never deletes', async () => {
      for (const role of ['app_rw', 'analytics_ro'] as const)
        for (const t of CONTROL_TABLES)
          expect(
            `${role}:${t}:${await sqlState(as(role, `SELECT 1 FROM control.${t} LIMIT 1`))}`,
          ).toBe(`${role}:${t}:42501`);

      const insertProvider = providerSql(PROVIDER);
      expect(await sqlState(as('platform_ro', insertProvider))).toBe('25006');
      expect(
        await sqlState(
          withClient(c().url('platform_ro'), async (m) => {
            await m.query('BEGIN READ WRITE');
            try {
              await m.query(insertProvider);
            } finally {
              await m.query('ROLLBACK');
            }
          }),
        ),
      ).toBe('42501');

      await as('control_rw', insertProvider);
      await as('control_rw', configSql(A));
      await as(
        'control_rw',
        `UPDATE control.storage_providers SET probe_status = 'PASS', probed_at = now() WHERE id = $1`,
        [PROVIDER],
      );
      await as(
        'control_rw',
        `UPDATE control.tenant_storage_configs SET legal_hold_default = true, version = version + 1
          WHERE tenant_id = $1`,
        [A],
      );
      expect(
        await as(
          'platform_ro',
          `SELECT p.probe_status, p.worm_capable, p.status, p.capabilities, c.residency_mode,
                  c.migration_state, c.legal_hold_default, c.version
             FROM control.tenant_storage_configs c
             JOIN control.storage_providers p ON p.id = c.primary_provider`,
        ),
      ).toEqual([
        {
          probe_status: 'PASS',
          worm_capable: false,
          status: 'ACTIVE',
          capabilities: {},
          residency_mode: 'STANDARD',
          migration_state: 'NONE',
          legal_hold_default: true,
          version: 2,
        },
      ]);
      for (const t of CONTROL_TABLES)
        expect(`${t}:${await sqlState(as('control_rw', `DELETE FROM control.${t}`))}`).toBe(
          `${t}:42501`,
        );
    });

    it('enforces the §6.2.2 CHECK / PK / FK constraints incl. the R0 single-provider rule', async () => {
      const bad: Record<string, string> = {
        providerIdPattern: providerSql('r2-bad'),
        providerIdKindPrefix: providerSql('azure-x'),
        providerKind: providerSql('minio-k', 'GCS'),
        providerProbeStatus: providerSql('minio-p', 'MINIO', ', probe_status', `, 'UNKNOWN'`),
        providerStatus: providerSql('minio-s', 'MINIO', ', status', `, 'RETIRED'`),
        providerDuplicate: providerSql(PROVIDER),
        providerNullCredentials: providerSql('minio-c').replace(`'secret/storage/minio-c'`, 'NULL'),
        configUnknownTenant: configSql(UNKNOWN_TENANT),
        configUnknownPrimary: configSql(B).replace(
          `'${PROVIDER}', '${PROVIDER}'`,
          `'cf-r2-none', '${PROVIDER}'`,
        ),
        configUnknownWorm: configSql(B).replace(
          `'${PROVIDER}', '${PROVIDER}'`,
          `'${PROVIDER}', 's3-aps1-none'`,
        ),
        configResidency: configSql(B, ', residency_mode', `, 'EU_STRICT'`),
        configMigrationStateUnknown: configSql(B, ', migration_state', `, 'PAUSED'`),
        configFallbackInR0: configSql(B, ', fallback_provider', `, '${PROVIDER}'`),
        configMigrationInR0: configSql(B, ', migration_state', `, 'PLANNED'`),
        configDuplicateTenant: configSql(A),
      };
      const got: Record<string, string> = {};
      for (const [name, sql] of Object.entries(bad))
        got[name] = await sqlState(as('control_rw', sql));
      expect(got).toEqual({
        providerIdPattern: '23514',
        providerIdKindPrefix: '23514',
        providerKind: '23514',
        providerProbeStatus: '23514',
        providerStatus: '23514',
        providerDuplicate: '23505',
        providerNullCredentials: '23502',
        configUnknownTenant: '23503',
        configUnknownPrimary: '23503',
        configUnknownWorm: '23503',
        configResidency: '23514',
        configMigrationStateUnknown: '23514',
        configFallbackInR0: '23514',
        configMigrationInR0: '23514',
        configDuplicateTenant: '23505',
      });
      // All three provider-kind prefixes of the id pattern are accepted; INDIA_STRICT is a valid mode.
      await as('control_rw', providerSql('s3-aps1-main', 'S3'));
      await as('control_rw', providerSql('minio-local-1', 'MINIO'));
      await as('control_rw', configSql(B, ', residency_mode', `, 'INDIA_STRICT'`));
      expect(
        await as<{ id: string }>(
          'platform_ro',
          'SELECT id FROM control.storage_providers ORDER BY id',
        ),
      ).toEqual([{ id: PROVIDER }, { id: 'minio-local-1' }, { id: 's3-aps1-main' }]);
    });
  });

  describe('app.storage_objects (RLS, §6.3)', () => {
    it('ENABLE + FORCE RLS and exactly the tenant_isolation template policy', async () => {
      expect(
        await q(
          `SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS force, p.polname AS pol,
                  pg_get_expr(p.polqual, p.polrelid) AS qual, pg_get_expr(p.polwithcheck, p.polrelid) AS chk
             FROM pg_class c JOIN pg_policy p ON p.polrelid = c.oid
            WHERE c.oid = 'app.storage_objects'::regclass`,
        ),
      ).toEqual([{ rls: true, force: true, pol: 'tenant_isolation', qual: POLICY, chk: POLICY }]);
    });

    it('grants exactly the §6.2 privileges (app_rw SIU, no DELETE; nothing to analytics_ro or control roles)', async () => {
      expect(await grantMatrix('app', ['storage_objects'])).toEqual({
        app_rw: { storage_objects: 'INSERT,SELECT,UPDATE' },
      });
      for (const role of ['analytics_ro', 'control_rw', 'platform_ro'] as const)
        expect(`${role}:${await sqlState(as(role, 'SELECT 1 FROM app.storage_objects'))}`).toBe(
          `${role}:42501`,
        );
    });

    it('Tenant A sees exactly its own rows', async () => {
      const rows = await inTenant(
        A,
        async (cl) => (await cl.query('SELECT tenant_id FROM app.storage_objects')).rows,
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r: { tenant_id: string }) => r.tenant_id === A)).toBe(true);
    });

    it("Tenant A cannot SELECT Tenant B's rows, even filtering by B explicitly", async () => {
      const n = await inTenant(
        A,
        async (cl) =>
          (
            await cl.query(
              'SELECT count(*)::int AS n FROM app.storage_objects WHERE tenant_id = $1',
              [B],
            )
          ).rows[0].n,
      );
      expect(n).toBe(0);
    });

    it("Tenant A cannot UPDATE Tenant B's rows (0 rows); DELETE is not granted (42501)", async () => {
      const r = await inTenant(A, (cl) =>
        cl.query('UPDATE app.storage_objects SET version = version + 1 WHERE tenant_id = $1', [B]),
      );
      expect(r.rowCount).toBe(0);
      expect(
        await sqlState(
          inTenant(A, (cl) =>
            cl.query('DELETE FROM app.storage_objects WHERE tenant_id = $1', [A]),
          ),
        ),
      ).toBe('42501');
      const stillThere = await inTenant(
        B,
        async (cl) =>
          (await cl.query('SELECT count(*)::int AS n FROM app.storage_objects')).rows[0].n,
      );
      expect(stillThere).toBeGreaterThan(0);
    });

    it("Tenant A cannot INSERT a row carrying Tenant B's tenant_id (WITH CHECK, 42501)", async () => {
      expect(await sqlState(inTenant(A, (cl) => cl.query(objectSql(B, idFor(B, 77)))))).toBe(
        '42501',
      );
    });

    it('Tenant A cannot re-point its own row to Tenant B (42501)', async () => {
      expect(
        await sqlState(
          inTenant(A, (cl) => cl.query('UPDATE app.storage_objects SET tenant_id = $1', [B])),
        ),
      ).toBe('42501');
    });

    it('without a tenant context nothing is visible and nothing can be written', async () => {
      const visible = await withClient(c().url('app_rw'), async (m) =>
        Number((await m.query('SELECT count(*) AS n FROM app.storage_objects')).rows[0].n),
      );
      expect(visible).toBe(0);
      expect(
        await sqlState(withClient(c().url('app_rw'), (m) => m.query(objectSql(A, idFor(A, 88))))),
      ).toBe('42501');
    });

    it("created_by binds to the SAME tenant's user account (composite FK); provider and purpose are logical refs", async () => {
      const onlyB = idFor(B, 5); // same uuid text as idFor(A, 5), which A never creates
      await inTenant(B, (cl) =>
        cl.query(
          `INSERT INTO app.user_accounts (tenant_id, id, login_email_bidx, bidx_key_version, source)
           VALUES ($1, $2, ${bidx('05')}, 1, 'INVITE')`,
          [B, onlyB],
        ),
      );
      expect(
        await sqlState(
          inTenant(A, (cl) => cl.query(objectSql(A, idFor(A, 6), { createdBy: onlyB }))),
        ),
      ).toBe('23503');
      // DDL as printed: the only FK is (tenant_id, created_by); provider_id (cross-plane) and purpose
      // are logical references enforced by StorageFacade, not by the database.
      expect(
        await q(
          `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
            WHERE conrelid = 'app.storage_objects'::regclass AND contype = 'f'`,
        ),
      ).toEqual([
        { def: 'FOREIGN KEY (tenant_id, created_by) REFERENCES app.user_accounts(tenant_id, id)' },
      ]);
    });

    it('mutation check: with the policy weakened to USING (true) the cross-tenant SELECT assertion fails', async () => {
      const crossCount = () =>
        inTenant(
          A,
          async (cl) =>
            (
              await cl.query(
                'SELECT count(*)::int AS n FROM app.storage_objects WHERE tenant_id = $1',
                [B],
              )
            ).rows[0].n,
        );
      expect(await crossCount()).toBe(0);
      await q('ALTER POLICY tenant_isolation ON app.storage_objects USING (true)');
      try {
        expect(await crossCount()).toBeGreaterThan(0);
      } finally {
        await q(
          'ALTER POLICY tenant_isolation ON app.storage_objects USING (tenant_id = app.current_tenant())',
        );
      }
      expect(await crossCount()).toBe(0);
      const [p] = await q<{ qual: string }>(
        `SELECT pg_get_expr(polqual, polrelid) AS qual FROM pg_policy
          WHERE polrelid = 'app.storage_objects'::regclass AND polname = 'tenant_isolation'`,
      );
      expect(p?.qual).toBe(POLICY);
    });

    it('enforces the §6.2 lifecycle CHECK / PK constraints', async () => {
      const id = (n: number) => idFor(A, n);
      const o = (n: number, opts: Parameters<typeof objectSql>[2] = {}) =>
        objectSql(A, id(n), opts);
      const bad: Record<string, string> = {
        classUnknown: o(20, { cls: 'C' }),
        publicWithEncryption: o(21, { cls: 'PUBLIC' }),
        classAWithoutEncryption: o(22, { enc: 'NULL' }),
        statusUnknown: o(23, { extra: ', status', extraVals: `, 'ARCHIVED'` }),
        scanStatusUnknown: o(24, { extra: ', scan_status', extraVals: `, 'CLEAN'` }),
        sha256Short: o(25).replace(SHA, `'\\x0102'::bytea`),
        sizeZero: o(26).replace(', 1024,', ', 0,'),
        promotedWithoutKey: o(27, {
          extra: ', status, scan_status',
          extraVals: `, 'PROMOTED', 'VERIFIED'`,
        }),
        promotedUnscanned: o(28, { extra: ', status, key', extraVals: `, 'PROMOTED', 't/k/28'` }),
        deletedUnderLegalHold: o(29, {
          extra: ', status, legal_hold',
          extraVals: `, 'DELETED', true`,
        }),
        pkDuplicate: objectSql(A, U1(A)),
        purposeNull: o(30).replace(`'org.entity_document'`, 'NULL'),
      };
      const got: Record<string, string> = {};
      for (const [name, sql] of Object.entries(bad))
        got[name] = await sqlState(inTenant(A, (cl) => cl.query(sql)));
      expect(got).toEqual({
        classUnknown: '23514',
        publicWithEncryption: '23514',
        classAWithoutEncryption: '23514',
        statusUnknown: '23514',
        scanStatusUnknown: '23514',
        sha256Short: '23514',
        sizeZero: '23514',
        promotedWithoutKey: '23514',
        promotedUnscanned: '23514',
        deletedUnderLegalHold: '23514',
        pkDuplicate: '23505',
        purposeNull: '23502',
      });

      // Valid lifecycle: PUBLIC without encryption; PENDING_UPLOAD → QUARANTINED → PROMOTED once the
      // key is set and the scan VERIFIED; legal hold blocks DELETED until released.
      await inTenant(A, async (cl) => {
        await cl.query(o(40, { cls: 'PUBLIC', enc: 'NULL' }));
        await cl.query(
          `UPDATE app.storage_objects SET status = 'QUARANTINED', quarantine_key = 'q/40',
             uploaded_at = now() WHERE id = $1`,
          [id(40)],
        );
        await cl.query(
          `UPDATE app.storage_objects SET status = 'PROMOTED', scan_status = 'VERIFIED', key = 'k/40',
             promoted_at = now(), legal_hold = true WHERE id = $1`,
          [id(40)],
        );
      });
      expect(
        await sqlState(
          inTenant(A, (cl) =>
            cl.query(`UPDATE app.storage_objects SET status = 'DELETED' WHERE id = $1`, [id(40)]),
          ),
        ),
      ).toBe('23514');
      await inTenant(A, (cl) =>
        cl.query(
          `UPDATE app.storage_objects SET legal_hold = false, status = 'DELETED', deleted_at = now()
            WHERE id = $1`,
          [id(40)],
        ),
      );
      expect(
        await inTenant(
          A,
          async (cl) =>
            (
              await cl.query(
                'SELECT class, status, scan_status, encryption FROM app.storage_objects WHERE id = $1',
                [id(40)],
              )
            ).rows,
        ),
      ).toEqual([
        { class: 'PUBLIC', status: 'DELETED', scan_status: 'VERIFIED', encryption: null },
      ]);
    });

    it('creates the two §6.2 indexes (owner lookup; partial PENDING_UPLOAD expiry)', async () => {
      expect(
        await q(
          `SELECT indexname, indexdef FROM pg_indexes
            WHERE schemaname = 'app' AND tablename = 'storage_objects' AND indexname <> 'storage_objects_pkey'
            ORDER BY indexname`,
        ),
      ).toEqual([
        {
          indexname: 'storage_objects_expiry_idx',
          indexdef:
            "CREATE INDEX storage_objects_expiry_idx ON app.storage_objects USING btree (tenant_id, created_at) WHERE (status = 'PENDING_UPLOAD'::text)",
        },
        {
          indexname: 'storage_objects_owner_idx',
          indexdef:
            'CREATE INDEX storage_objects_owner_idx ON app.storage_objects USING btree (tenant_id, owner_ref_type, owner_ref_id)',
        },
      ]);
    });
  });

  it('rolls back to 0010 and re-applies cleanly (repeatable)', async () => {
    await pool.end();
    await analyticsPool.end();
    await migrateDown(c().url('migrator'), { target: 10 });
    expect(
      await q(
        `SELECT schemaname, tablename FROM pg_tables
          WHERE (schemaname = 'control' AND tablename = ANY($1))
             OR (schemaname = 'app' AND tablename = 'storage_objects')`,
        [CONTROL_TABLES],
      ),
    ).toEqual([]);
    // 0010 objects and the 0002 ref.upload_purposes table are untouched by the 0011 rollback.
    expect(
      await q(
        `SELECT schemaname, tablename FROM pg_tables
          WHERE (schemaname = 'app' AND tablename = 'org_units')
             OR (schemaname = 'ref' AND tablename = 'upload_purposes') ORDER BY schemaname`,
      ),
    ).toEqual([
      { schemaname: 'app', tablename: 'org_units' },
      { schemaname: 'ref', tablename: 'upload_purposes' },
    ]);
    await migrateUp(c().url('migrator'), { target: 11 });
    expect(await grantMatrix('control', CONTROL_TABLES)).toEqual(EXPECTED_CONTROL_GRANTS);
    expect(await grantMatrix('app', ['storage_objects'])).toEqual({
      app_rw: { storage_objects: 'INSERT,SELECT,UPDATE' },
    });
  });
});
