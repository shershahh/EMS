// Integration test (needs Docker): S05-C1 — migration 0006, tenant keys + provisioning jobs (R0 LLD §6.4
// row 0006, §6.2.2 LLD-R0-DB-018, -019). `control` has no RLS by design (LLD-R0-ADR-002), so isolation is
// by ROLE: exact grant matrix from the §6.2.2 GRANT lines, real reads/writes with each runtime role, a
// mutation check on the matrix assertion, every CHECK / PK / FK / partial-unique constraint with its
// SQLSTATE, and down to 0005 + up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateDown, migrateUp } from '../src/migrate.js';
import { startCluster, withClient, type EmsRole, type TestCluster } from './support/cluster.js';

const NEW_TABLES = ['provisioning_jobs', 'tenant_keys'];

// Exactly the §6.2.2 GRANT lines for DB-018 and DB-019.
const EXPECTED_GRANTS: Record<string, Record<string, string>> = {
  control_rw: { provisioning_jobs: 'INSERT,SELECT,UPDATE', tenant_keys: 'INSERT,SELECT,UPDATE' },
  platform_ro: { provisioning_jobs: 'SELECT', tenant_keys: 'SELECT' },
};

const T1 = '00000000-0000-7000-8000-000000000001';
const T2 = '00000000-0000-7000-8000-000000000002';
const ARN = 'arn:aws:kms:ap-south-1:000000000000:key/mrk-00000000000000000000000000000001';
const WRAPPED = `'\\x01020304'::bytea`;

