// Integration (needs Docker): S06-B3 feature-flag reads on real PostgreSQL 16 with all migrations —
// platform_ro source over control.feature_flags / feature_flag_overrides (R0 LLD DB-014/015, API-063 reads).
// Rows are seeded as control_rw (the only writer role). Covers real SQL: to_char(expires_at), jsonb
// round-trip of boolean/string/integer values, ordering, platform_ro privileges (SELECT only).
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { ProblemError, uuidv7 } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createFeatureFlagFacade, type FeatureFlagFacade } from '../public/index.js';
import { PlatformRoFeatureFlagSource } from '../infrastructure/platform-ro-feature-flag-source.js';

const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;

describe('S06-B3 feature flags: platform_ro source + facade', () => {
  let postgres: StartedPostgreSqlContainer;
  let controlRw: pg.Pool;
  let platformRo: pg.Pool;
  let facade: FeatureFlagFacade;
  let source: PlatformRoFeatureFlagSource;

  const flag = (
    key: string,
    valueType: string,
    defaultValue: unknown,
    expiresAt: string | null = null,
  ) =>
    controlRw.query(
      `INSERT INTO control.feature_flags (key, description, value_type, default_value, owner_module, expires_at)
       VALUES ($1, 'desc', $2, $3::jsonb, 'config', $4::date)`,
      [key, valueType, JSON.stringify(defaultValue), expiresAt],
    );
  const override = (key: string, scope: string, ref: string, value: unknown) =>
    controlRw.query(
      `INSERT INTO control.feature_flag_overrides (flag_key, scope, scope_ref, value, updated_by)
       VALUES ($1, $2, $3, $4::jsonb, 'op')`,
      [key, scope, ref, JSON.stringify(value)],
    );
  const code = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e instanceof ProblemError ? e.code : `OTHER:${String(e)}`;
    }
    return 'NO_ERROR';
  };

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer('postgres:16.16-alpine')
      .withStartupTimeout(120_000)
      .start();
    const passwords = Object.fromEntries(ROLES.map((r) => [r, randomBytes(18).toString('hex')]));
    const su = new pg.Client({ connectionString: postgres.getConnectionUri() });
    await su.connect();
    try {
      await su.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
      for (const role of ROLES) await su.query(`ALTER ROLE ${role} PASSWORD '${passwords[role]}'`);
    } finally {
      await su.end();
    }
    const url = (role: string) =>
      `postgresql://${role}:${passwords[role]}@${postgres.getHost()}:${postgres.getPort()}/${postgres.getDatabase()}`;
    await migrateUp(url('migrator'));
    controlRw = new pg.Pool({ connectionString: url('control_rw'), max: 4 });
    platformRo = new pg.Pool({ connectionString: url('platform_ro'), max: 4 });
    facade = createFeatureFlagFacade(platformRo);
    source = new PlatformRoFeatureFlagSource(platformRo);

    await flag('ff.bool', 'BOOLEAN', false, '2020-02-29'); // expired
    await flag('ff.str', 'STRING', 'blue');
    await flag('ff.int', 'INTEGER', 10, '2999-12-31');
    await flag('ff.empty', 'STRING', '');
    const tenant = uuidv7();
    await override('ff.bool', 'GLOBAL', '*', true);
    await override('ff.int', 'GLOBAL', '*', 20);
    await override('ff.int', 'PLAN_TIER', 'ENTERPRISE', 30);
    await override('ff.int', 'TENANT', tenant, 0);
    await override('ff.str', 'PLAN_TIER', 'FREE', 'red');
    (globalThis as { __ffTenant?: string }).__ffTenant = tenant;
  }, 180_000);

  afterAll(async () => {
    await Promise.all([controlRw?.end(), platformRo?.end()]);
    await postgres?.stop();
  });
  const tenant = () => (globalThis as { __ffTenant?: string }).__ffTenant!;

  it('listFlags orders by key and returns typed jsonb defaults + ISO expires_at + Date updated_at', async () => {
    const flags = await source.listFlags();
    expect(flags.map((f) => f.key)).toEqual(['ff.bool', 'ff.empty', 'ff.int', 'ff.str']);
    const byKey = Object.fromEntries(flags.map((f) => [f.key, f]));
    expect(byKey['ff.bool']).toMatchObject({
      valueType: 'BOOLEAN',
      defaultValue: false,
      expiresAt: '2020-02-29',
      version: 1,
      ownerModule: 'config',
      description: 'desc',
    });
    expect(byKey['ff.str']).toMatchObject({ defaultValue: 'blue', expiresAt: null });
    expect(byKey['ff.empty']!.defaultValue).toBe('');
    expect(byKey['ff.int']).toMatchObject({ defaultValue: 10, expiresAt: '2999-12-31' });
    expect(byKey['ff.int']!.updatedAt).toBeInstanceOf(Date);
  });

  it('getFlag / listOverrides(key) use parameters; unknown key => null / []', async () => {
    expect(await source.getFlag('ff.int')).toMatchObject({ key: 'ff.int', defaultValue: 10 });
    expect(await source.getFlag('ff.nope')).toBeNull();
    expect(await source.getFlag("ff.int' OR '1'='1")).toBeNull();
    expect(await source.listOverrides('ff.nope')).toEqual([]);
    const o = await source.listOverrides('ff.int');
    expect(o.map((x) => `${x.scope}/${x.scopeRef}`)).toEqual([
      'GLOBAL/*',
      'PLAN_TIER/ENTERPRISE',
      `TENANT/${tenant()}`,
    ]);
    expect(o.map((x) => x.value)).toEqual([20, 30, 0]);
    expect(o[0]).toMatchObject({ flagKey: 'ff.int', updatedBy: 'op' });
    expect(o[0]!.updatedAt).toBeInstanceOf(Date);
    expect((await source.listOverrides()).length).toBe(5);
  });

  it('evaluate: precedence matrix over real rows', async () => {
    const E = 'ENTERPRISE' as const;
    expect(await facade.evaluate('ff.int')).toEqual({ value: 20, source: 'GLOBAL' });
    expect(await facade.evaluate('ff.int', { planTier: E })).toEqual({
      value: 30,
      source: 'PLAN_TIER',
    });
    expect(await facade.evaluate('ff.int', { planTier: 'FREE' })).toEqual({
      value: 20,
      source: 'GLOBAL',
    });
    // TENANT override 0 (falsy) beats PLAN_TIER 30
    expect(await facade.evaluate('ff.int', { tenantId: tenant(), planTier: E })).toEqual({
      value: 0,
      source: 'TENANT',
    });
    expect(await facade.evaluate('ff.int', { tenantId: uuidv7(), planTier: E })).toEqual({
      value: 30,
      source: 'PLAN_TIER',
    });
    expect(await facade.evaluate('ff.str')).toEqual({ value: 'blue', source: 'DEFAULT' });
    expect(await facade.evaluate('ff.str', { planTier: 'FREE' })).toEqual({
      value: 'red',
      source: 'PLAN_TIER',
    });
  });

  it('expired flag is still listed and evaluated (expires_at is passthrough only)', async () => {
    const v = await facade.get('ff.bool');
    expect(v.definition.expiresAt).toBe('2020-02-29');
    expect(await facade.isEnabled('ff.bool')).toBe(true);
    expect(await facade.isEnabled('ff.str')).toBe(false);
  });

  it('list groups overrides per flag; get unknown => NOT_FOUND_RESOURCE', async () => {
    const all = await facade.list();
    expect(Object.fromEntries(all.map((v) => [v.definition.key, v.overrides.length]))).toEqual({
      'ff.bool': 1,
      'ff.empty': 0,
      'ff.int': 3,
      'ff.str': 1,
    });
    expect(await code(facade.get('ff.nope'))).toBe('NOT_FOUND_RESOURCE');
  });

  it('platform_ro is read-only on flag tables (DB-014/015 grants)', async () => {
    for (const t of ['control.feature_flags', 'control.feature_flag_overrides']) {
      const { rows } = await platformRo.query<{ p: boolean }>(
        `SELECT bool_or(has_table_privilege('platform_ro', $1, p)) AS p
           FROM unnest(ARRAY['INSERT','UPDATE','DELETE']) AS p`,
        [t],
      );
      expect(rows[0]!.p).toBe(false);
    }
    for (const sql of [
      `UPDATE control.feature_flags SET version = 99`,
      `DELETE FROM control.feature_flag_overrides`,
      `INSERT INTO control.feature_flags (key, description, value_type, default_value, owner_module)
         VALUES ('ff.hack', 'x', 'BOOLEAN', 'true', 'x')`,
    ]) {
      // 25006 = platform_ro sessions are default_transaction_read_only; 42501 = no privilege
      await expect(platformRo.query(sql)).rejects.toMatchObject({
        code: expect.stringMatching(/^(42501|25006)$/),
      });
    }
  });

  it('DB CHECKs reject bad key / value_type / scope (defence in depth under the domain checks)', async () => {
    await expect(flag('Bad-Key', 'BOOLEAN', true)).rejects.toMatchObject({ code: '23514' });
    await expect(flag('ff.json', 'JSON', {})).rejects.toMatchObject({ code: '23514' });
    await expect(override('ff.int', 'USER', 'x', 1)).rejects.toMatchObject({ code: '23514' });
    await expect(override('ff.missing', 'GLOBAL', '*', 1)).rejects.toMatchObject({ code: '23503' });
  });
});
