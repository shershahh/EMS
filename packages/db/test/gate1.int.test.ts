// Integration test (needs Docker): LLD-R0-TEST-013 Gate 1 scanner on PostgreSQL 16.
// The real migrated schema must scan clean, and every check must fire on a fixture that breaks exactly
// that rule. Each fixture runs as `migrator` inside a transaction that is rolled back, so fixtures never
// see each other.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  loadControlAllowlist,
  scanGate1,
  type Gate1Code,
  type Gate1Violation,
} from '../src/gate1.js';
import { migrateUp } from '../src/migrate.js';
import { startCluster, withClient, type TestCluster } from './support/cluster.js';

const POLICY = `USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant())`;
/** A table that satisfies every Gate 1 rule. */
const goodTable = (name: string, extra = '') => `
  CREATE TABLE app.${name} (tenant_id uuid NOT NULL, id uuid NOT NULL, parent_id uuid${extra},
                            PRIMARY KEY (tenant_id, id));
  ALTER TABLE app.${name} ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.${name} FORCE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON app.${name} ${POLICY};`;
const rlsOn = (name: string) => `
  ALTER TABLE app.${name} ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.${name} FORCE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON app.${name} ${POLICY};`;
const partitioned = `
  CREATE TABLE app.g1_part (tenant_id uuid NOT NULL, id uuid NOT NULL, d date NOT NULL,
                            PRIMARY KEY (tenant_id, id, d)) PARTITION BY RANGE (d);
  ${rlsOn('g1_part')}
  CREATE TABLE app.g1_part_2027 PARTITION OF app.g1_part FOR VALUES FROM ('2027-01-01') TO ('2028-01-01');
  ${rlsOn('g1_part_2027')}`;