describe('S05-C1 migration 0006: tenant keys, provisioning jobs', () => {
  let cluster: TestCluster | undefined;
  const c = (): TestCluster => {
    if (!cluster) throw new Error('cluster did not start');
    return cluster;
  };
  const as = <T extends object>(role: EmsRole, sql: string, params: unknown[] = []) =>
    withClient(c().url(role), async (m) => (await m.query<T>(sql, params)).rows);
  const q = <T extends object>(sql: string, params: unknown[] = []) =>
    as<T>('migrator', sql, params);
  const sqlState = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
    } catch (e) {
      return String((e as { code?: string }).code);
    }
    return 'OK';
  };

  async function grantMatrix(): Promise<Record<string, Record<string, string>>> {
    const rows = await q<{ grantee: string; t: string; p: string }>(
      `SELECT grantee, table_name AS t, string_agg(privilege_type, ',' ORDER BY privilege_type) AS p
         FROM information_schema.role_table_grants
        WHERE table_schema = 'control' AND grantee <> 'migrator' AND table_name = ANY($1)
        GROUP BY grantee, table_name ORDER BY grantee, table_name`,
      [NEW_TABLES],
    );
    const out: Record<string, Record<string, string>> = {};
    for (const r of rows) (out[r.grantee] ??= {})[r.t] = r.p;
    return out;
  }

  beforeAll(async () => {
    cluster = await startCluster();
    // Pinned to 0006: this suite asserts the exact 0006 version list; 0007 control tables are covered
    // by config-tables.int.test.ts.
    await migrateUp(cluster.url('migrator'), { target: 6 });
    await q(
      `INSERT INTO control.tenants (id, slug, legal_name) VALUES ($1,'acme','Acme'), ($2,'beta','Beta')`,
      [T1, T2],
    );
  });
  afterAll(async () => {
    await cluster?.stop();
  });

  it('applies 0006 after 0005 (contiguous runner) and creates the two control tables without RLS', async () => {
    const applied = await q<{ version: number }>(
      'SELECT version FROM ems_migrations.applied ORDER BY version',
    );
    expect(applied.map((r) => Number(r.version))).toEqual([1, 2, 3, 4, 5, 6]);
    const rows = await q<{ t: string; rls: boolean }>(
      `SELECT c.relname AS t, c.relrowsecurity AS rls FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'control' AND c.relname = ANY($1) AND c.relkind = 'r' ORDER BY c.relname`,
      [NEW_TABLES],
    );
    expect(rows).toEqual([
      { t: 'provisioning_jobs', rls: false },
      { t: 'tenant_keys', rls: false },
    ]);
  });

  it('grants exactly the §6.2.2 privileges (no DELETE for anyone; nothing to app_rw / analytics_ro)', async () => {
    expect(await grantMatrix()).toEqual(EXPECTED_GRANTS);
  });

  it('mutation check: an injected grant to app_rw is caught by the matrix assertion', async () => {
    await q('GRANT SELECT ON control.tenant_keys TO app_rw');
    try {
      expect((await grantMatrix()).app_rw).toEqual({ tenant_keys: 'SELECT' });
      expect(await grantMatrix()).not.toEqual(EXPECTED_GRANTS);
    } finally {
      await q('REVOKE SELECT ON control.tenant_keys FROM app_rw');
    }
    expect(await grantMatrix()).toEqual(EXPECTED_GRANTS);
  });

  it('runtime roles: app_rw / analytics_ro cannot read; platform_ro cannot write; control_rw cannot delete', async () => {
    for (const role of ['app_rw', 'analytics_ro'] as const)
      for (const t of NEW_TABLES)
        expect(
          `${role}:${t}:${await sqlState(as(role, `SELECT 1 FROM control.${t} LIMIT 1`))}`,
        ).toBe(`${role}:${t}:42501`);

    const insertKey = `INSERT INTO control.tenant_keys (tenant_id, purpose, key_version, kms_key_arn) VALUES ('${T1}','KEK_A',1,'${ARN}')`;
    expect(await sqlState(as('platform_ro', insertKey))).toBe('25006');
    expect(
      await sqlState(
        withClient(c().url('platform_ro'), async (m) => {
          await m.query('BEGIN READ WRITE');
          try {
            await m.query(insertKey);
          } finally {
            await m.query('ROLLBACK');
          }
        }),
      ),
    ).toBe('42501');

    // control_rw writes both tables, reads them back, and platform_ro reads them.
    await as('control_rw', insertKey);
    await as(
      'control_rw',
      `INSERT INTO control.tenant_keys (tenant_id, purpose, key_version, kms_key_arn, wrapped_material)
       VALUES ($1,'HMAC_A',1,$2,${WRAPPED})`,
      [T1, ARN],
    );
    await as(
      'control_rw',
      `INSERT INTO control.provisioning_jobs (tenant_id, step) VALUES ($1,'PENDING')`,
      [T1],
    );
    await as(
      'control_rw',
      `UPDATE control.provisioning_jobs SET step = 'KEYS_CREATED' WHERE tenant_id = $1`,
      [T1],
    );
    expect(
      await as<{ n: string }>(
        'platform_ro',
        `SELECT count(*)::text AS n FROM control.tenant_keys WHERE tenant_id = $1`,
        [T1],
      ),
    ).toEqual([{ n: '2' }]);
    expect(await as('platform_ro', `SELECT step FROM control.provisioning_jobs`)).toEqual([
      { step: 'KEYS_CREATED' },
    ]);

    for (const t of NEW_TABLES)
      expect(`${t}:${await sqlState(as('control_rw', `DELETE FROM control.${t}`))}`).toBe(
        `${t}:42501`,
      );
    expect(await sqlState(as('control_rw', 'TRUNCATE control.tenant_keys'))).toBe('42501');
  });

  it('enforces the §6.2.2 CHECK / PK / FK / partial-unique constraints', async () => {
    const k = (cols: string, vals: string) =>
      `INSERT INTO control.tenant_keys (${cols}) VALUES (${vals})`;
    const bad: Record<string, string> = {
      purpose: k('tenant_id, purpose, key_version, kms_key_arn', `'${T2}','KEK_C',1,'${ARN}'`),
      keyVersionZero: k(
        'tenant_id, purpose, key_version, kms_key_arn',
        `'${T2}','KEK_A',0,'${ARN}'`,
      ),
      kekWithoutArn: k('tenant_id, purpose, key_version', `'${T2}','KEK_B',1`),
      kekWithMaterial: k(
        'tenant_id, purpose, key_version, kms_key_arn, wrapped_material',
        `'${T2}','KEK_B',1,'${ARN}',${WRAPPED}`,
      ),
      secretUnwrapped: k(
        'tenant_id, purpose, key_version, kms_key_arn',
        `'${T2}','AUDIT_B',1,'${ARN}'`,
      ),
      status: k(
        'tenant_id, purpose, key_version, kms_key_arn, status',
        `'${T2}','KEK_A',1,'${ARN}','REVOKED'`,
      ),
      unknownTenant: k(
        'tenant_id, purpose, key_version, kms_key_arn',
        `'00000000-0000-7000-8000-0000000000ff','KEK_A',1,'${ARN}'`,
      ),
      pkDuplicate: k(
        'tenant_id, purpose, key_version, kms_key_arn, status',
        `'${T1}','KEK_A',1,'${ARN}','DECRYPT_ONLY'`,
      ),
      secondActive: k('tenant_id, purpose, key_version, kms_key_arn', `'${T1}','KEK_A',2,'${ARN}'`),
      jobStep: `INSERT INTO control.provisioning_jobs (tenant_id, step) VALUES ('${T2}','DONE')`,
      jobUnknownTenant: `INSERT INTO control.provisioning_jobs (tenant_id, step) VALUES ('00000000-0000-7000-8000-0000000000ff','PENDING')`,
      jobDuplicate: `INSERT INTO control.provisioning_jobs (tenant_id, step) VALUES ('${T1}','PENDING')`,
    };
    const results: Record<string, string> = {};
    for (const [name, sql] of Object.entries(bad)) results[name] = await sqlState(q(sql));
    expect(results).toEqual({
      purpose: '23514',
      keyVersionZero: '23514',
      kekWithoutArn: '23514',
      kekWithMaterial: '23514',
      secretUnwrapped: '23514',
      status: '23514',
      unknownTenant: '23503',
      pkDuplicate: '23505',
      secondActive: '23505',
      jobStep: '23514',
      jobUnknownTenant: '23503',
      jobDuplicate: '23505',
    });

    // One ACTIVE row per (tenant, purpose); a rotated predecessor may stay DECRYPT_ONLY (§5.4.9.1).
    await q(
      `UPDATE control.tenant_keys SET status = 'DECRYPT_ONLY' WHERE tenant_id = $1 AND purpose = 'KEK_A'`,
      [T1],
    );
    await q(k('tenant_id, purpose, key_version, kms_key_arn', `'${T1}','KEK_A',2,'${ARN}'`));
    expect(
      await q(
        `SELECT key_version, status FROM control.tenant_keys WHERE tenant_id = $1 AND purpose = 'KEK_A' ORDER BY key_version`,
        [T1],
      ),
    ).toEqual([
      { key_version: 1, status: 'DECRYPT_ONLY' },
      { key_version: 2, status: 'ACTIVE' },
    ]);
  });

  it('keeps control.tenants deletion blocked by the FK while key rows exist', async () => {
    expect(await sqlState(q(`DELETE FROM control.tenants WHERE id = $1`, [T1]))).toBe('23503');
  });

  it('rolls back to 0005 and re-applies cleanly (repeatable)', async () => {
    await migrateDown(c().url('migrator'), { target: 5 });
    expect(
      await q(`SELECT 1 FROM pg_tables WHERE schemaname = 'control' AND tablename = ANY($1)`, [
        NEW_TABLES,
      ]),
    ).toEqual([]);
    // 0005 objects are untouched by the 0006 rollback.
    expect(
      await q(
        `SELECT 1 FROM pg_tables WHERE schemaname = 'app' AND tablename = 'audit_chain_heads'`,
      ),
    ).toHaveLength(1);
    await migrateUp(c().url('migrator'), { target: 6 });
    expect(await grantMatrix()).toEqual(EXPECTED_GRANTS);
  });
});
