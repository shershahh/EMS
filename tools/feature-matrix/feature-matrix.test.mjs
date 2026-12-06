// LLD-R0-TEST-061 validator tests (S00-C8). Built-in `node:test`; synthetic matrices below are test
// data only. The capacity budgets here are synthetic too: the real `budget_points` is a Product Owner
// input and does not exist in the repository yet.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { DEFAULT_MATRIX, main, validateCapacity, validateMatrix } from './validate.mjs';

const script = fileURLToPath(new URL('./validate.mjs', import.meta.url));
const real = parse(readFileSync(DEFAULT_MATRIX, 'utf8'));
const tmp = mkdtempSync(join(tmpdir(), 'ems-fm-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const f = (id, priority, release, depends_on = []) => ({
  id,
  name: `Feature ${id}`,
  priority,
  release,
  depends_on,
  department: 'Test',
  source: 'N',
});
const errorsOf = (features) => validateMatrix({ features }).errors;
const run = (args) => {
  const lines = [];
  const code = main(args, (l) => lines.push(l));
  return { code, text: lines.join('\n') };
};
const writeYaml = (name, text) => {
  const p = join(tmp, name);
  writeFileSync(p, text);
  return p;
};

describe('real matrix (Blueprint v5.1 §14)', () => {
  it('passes every structural check', () => {
    assert.deepEqual(validateMatrix(real).errors, []);
  });

  it('has the 221 rows and per-section counts stated in the §14 legend', () => {
    const counts = {};
    for (const x of real.features) counts[x.department] = (counts[x.department] ?? 0) + 1;
    assert.equal(real.features.length, 221);
    assert.deepEqual(counts, {
      'Platform & Admin': 30,
      'Billing & Subscription': 12,
      Employee: 13,
      Manager: 10,
      HR: 26,
      Leave: 2,
      Attendance: 14,
      'IT Support / ITSM': 10,
      'Ticketing Core': 2,
      'IT Asset Management': 10,
      'Finance & Accounts': 11,
      Payroll: 27,
      Facilities: 8,
      Procurement: 8,
      'Compliance & Legal': 7,
      'Performance & Learning': 8,
      'Engagement, Benefits & Travel': 9,
      Analytics: 6,
      AI: 8,
    });
  });

  it('has the 14 R0 features of R0 LLD §2.1, with their dependencies', () => {
    const r0 = real.features.filter((x) => x.release === 'R0').map((x) => [x.id, x.depends_on]);
    assert.deepEqual(r0, [
      ['PA-01', []],
      ['PA-02', ['PA-01']],
      ['PA-03', []],
      ['PA-04', ['PA-01']],
      ['PA-05', ['PA-04']],
      ['PA-06', ['PA-02', 'PA-03', 'PA-07']],
      ['PA-07', ['PA-04']],
      ['PA-09', ['PA-04']],
      ['PA-13', ['PA-04']],
      ['PA-21', ['PA-04']],
      ['PA-23', ['PA-04']],
      ['PA-26', []],
      ['PA-28', []],
      ['PA-29', ['PA-04']],
    ]);
  });
});

describe('structural checks fail with a useful message', () => {
  it('1. unique IDs', () => {
    assert.deepEqual(errorsOf([f('AA-01', 'P0', 'R0'), f('AA-01', 'P1', 'R1')]), [
      'unique-ids: AA-01 appears more than once',
    ]);
  });

  it('2. no dangling dependencies', () => {
    assert.deepEqual(errorsOf([f('AA-01', 'P0', 'R0', ['ZZ-99'])]), [
      'dangling-dependency: AA-01 depends on ZZ-99, which is not in the matrix',
    ]);
  });

  it('3. no dependency cycles (including self-dependency)', () => {
    assert.deepEqual(
      errorsOf([
        f('AA-03', 'P0', 'R0', ['AA-01']),
        f('AA-01', 'P0', 'R0', ['AA-02']),
        f('AA-02', 'P0', 'R0', ['AA-03']),
      ]),
      ['no-cycles: AA-01 -> AA-02 -> AA-03 -> AA-01'],
    );
    assert.deepEqual(errorsOf([f('AA-01', 'P0', 'R0', ['AA-01'])]), ['no-cycles: AA-01 -> AA-01']);
  });

  it('4. rule 1: a dependency is at least as urgent as its dependent', () => {
    assert.deepEqual(errorsOf([f('AA-01', 'P2', 'R1', ['AA-02']), f('AA-02', 'P3', 'R1')]), [
      'rule-1-priority: AA-01 (P2) depends on AA-02 (P3); a dependency must be at least as urgent as the feature that depends on it ([BP] §12.2 rule 1)',
    ]);
    assert.deepEqual(errorsOf([f('AA-01', 'P3', 'R1', ['AA-02']), f('AA-02', 'P2', 'R1')]), []);
  });

  it('5. rule 2: a feature never ships before a dependency (R2a before R2b)', () => {
    assert.deepEqual(errorsOf([f('AA-01', 'P1', 'R2a', ['AA-02']), f('AA-02', 'P1', 'R2b')]), [
      'rule-2-release: AA-01 (R2a) depends on AA-02 (R2b); a feature must not ship before any dependency ([BP] §12.2 rule 2)',
    ]);
    assert.deepEqual(errorsOf([f('AA-01', 'P1', 'R2b', ['AA-02']), f('AA-02', 'P1', 'R2a')]), []);
  });

  it('rejects malformed rows before the structural rules', () => {
    const bad = { ...f('AA-01', 'P9', 'R7'), source: 'X' };
    assert.deepEqual(errorsOf([bad]), [
      'schema: features[0] (AA-01): `priority` must be one of P0, P1, P2, P3, P4',
      'schema: features[0] (AA-01): `release` must be one of R0, R1, R2a, R2b, R3, R4, R5',
      'schema: features[0] (AA-01): `source` must be B or N',
    ]);
    assert.deepEqual(validateMatrix({}).errors, ['schema: top-level `features` must be a list']);
  });
});