describe('LLD-R0-TEST-013 Gate 1 RLS scanner', () => {
  let cluster: TestCluster | undefined;
  const c = (): TestCluster => {
    if (!cluster) throw new Error('cluster did not start');
    return cluster;
  };

  /** Applies `sql` as migrator in a rolled-back transaction and returns what Gate 1 reports. */
  const scanWith = (
    sql: string,
    controlAllowlist: readonly string[] = loadControlAllowlist(),
  ): Promise<Gate1Violation[]> =>
    withClient(c().url('migrator'), async (m) => {
      await m.query('BEGIN');
      try {
        await m.query(sql);
        return await scanGate1(m, { controlAllowlist });
      } finally {
        await m.query('ROLLBACK');
      }
    });
  const codes = (v: Gate1Violation[]): Gate1Code[] => [...new Set(v.map((x) => x.code))].sort();

  beforeAll(async () => {
    cluster = await startCluster();
    await migrateUp(cluster.url('migrator'));
  });
  afterAll(async () => {
    await cluster?.stop();
  });

  it('the migrated schema has zero violations against the reviewed allowlist', async () => {
    const violations = await withClient(c().url('migrator'), (m) =>
      scanGate1(m, { controlAllowlist: loadControlAllowlist() }),
    );
    expect(violations).toEqual([]);
  });

  it('accepts template tables: tenant-leading FK and index, FK into ref, partitioned table', async () => {
    const sql = `
      CREATE TABLE ref.g1_country (code text PRIMARY KEY);
      ${goodTable('g1_parent')}
      ${goodTable('g1_child', ', country text REFERENCES ref.g1_country (code)')}
      ALTER TABLE app.g1_child ADD FOREIGN KEY (tenant_id, parent_id) REFERENCES app.g1_parent (tenant_id, id);
      CREATE INDEX ON app.g1_child (tenant_id, parent_id);
      CREATE UNIQUE INDEX ON app.g1_child (tenant_id, country) WHERE country IS NOT NULL;
      ${partitioned}
      CREATE TABLE control.g1_tenant (id uuid PRIMARY KEY);`;
    expect(await scanWith(sql, [...loadControlAllowlist(), 'g1_tenant'])).toEqual([]);
  });

  it.each<[Gate1Code, string]>([
    [
      'no-tenant-id',
      `CREATE TABLE app.g1_x (id uuid PRIMARY KEY); ${rlsOn('g1_x').replace(/CREATE POLICY[^;]+;/, '')}`,
    ],
    [
      'no-tenant-id',
      `CREATE TABLE app.g1_x (tenant_id text NOT NULL, id uuid, PRIMARY KEY (tenant_id, id));`,
    ],
    ['rls-not-enabled', `${goodTable('g1_x')} ALTER TABLE app.g1_x DISABLE ROW LEVEL SECURITY;`],
    ['rls-not-forced', `${goodTable('g1_x')} ALTER TABLE app.g1_x NO FORCE ROW LEVEL SECURITY;`],
    ['policy-missing', `${goodTable('g1_x')} DROP POLICY tenant_isolation ON app.g1_x;`],
    [
      'policy-not-template',
      `${goodTable('g1_x')} ALTER POLICY tenant_isolation ON app.g1_x USING (tenant_id IS NOT NULL);`,
    ],
    [
      'policy-not-template',
      `${goodTable('g1_x')} ALTER POLICY tenant_isolation ON app.g1_x TO app_rw;`,
    ],
    [
      'extra-policy',
      `${goodTable('g1_x')} CREATE POLICY g1_open ON app.g1_x FOR SELECT USING (true);`,
    ],
    [
      'pk-not-tenant-leading',
      `${goodTable('g1_x')} ALTER TABLE app.g1_x DROP CONSTRAINT g1_x_pkey, ADD PRIMARY KEY (id, tenant_id);`,
    ],
    [
      'pk-not-tenant-leading',
      `${goodTable('g1_x')} ALTER TABLE app.g1_x DROP CONSTRAINT g1_x_pkey;`,
    ],
    [
      'fk-not-tenant-first',
      `${goodTable('g1_parent')} ${goodTable('g1_x')}
       CREATE UNIQUE INDEX g1_parent_tid ON app.g1_parent (tenant_id, id);
       ALTER TABLE app.g1_x ADD FOREIGN KEY (parent_id, tenant_id) REFERENCES app.g1_parent (id, tenant_id);`,
    ],
    [
      'index-not-tenant-leading',
      `${goodTable('g1_x')} CREATE INDEX ON app.g1_x (parent_id, tenant_id);`,
    ],
    [
      'index-not-tenant-leading',
      `${goodTable('g1_x')} CREATE INDEX ON app.g1_x ((lower(parent_id::text)));`,
    ],
    ['partition-child-grant', `${partitioned} GRANT SELECT ON app.g1_part_2027 TO app_rw;`],
    [
      'rls-not-forced',
      partitioned.replace(/ALTER TABLE app\.g1_part_2027 FORCE ROW LEVEL SECURITY;/, ''),
    ],
    ['control-not-allowlisted', `CREATE TABLE control.g1_secret (id int PRIMARY KEY);`],
    [
      'current-tenant-function',
      `CREATE OR REPLACE FUNCTION app.current_tenant() RETURNS uuid LANGUAGE sql STABLE AS
       $$ SELECT '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'::uuid $$;`,
    ],
    ['current-tenant-function', `ALTER FUNCTION app.current_tenant() VOLATILE;`],
    [
      'ref-has-tenant-id',
      `CREATE TABLE ref.g1_bad (tenant_id uuid NOT NULL, code text PRIMARY KEY);`,
    ],
    [
      'tenant-data-outside-app',
      `CREATE SCHEMA g1_side; CREATE TABLE g1_side.t (tenant_id uuid NOT NULL);`,
    ],
  ])('reports %s', async (code, sql) => {
    expect(codes(await scanWith(sql))).toContain(code);
  });

  it('reports an allowlisted control table that does not exist', async () => {
    expect(codes(await scanWith('SELECT 1', [...loadControlAllowlist(), 'g1_missing']))).toEqual([
      'control-allowlist-stale',
    ]);
  });

  it('names the offending object', async () => {
    const v = await scanWith(
      `${goodTable('g1_x')} ALTER TABLE app.g1_x NO FORCE ROW LEVEL SECURITY;`,
    );
    expect(v).toEqual([
      { code: 'rls-not-forced', object: 'app.g1_x', detail: 'FORCE ROW LEVEL SECURITY missing' },
    ]);
  });
});
