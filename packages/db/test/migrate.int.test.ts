// Integration test (needs Docker): the S01-C1 migration runner and 0001_foundation on PostgreSQL 16
// (R0 LLD §6.4: runner as `migrator`, one transaction per file, checksum-locked history, rollback files).
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  DEFAULT_MIGRATIONS_DIR,
  loadMigrations,
  MigrationError,
  migrateDown,
  migrateUp,
} from '../src/migrate.js';
import { startCluster, withClient, type TestCluster } from './support/cluster.js';

// Every real migration on disk, so these runner tests stay valid as later slices add migrations.
const ALL = loadMigrations().map((m) => m.version);
const LATEST = Math.max(...ALL);
const NEXT = String(LATEST + 1).padStart(4, '0');

describe('S01-C1 migration runner', () => {
  let cluster: TestCluster | undefined;
  const tmpDirs: string[] = [];
  const c = (): TestCluster => {
    if (!cluster) throw new Error('cluster did not start');
    return cluster;
  };
  const copyOfMigrations = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ems-mig-int-'));
    tmpDirs.push(dir);
    cpSync(DEFAULT_MIGRATIONS_DIR, dir, { recursive: true });
    return dir;
  };
  const schemas = () =>
    withClient(c().url('migrator'), async (m) => {
      const r = await m.query<{ nspname: string; owner: string }>(
        `SELECT nspname, pg_get_userbyid(nspowner) AS owner FROM pg_namespace
          WHERE nspname IN ('app', 'control', 'ref') ORDER BY nspname`,
      );
      return r.rows;
    });

  beforeAll(async () => {
    cluster = await startCluster();
  });
  afterAll(async () => {
    for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
    await cluster?.stop();
  });

  it('refuses to run as any role other than migrator', async () => {
    await expect(migrateUp(c().url('app_rw'))).rejects.toThrow(MigrationError);
    await expect(migrateUp(c().url('app_rw'))).rejects.toThrow(/only as migrator/);
  });

  it('applies every migration and creates migrator-owned schemas', async () => {
    expect(await migrateUp(c().url('migrator'))).toEqual({ applied: ALL, current: LATEST });
    expect(await schemas()).toEqual([
      { nspname: 'app', owner: 'migrator' },
      { nspname: 'control', owner: 'migrator' },
      { nspname: 'ref', owner: 'migrator' },
    ]);
  });

  it('is a no-op when nothing is pending', async () => {
    expect(await migrateUp(c().url('migrator'))).toEqual({ applied: [], current: LATEST });
  });

  it('keeps migration history invisible to runtime roles', async () => {
    await withClient(c().url('app_rw'), async (a) => {
      const r = await a.query<{ usage: boolean }>(
        `SELECT has_schema_privilege('ems_migrations', 'USAGE') AS usage`,
      );
      expect(r.rows[0]?.usage).toBe(false);
    });
  });

  it('app.current_tenant() is NULL when unset or empty and the bound uuid when set', async () => {
    await withClient(c().url('app_rw'), async (a) => {
      expect((await a.query('SELECT app.current_tenant() AS t')).rows[0]).toEqual({ t: null });
      await a.query('BEGIN');
      await a.query(`SELECT set_config('app.current_tenant', '', true)`);
      expect((await a.query('SELECT app.current_tenant() AS t')).rows[0]).toEqual({ t: null });
      const id = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
      await a.query(`SELECT set_config('app.current_tenant', $1, true)`, [id]);
      expect((await a.query('SELECT app.current_tenant() AS t')).rows[0]).toEqual({ t: id });
      await a.query('ROLLBACK');
    });
  });

  it('app.reject_mutation() blocks UPDATE and DELETE with EMS_LEDGER_IMMUTABLE', async () => {
    await withClient(c().url('migrator'), async (m) => {
      await m.query('BEGIN');
      try {
        await m.query(
          `CREATE TABLE app.ledger_probe (tenant_id uuid NOT NULL, id int NOT NULL, PRIMARY KEY (tenant_id, id))`,
        );
        await m.query(`CREATE TRIGGER ledger_probe_immutable BEFORE UPDATE OR DELETE ON app.ledger_probe
                         FOR EACH ROW EXECUTE FUNCTION app.reject_mutation()`);
        await m.query(
          `INSERT INTO app.ledger_probe VALUES ('0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', 1)`,
        );
        await m.query('SAVEPOINT s');
        await expect(m.query('UPDATE app.ledger_probe SET id = 2')).rejects.toMatchObject({
          code: 'P0001',
          message: 'EMS_LEDGER_IMMUTABLE',
          detail: 'app.ledger_probe',
        });
        await m.query('ROLLBACK TO SAVEPOINT s');
        await expect(m.query('DELETE FROM app.ledger_probe')).rejects.toMatchObject({
          code: 'P0001',
        });
      } finally {
        await m.query('ROLLBACK');
      }
    });
  });

  it('stops when an applied migration was edited (checksum mismatch)', async () => {
    const dir = copyOfMigrations();
    writeFileSync(
      join(dir, '0001_foundation.sql'),
      '-- ems:phase expand\n-- ems:reversible yes\n-- ems:rollback 0001_foundation.down.sql\nSELECT 1;\n',
    );
    await expect(migrateUp(c().url('migrator'), { dir })).rejects.toThrow(/checksum mismatch/);
  });

  it('rolls a failing migration back completely and does not record it', async () => {
    const dir = copyOfMigrations();
    writeFileSync(
      join(dir, `${NEXT}_broken.sql`),
      '-- ems:phase expand\n-- ems:reversible no\nCREATE TABLE app.half_done (tenant_id uuid NOT NULL);\nSELECT 1/0;\n',
    );
    await expect(migrateUp(c().url('migrator'), { dir })).rejects.toThrow(
      `${NEXT}_broken.sql failed: division by zero`,
    );
    await withClient(c().url('migrator'), async (m) => {
      expect((await m.query(`SELECT to_regclass('app.half_done') AS t`)).rows[0]).toEqual({
        t: null,
      });
      expect(
        (await m.query('SELECT max(version) AS v FROM ems_migrations.applied')).rows[0],
      ).toEqual({ v: LATEST });
    });
  });

  it('refuses to roll back an irreversible migration', async () => {
    const dir = copyOfMigrations();
    writeFileSync(
      join(dir, `${NEXT}_contract.sql`),
      '-- ems:phase contract\n-- ems:reversible no\nSELECT 1;\n',
    );
    expect(await migrateUp(c().url('migrator'), { dir })).toEqual({
      applied: [LATEST + 1],
      current: LATEST + 1,
    });
    await expect(migrateDown(c().url('migrator'), { dir, target: LATEST })).rejects.toThrow(
      /not reversible/,
    );
    // test-only cleanup of the fake history row
    await withClient(c().url('migrator'), (m) =>
      m.query('DELETE FROM ems_migrations.applied WHERE version = $1', [LATEST + 1]),
    );
  });

  it('rolls back to an empty database and re-applies cleanly', async () => {
    expect(await migrateDown(c().url('migrator'), { target: 0 })).toEqual({
      applied: [...ALL].reverse(),
      current: 0,
    });
    expect(await schemas()).toEqual([]);
    expect(await migrateUp(c().url('migrator'))).toEqual({ applied: ALL, current: LATEST });
  });
});