describe('determinism', () => {
  it('reports the same errors in the same order regardless of row order', () => {
    const rows = [
      f('AA-01', 'P2', 'R1', ['AA-02', 'ZZ-01']),
      f('AA-02', 'P3', 'R2a', ['AA-03']),
      f('AA-03', 'P3', 'R2a', ['AA-02']),
      f('AA-04', 'P0', 'R0'),
      f('AA-04', 'P0', 'R0'),
    ];
    const expected = errorsOf(rows);
    assert.equal(expected.length, 5);
    assert.deepEqual(errorsOf([...rows].reverse()), expected);
    assert.deepEqual(errorsOf([rows[2], rows[0], rows[4], rows[1], rows[3]]), expected);
  });

  it('prints identical output on repeated runs of the real matrix', () => {
    assert.deepEqual(run([]), run([]));
  });
});

describe('CLI and exit codes (the CI step fails when validation fails)', () => {
  it('exits 0 on the real matrix and passes the capacity check against the real budget (S00-C8 closure)', () => {
    const r = spawnSync(process.execPath, [script, '--require-capacity'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /221 features \(R0 14, R1 51, R2a 38, R2b 30, R3 33, R4 41, R5 14\)/);
    assert.match(r.stdout, /capacity: PASS/);
    assert.match(r.stdout, /TEST-061 structural checks PASS/);
  });

  it('exits 1 and names the violation on a broken matrix', () => {
    const matrix = writeYaml(
      'broken.yml',
      'features:\n  - {id: AA-01, name: A, priority: P0, release: R0, depends_on: [AA-02], department: T, source: N}\n',
    );
    // No budget file: isolates the structural violation from the real capacity budget.
    const noBudget = join(dirname(matrix), 'no-budget.yml');
    const r = spawnSync(process.execPath, [script, '--matrix', matrix, '--budget', noBudget], {
      encoding: 'utf8',
    });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /dangling-dependency: AA-01 depends on AA-02/);
    assert.match(r.stdout, /TEST-061 FAIL: 1 violation\(s\)/);
  });

  it('exits 2 on unreadable YAML or an unknown argument', () => {
    const matrix = writeYaml('garbage.yml', 'features: [unclosed\n');
    assert.equal(spawnSync(process.execPath, [script, '--matrix', matrix]).status, 2);
    assert.equal(spawnSync(process.execPath, [script, '--bogus']).status, 2);
  });
});

describe('capacity (gated on Product Owner input)', () => {
  const small = [f('AA-01', 'P0', 'R0'), f('AA-02', 'P0', 'R0', ['AA-01']), f('AA-03', 'P1', 'R1')];

  it('is pending, not passing, while no budget file exists; --require-capacity fails', () => {
    const missing = join(tmp, 'absent.yml');
    assert.equal(run(['--budget', missing]).code, 0);
    assert.match(run(['--budget', missing]).text, /capacity: PENDING OWNER INPUT/);
    const required = run(['--budget', missing, '--require-capacity']);
    assert.equal(required.code, 1);
    assert.match(required.text, /capacity-budget\.yml is required/);
  });

  it('passes a budget whose features match the matrix release exactly', () => {
    assert.deepEqual(
      validateCapacity(small, { release: 'R0', budget_points: 10, features: ['AA-01', 'AA-02'] })
        .errors,
      [],
    );
  });

  it('rejects the placeholder instead of treating it as a value', () => {
    assert.deepEqual(
      validateCapacity(small, {
        release: 'R0',
        budget_points: '<set by Product Owner>',
        features: ['AA-01', 'AA-02'],
      }).errors,
      [
        'capacity: entry 0 (R0): `budget_points` must be the Product Owner\'s positive number (got "<set by Product Owner>")',
      ],
    );
  });

  it('fails when the budget and matrix disagree on a release', () => {
    assert.deepEqual(
      validateCapacity(small, { release: 'R0', budget_points: 10, features: ['AA-01', 'AA-03'] })
        .errors,
      [
        'capacity: entry 0 (R0): AA-03 is in release R1 in the matrix',
        'capacity: entry 0 (R0): AA-02 is in the matrix for R0 but missing from the budget',
      ],
    );
  });

  it('wires a budget file into the CLI result', () => {
    const matrix = writeYaml(
      'small.yml',
      'features:\n  - {id: AA-01, name: A, priority: P0, release: R0, depends_on: [], department: T, source: N}\n',
    );
    const good = writeYaml('budget-good.yml', 'release: R0\nbudget_points: 5\nfeatures: [AA-01]\n');
    const bad = writeYaml('budget-bad.yml', 'release: R0\nbudget_points: 5\nfeatures: []\n');
    assert.equal(run(['--matrix', matrix, '--budget', good, '--require-capacity']).code, 0);
    assert.match(run(['--matrix', matrix, '--budget', good]).text, /capacity: PASS/);
    assert.equal(run(['--matrix', matrix, '--budget', bad]).code, 1);
  });
});
