// Unit test (no Docker): migration file validation (R0 LLD §6.4 runner rules).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { MigrationError, loadMigrations } from '../src/migrate.js';

const dirs: string[] = [];
function dirWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'ems-mig-'));
  dirs.push(dir);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}
const reversible = (file: string) =>
  `-- ems:phase expand\n-- ems:reversible yes\n-- ems:rollback ${file.replace(/\.sql$/, '.down.sql')}\nSELECT 1;\n`;

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('loadMigrations', () => {
  it('loads the shipped migrations in order with checksums', () => {
    const migrations = loadMigrations();
    expect(migrations[0]).toMatchObject({
      version: 1,
      name: 'foundation',
      phase: 'expand',
      reversible: true,
    });
    expect(migrations[0]?.rollbackSql).toContain('DROP SCHEMA app RESTRICT');
    expect(migrations[0]?.checksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it('orders by version and accepts an irreversible contract migration', () => {
    const dir = dirWith({
      '0002_drop_old.sql': '-- ems:phase contract\n-- ems:reversible no\nSELECT 1;\n',
      '0001_a.sql': reversible('0001_a.sql'),
      '0001_a.down.sql': 'SELECT 1;\n',
    });
    const [first, second] = loadMigrations(dir);
    expect(first?.version).toBe(1);
    expect(second).toMatchObject({ version: 2, phase: 'contract', reversible: false });
    expect(second?.rollbackSql).toBeUndefined();
  });

  it.each([
    ['bad file name', { '1_a.sql': reversible('1_a.sql') }, /NNNN_<slug>/],
    ['missing phase', { '0001_a.sql': '-- ems:reversible no\n' }, /ems:phase/],
    [
      'unknown phase',
      { '0001_a.sql': '-- ems:phase migrate\n-- ems:reversible no\n' },
      /ems:phase/,
    ],
    ['missing reversible', { '0001_a.sql': '-- ems:phase expand\n' }, /ems:reversible/],
    [
      'wrong rollback name',
      { '0001_a.sql': '-- ems:phase expand\n-- ems:reversible yes\n-- ems:rollback x.sql\n' },
      /ems:rollback 0001_a\.down\.sql/,
    ],
    ['missing rollback file', { '0001_a.sql': reversible('0001_a.sql') }, /is missing/],
    ['version gap', { '0002_a.sql': '-- ems:phase expand\n-- ems:reversible no\n' }, /contiguous/],
  ])('rejects %s', (_label, files, message) => {
    expect(() => loadMigrations(dirWith(files))).toThrow(MigrationError);
    expect(() => loadMigrations(dirWith(files))).toThrow(message);
  });

  it('changes the checksum when a file changes', () => {
    const a = loadMigrations(
      dirWith({ '0001_a.sql': '-- ems:phase expand\n-- ems:reversible no\nSELECT 1;\n' }),
    );
    const b = loadMigrations(
      dirWith({ '0001_a.sql': '-- ems:phase expand\n-- ems:reversible no\nSELECT 2;\n' }),
    );
    expect(a[0]?.checksum).not.toBe(b[0]?.checksum);
  });
});
