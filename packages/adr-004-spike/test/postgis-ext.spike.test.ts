// TEST-ONLY AD-01 spike for LLD-R1-ADR-004 (PostGIS + btree_gin in schema `ext`). Evidence for the ADR-004 risks:
//   S0 the full R0 schema (cluster roles, migrations 0001..latest, Gate 1) runs unchanged on a PostGIS image
//   S1 who can create the extensions (migrator vs bootstrap superuser)
//   S2 schema-qualified use by app_rw / analytics_ro with NO search_path change, on a partitioned RLS table
//   S3 tenant-leading GIN (btree_gin uuid opclass) is created and used by the planner
//   S4 Gate 1 and the `pg_depend.deptype = 'e'` exclusion predicate
//   S5 spatial_ref_sys with no grants (LLD 6.2.1 assumption) still lets geography(Point,4326) insert
//   S6 rollback before any punch exists (migration 0101 rollback text)
// It never touches the product schema beyond the R0 migrations and creates fixtures only in this container.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { CLUSTER_BOOTSTRAP_FILE, loadControlAllowlist, migrateUp, scanGate1 } from '@ems/db';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** Candidate test image (digest pinned, resolved 2026-12-23): PostgreSQL 16 + PostGIS 3.5 on Alpine. */
export const POSTGIS_IMAGE =
  'postgis/postgis:16-3.5-alpine@sha256:47e961a569fd52ff31f0fe205ed91eeab17d9f5fff6722e6d7ea6b588748b293';

const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const T1 = randomUUID();
const T2 = randomUUID();

describe('AD-01 spike: PostGIS + btree_gin in schema ext', () => {
  let container: StartedPostgreSqlContainer;
  let su: pg.Client;
  const urls: Record<string, string> = {};
  const roleClient = async (role: (typeof ROLES)[number]) => {
    const c = new pg.Client({ connectionString: urls[role] });
    await c.connect();
    return c;
  };
  const evidence: Record<string, unknown> = {};

  beforeAll(async () => {
    container = await new PostgreSqlContainer(POSTGIS_IMAGE).withStartupTimeout(240_000).start();
    su = new pg.Client({ connectionString: container.getConnectionUri() });
    await su.connect();
    await su.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
    for (const r of ROLES) {
      const pw = randomUUID().replace(/-/g, '');
      await su.query(`ALTER ROLE ${r} PASSWORD '${pw}'`);
      urls[r] =
        `postgres://${r}:${pw}@${container.getHost()}:${container.getPort()}/${container.getDatabase()}`;
    }
  });

  afterAll(async () => {
    await su?.end();
    await container?.stop();
    console.log('AD-01 EVIDENCE', JSON.stringify(evidence, null, 2));
  });

  it('S0: R0 migrations and Gate 1 run unchanged on the PostGIS image', async () => {
    const res = await migrateUp(urls['migrator']!);
    evidence['r0MigrationsApplied'] = res.applied.length;
    evidence['server'] = (await su.query<{ v: string }>('SELECT version() AS v')).rows[0]!.v;
    expect(res.current).toBeGreaterThanOrEqual(19);
    const gate = await scanGate1(su, { controlAllowlist: loadControlAllowlist() });
    evidence['gate1ViolationsBeforeExt'] = gate.length;
    expect(gate).toEqual([]);
  });

  it('S1: migrator cannot create the untrusted PostGIS extension; a bootstrap superuser can (schema owned by migrator)', async () => {
    // The official postgis image pre-installs PostGIS into `public` of the default database (and template1). Record it,
    // then remove it so the ADR-004 install can be tested from a clean state (a production image must not do this).
    const pre = await su.query<{ nsp: string }>(
      `SELECT n.nspname AS nsp FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'postgis'`,
    );
    evidence['imagePreinstalledPostgisSchema'] = pre.rows[0]?.nsp ?? 'none';
    await su.query('DROP EXTENSION IF EXISTS postgis CASCADE');
    const m = await roleClient('migrator');
    try {
      let migratorError = '';
      try {
        await m.query('CREATE SCHEMA ext AUTHORIZATION migrator');
      } catch (e) {
        migratorError = `CREATE SCHEMA: ${(e as Error).message}`;
      }
      evidence['migratorCreateSchema'] = migratorError || 'allowed';
    } finally {
      await m.end();
    }
    // The LLD text: "created by migrator (or by the Terraform bootstrap role)". Make the schema as superuser, owned by migrator.
    await su.query('CREATE SCHEMA IF NOT EXISTS ext AUTHORIZATION migrator');
    await su.query('REVOKE ALL ON SCHEMA ext FROM PUBLIC');
    const m2 = await roleClient('migrator');
    try {
      let err = '';
      try {
        await m2.query('CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA ext');
      } catch (e) {
        err = (e as Error).message;
      }
      evidence['migratorCreatePostgis'] = err || 'allowed';
      expect(err).toMatch(/permission denied|superuser/i);
      let err2 = '';
      try {
        await m2.query('CREATE EXTENSION IF NOT EXISTS btree_gin WITH SCHEMA ext');
      } catch (e) {
        err2 = (e as Error).message;
      }
      evidence['migratorCreateBtreeGin'] = err2 || 'allowed';
    } finally {
      await m2.end();
    }
    await su.query('CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA ext');
    await su.query('CREATE EXTENSION IF NOT EXISTS btree_gin WITH SCHEMA ext');
    await su.query('GRANT USAGE ON SCHEMA ext TO app_rw, analytics_ro');
    const v = await su.query<{ extname: string; extversion: string; nsp: string }>(
      `SELECT e.extname, e.extversion, n.nspname AS nsp FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
        WHERE e.extname IN ('postgis','btree_gin','btree_gist') ORDER BY 1`,
    );
    evidence['extensions'] = v.rows;
    expect(v.rows.find((r) => r.extname === 'postgis')?.nsp).toBe('ext');
    expect(v.rows.find((r) => r.extname === 'btree_gin')?.nsp).toBe('ext');
  });

  it('S2: app_rw uses geography schema-qualified on a partitioned RLS table, with no search_path change', async () => {
    await su.query(`
      CREATE TABLE app.spike_punches (
        tenant_id uuid NOT NULL, id uuid NOT NULL, punched_at timestamptz NOT NULL,
        geo_point ext.geography(Point, 4326),
        PRIMARY KEY (tenant_id, id, punched_at)
      ) PARTITION BY RANGE (punched_at);
      CREATE TABLE app.spike_punches_default PARTITION OF app.spike_punches DEFAULT;
      CREATE TABLE app.spike_punches_y2026m12 PARTITION OF app.spike_punches
        FOR VALUES FROM ('2026-12-01 00:00:00+00') TO ('2027-01-01 00:00:00+00');
      ALTER TABLE app.spike_punches OWNER TO migrator;
      ALTER TABLE app.spike_punches_default OWNER TO migrator;
      ALTER TABLE app.spike_punches_y2026m12 OWNER TO migrator;
      GRANT SELECT, INSERT ON app.spike_punches TO app_rw;`);
    for (const t of ['spike_punches', 'spike_punches_default', 'spike_punches_y2026m12']) {
      await su.query(`ALTER TABLE app.${t} ENABLE ROW LEVEL SECURITY; ALTER TABLE app.${t} FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON app.${t} USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());`);
    }
    const a = await roleClient('app_rw');
    try {
      const sp = (await a.query<{ search_path: string }>('SHOW search_path')).rows[0]!.search_path;
      evidence['appRwSearchPath'] = sp;
      expect(sp).not.toContain('ext');
      await a.query('BEGIN');
      await a.query("SELECT set_config('app.current_tenant', $1, true)", [T1]);
      await a.query(
        'INSERT INTO app.spike_punches (tenant_id, id, punched_at, geo_point) VALUES ($1, $2, $3, NULL)',
        [T1, randomUUID(), '2026-12-23T04:00:00Z'],
      );
      await a.query(
        `INSERT INTO app.spike_punches (tenant_id, id, punched_at, geo_point)
         VALUES ($1, $2, $3, ext.ST_GeogFromText('SRID=4326;POINT(77.5946 12.9716)'))`,
        [T1, randomUUID(), '2026-12-23T04:05:00Z'],
      );
      const read = await a.query<{ n: string; wkt: string | null }>(
        `SELECT count(*)::text AS n, max(ext.ST_AsText(geo_point::ext.geometry)) AS wkt FROM app.spike_punches`,
      );
      evidence['appRwGeoRead'] = read.rows[0];
      expect(read.rows[0]!.n).toBe('2');
      expect(read.rows[0]!.wkt).toContain('POINT');
      await a.query('COMMIT');
      // Cross-tenant: T2 sees nothing and cannot insert a T1 row.
      await a.query('BEGIN');
      await a.query("SELECT set_config('app.current_tenant', $1, true)", [T2]);
      const none = await a.query('SELECT count(*)::int AS n FROM app.spike_punches');
      expect(none.rows[0].n).toBe(0);
      await a.query('SAVEPOINT x');
      await expect(
        a.query(
          'INSERT INTO app.spike_punches (tenant_id, id, punched_at) VALUES ($1, $2, now())',
          [T1, randomUUID()],
        ),
      ).rejects.toThrow(/row-level security/);
      await a.query('ROLLBACK TO x');
      await a.query('COMMIT');
      // The unqualified type name must NOT resolve (proves nothing leaked into search_path).
      await expect(a.query('SELECT NULL::geography')).rejects.toThrow(/does not exist/);
    } finally {
      await a.end();
    }
    const an = await roleClient('analytics_ro');
    try {
      const r = await an.query("SELECT ext.ST_AsText(ext.ST_GeogFromText('POINT(1 2)')) AS t");
      expect(r.rows[0].t).toBe('POINT(1 2)');
    } finally {
      await an.end();
    }
  });

  it('S3: tenant-leading GIN via btree_gin (uuid, jsonb_path_ops, tsvector, bytea[]) is created and used', async () => {
    await su.query(`
      CREATE TABLE app.spike_directory (
        tenant_id uuid NOT NULL, id uuid NOT NULL, name_token_bidx bytea[] NOT NULL DEFAULT '{}',
        search_tsv tsvector, attributes jsonb NOT NULL DEFAULT '{}', PRIMARY KEY (tenant_id, id));
      ALTER TABLE app.spike_directory OWNER TO migrator;`);
    const m = await roleClient('migrator');
    try {
      await m.query(
        'CREATE INDEX spike_dir_name_gin ON app.spike_directory USING gin (tenant_id, name_token_bidx)',
      );
      await m.query(
        'CREATE INDEX spike_dir_tsv_gin ON app.spike_directory USING gin (tenant_id, search_tsv)',
      );
      await m.query(
        'CREATE INDEX spike_dir_attr_gin ON app.spike_directory USING gin (tenant_id, attributes jsonb_path_ops)',
      );
    } finally {
      await m.end();
    }
    await su.query(
      `INSERT INTO app.spike_directory (tenant_id, id, search_tsv, attributes)
       SELECT $1::uuid, gen_random_uuid(), to_tsvector('simple', 'asha ' || g), jsonb_build_object('dept', g % 7)
         FROM generate_series(1, 2000) g`,
      [T1],
    );
    await su.query('ANALYZE app.spike_directory');
    await su.query('SET enable_seqscan = off');
    const plan = await su.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN SELECT id FROM app.spike_directory WHERE tenant_id = '${T1}' AND attributes @> '{"dept": 3}'`,
    );
    const text = plan.rows.map((r) => r['QUERY PLAN']).join('\n');
    evidence['ginPlan'] = text.split('\n').slice(0, 4);
    expect(text).toMatch(/spike_dir_attr_gin/);
    const opc = await su.query<{ opcname: string; nsp: string }>(
      `SELECT o.opcname, n.nspname AS nsp FROM pg_opclass o JOIN pg_namespace n ON n.oid = o.opcnamespace
        WHERE o.opcname = 'uuid_ops' AND o.opcmethod = (SELECT oid FROM pg_am WHERE amname = 'gin')`,
    );
    evidence['btreeGinUuidOpclass'] = opc.rows;
    expect(opc.rows.length).toBe(1);
  });

  it('S4: Gate 1 passes with ext present; the pg_depend e-predicate separates extension objects', async () => {
    // Fixture tables above were made without a grant model; drop them from the scan by removing them first.
    await su.query('DROP TABLE app.spike_directory');
    const gate = await scanGate1(su, { controlAllowlist: loadControlAllowlist() });
    evidence['gate1ViolationsWithExt'] = gate.map((v) => `${v.code} ${v.object}`);
    expect(gate.filter((v) => !v.object.startsWith('app.spike_punches'))).toEqual([]);
    // The LLD predicate (`pg_depend.deptype = 'e'`) marks the extension's own tables/views; its indexes and TOAST tables
    // hang off those through 'a'/'i' dependencies. Record exactly which relations the predicate misses.
    const ext = await su.query<{ name: string; kind: string; ext_owned: boolean }>(
      `SELECT c.relname AS name, c.relkind AS kind,
              EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e') AS ext_owned
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'ext' ORDER BY 1`,
    );
    evidence['extSchemaRelations'] = ext.rows;
    const tablesAndViews = ext.rows.filter((r) => ['r', 'p', 'v', 'm', 'f'].includes(r.kind));
    expect(tablesAndViews.length).toBeGreaterThan(0);
    expect(tablesAndViews.every((r) => r.ext_owned)).toBe(true);
    // Not covered by deptype 'e' alone: dependents of extension tables (indexes, TOAST) and composite types (relkind 'c').
    expect(
      ext.rows.filter((r) => !r.ext_owned).every((r) => ['i', 't', 'S', 'c'].includes(r.kind)),
    ).toBe(true);
  });

  it('S5: geography(Point,4326) works for app_rw when spatial_ref_sys has no grants', async () => {
    await su.query('REVOKE ALL ON ext.spatial_ref_sys FROM PUBLIC, app_rw, analytics_ro');
    const a = await roleClient('app_rw');
    try {
      await a.query('BEGIN');
      await a.query("SELECT set_config('app.current_tenant', $1, true)", [T1]);
      await a.query(
        `INSERT INTO app.spike_punches (tenant_id, id, punched_at, geo_point)
         VALUES ($1, $2, $3, ext.ST_GeogFromText('SRID=4326;POINT(72.8777 19.0760)'))`,
        [T1, randomUUID(), '2026-12-23T05:00:00Z'],
      );
      await a.query('COMMIT');
      await a.query('BEGIN');
      await a.query("SELECT set_config('app.current_tenant', $1, true)", [T1]);
      await a.query('SAVEPOINT s');
      let wrongSrid = '';
      try {
        await a.query(
          `INSERT INTO app.spike_punches (tenant_id, id, punched_at, geo_point)
           VALUES ($1, $2, $3, ext.ST_GeogFromText('SRID=4269;POINT(1 1)'))`,
          [T1, randomUUID(), '2026-12-23T05:01:00Z'],
        );
      } catch (e) {
        wrongSrid = (e as Error).message;
      }
      evidence['wrongSridInsert'] = wrongSrid || 'accepted';
      await a.query('ROLLBACK TO s');
      await a.query('COMMIT');
    } finally {
      await a.end();
    }
  });

  it('S6: rollback before any punch exists leaves a clean database', async () => {
    await su.query('DROP TABLE app.spike_punches');
    await su.query('DROP EXTENSION postgis; DROP EXTENSION btree_gin; DROP SCHEMA ext');
    const left = await su.query(
      "SELECT count(*)::int AS n FROM pg_namespace WHERE nspname = 'ext'",
    );
    expect(left.rows[0].n).toBe(0);
    const gate = await scanGate1(su, { controlAllowlist: loadControlAllowlist() });
    expect(gate).toEqual([]);
  });
});
