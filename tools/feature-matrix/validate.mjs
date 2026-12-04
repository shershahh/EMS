// LLD-R0-TEST-061 feature-matrix validator (S00-C8). REQ-R0-057, R0 LLD §15.3 "feature matrix" row.
// [BP] §12.3: a CI script validates unique IDs, no dangling dependencies, no dependency cycles,
// rule 1 and rule 2 on every edge, and that each release's feature count matches the capacity budget
// file; a violation fails the build. [BP] §12.2: rule 1 (dependency/priority), rule 2 (release).
//
// Capacity: `capacity-budget.yml` and its `budget_points` are Product Owner input (R0 LLD §15.3) and
// are never invented. While the file is absent the capacity check reports PENDING OWNER INPUT;
// `--require-capacity` turns that into a failure once the input exists.
//
// Usage: node tools/feature-matrix/validate.mjs [--matrix <file>] [--budget <file>] [--require-capacity]
// Exit codes: 0 pass, 1 violations, 2 unreadable input or bad usage. Output is deterministic.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

/** [BP] §8.3 release plan order (R2 split into R2a and R2b). */
export const RELEASES = ['R0', 'R1', 'R2a', 'R2b', 'R3', 'R4', 'R5'];
/** [BP] §14 legend: P0 (most urgent) to P4. */
export const PRIORITIES = ['P0', 'P1', 'P2', 'P3', 'P4'];
/** [BP] §14 legend: Src B (baseline) or N (new). */
export const SOURCES = ['B', 'N'];
const ID = /^[A-Z]{2}-\d{2}$/;

const here = (file) => fileURLToPath(new URL(file, import.meta.url));
export const DEFAULT_MATRIX = here('./feature-matrix.yml');
export const DEFAULT_BUDGET = here('./capacity-budget.yml');

const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Field-level shape check; structural rules run only on well-formed rows. */
function checkShape(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.features)) {
    return { errors: ['schema: top-level `features` must be a list'], features: [] };
  }
  const features = [];
  doc.features.forEach((f, i) => {
    const at = `schema: features[${i}]${f && typeof f.id === 'string' ? ` (${f.id})` : ''}`;
    const bad = [];
    if (!f || typeof f !== 'object') bad.push('must be a mapping');
    else {
      if (typeof f.id !== 'string' || !ID.test(f.id)) bad.push('`id` must look like PA-01');
      if (typeof f.name !== 'string' || f.name.trim() === '') bad.push('`name` must be text');
      if (!PRIORITIES.includes(f.priority))
        bad.push(`\`priority\` must be one of ${PRIORITIES.join(', ')}`);
      if (!RELEASES.includes(f.release))
        bad.push(`\`release\` must be one of ${RELEASES.join(', ')}`);
      if (!Array.isArray(f.depends_on) || f.depends_on.some((d) => typeof d !== 'string'))
        bad.push('`depends_on` must be a list of feature IDs ([] for none)');
      if (typeof f.department !== 'string' || f.department.trim() === '')
        bad.push('`department` must be text');
      if (!SOURCES.includes(f.source)) bad.push('`source` must be B or N');
    }
    if (bad.length) errors.push(...bad.map((b) => `${at}: ${b}`));
    else features.push(f);
  });
  return { errors, features };
}

/** Returns each dependency cycle once, rotated to start at its smallest ID. */
function findCycles(byId) {
  const state = new Map();
  const cycles = new Map();
  const visit = (id, path) => {
    state.set(id, 'open');
    path.push(id);
    for (const dep of byId.get(id).depends_on) {
      if (!byId.has(dep)) continue;
      if (state.get(dep) === 'open') {
        const loop = path.slice(path.indexOf(dep));
        const start = loop.indexOf([...loop].sort(byCode)[0]);
        const canon = [...loop.slice(start), ...loop.slice(0, start)];
        cycles.set(canon.join(' -> '), canon);
      } else if (!state.has(dep)) visit(dep, path);
    }
    path.pop();
    state.set(id, 'done');
  };
  for (const id of [...byId.keys()].sort(byCode)) if (!state.has(id)) visit(id, []);
  return [...cycles.values()].sort((a, b) => byCode(a.join(), b.join()));
}

/**
 * Structural checks of [BP] §12.3 (all but capacity).
 * @returns {{ errors: string[], features: object[] }}
 */
export function validateMatrix(doc) {
  const { errors, features } = checkShape(doc);
  const byId = new Map();
  const dups = new Set();
  for (const f of features) {
    if (byId.has(f.id)) dups.add(f.id);
    else byId.set(f.id, f);
  }
  for (const id of [...dups].sort(byCode)) errors.push(`unique-ids: ${id} appears more than once`);

  for (const f of [...byId.values()].sort((a, b) => byCode(a.id, b.id))) {
    for (const dep of [...f.depends_on].sort(byCode)) {
      const target = byId.get(dep);
      if (!target) {
        errors.push(`dangling-dependency: ${f.id} depends on ${dep}, which is not in the matrix`);
        continue;
      }
      if (PRIORITIES.indexOf(target.priority) > PRIORITIES.indexOf(f.priority))
        errors.push(
          `rule-1-priority: ${f.id} (${f.priority}) depends on ${dep} (${target.priority}); a dependency must be at least as urgent as the feature that depends on it ([BP] §12.2 rule 1)`,
        );
      if (RELEASES.indexOf(f.release) < RELEASES.indexOf(target.release))
        errors.push(
          `rule-2-release: ${f.id} (${f.release}) depends on ${dep} (${target.release}); a feature must not ship before any dependency ([BP] §12.2 rule 2)`,
        );
    }
  }
  for (const cycle of findCycles(byId))
    errors.push(`no-cycles: ${[...cycle, cycle[0]].join(' -> ')}`);
  return { errors, features: [...byId.values()] };
}

/**
 * Capacity check ([BP] §12.3, R0 LLD §15.3): each budgeted release's feature list matches the
 * matrix. Budget file shape (R0 LLD §15.3): `{release, budget_points, features}`, or a list of them.
 * `budget_points` is the Product Owner's value; it must be a real positive number, never a placeholder.
 */
export function validateCapacity(features, budgetDoc) {
  const errors = [];
  const entries = Array.isArray(budgetDoc) ? budgetDoc : [budgetDoc];
  const byId = new Map(features.map((f) => [f.id, f]));
  const seen = new Set();
  entries.forEach((e, i) => {
    const at = `capacity: entry ${i}${e && typeof e.release === 'string' ? ` (${e.release})` : ''}`;
    if (!e || typeof e !== 'object') return errors.push(`${at}: must be a mapping`);
    if (!RELEASES.includes(e.release))
      return errors.push(`${at}: \`release\` must be one of ${RELEASES.join(', ')}`);
    if (seen.has(e.release)) return errors.push(`${at}: release budgeted more than once`);
    seen.add(e.release);
    if (
      typeof e.budget_points !== 'number' ||
      !Number.isFinite(e.budget_points) ||
      e.budget_points <= 0
    )
      errors.push(
        `${at}: \`budget_points\` must be the Product Owner's positive number (got ${JSON.stringify(e.budget_points ?? null)})`,
      );
    if (!Array.isArray(e.features))
      return errors.push(`${at}: \`features\` must be a list of feature IDs`);
    const listed = new Set(e.features);
    for (const id of [...listed].sort(byCode)) {
      const f = byId.get(id);
      if (!f) errors.push(`${at}: ${id} is not in the matrix`);
      else if (f.release !== e.release)
        errors.push(`${at}: ${id} is in release ${f.release} in the matrix`);
    }
    const inRelease = features
      .filter((f) => f.release === e.release)
      .map((f) => f.id)
      .sort(byCode);
    for (const id of inRelease)
      if (!listed.has(id))
        errors.push(`${at}: ${id} is in the matrix for ${e.release} but missing from the budget`);
    if (listed.size !== inRelease.length)
      errors.push(
        `${at}: budget lists ${listed.size} features, matrix has ${inRelease.length} for ${e.release}`,
      );
  });
  return { errors };
}

const readYaml = (file) => parse(readFileSync(file, 'utf8'));

/** CLI. Returns the exit code; prints a deterministic report. */
export function main(argv, out = console.log) {
  let matrixFile = DEFAULT_MATRIX;
  let budgetFile = DEFAULT_BUDGET;
  let requireCapacity = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--matrix') matrixFile = argv[++i];
    else if (argv[i] === '--budget') budgetFile = argv[++i];
    else if (argv[i] === '--require-capacity') requireCapacity = true;
    else {
      out(`usage error: unknown argument ${argv[i]}`);
      return 2;
    }
  }
  let doc;
  try {
    doc = readYaml(matrixFile);
  } catch (err) {
    out(`TEST-061 FAIL: cannot read ${matrixFile}: ${err.message}`);
    return 2;
  }
  const { errors, features } = validateMatrix(doc);
  let capacity;
  if (existsSync(budgetFile)) {
    try {
      const result = validateCapacity(features, readYaml(budgetFile));
      errors.push(...result.errors);
      capacity = result.errors.length ? 'FAIL' : 'PASS';
    } catch (err) {
      out(`TEST-061 FAIL: cannot read ${budgetFile}: ${err.message}`);
      return 2;
    }
  } else {
    capacity =
      'PENDING OWNER INPUT (capacity-budget.yml with budget_points is a Product Owner input; not invented)';
    if (requireCapacity)
      errors.push('capacity: capacity-budget.yml is required (--require-capacity) but missing');
  }
  const counts = RELEASES.map((r) => `${r} ${features.filter((f) => f.release === r).length}`).join(
    ', ',
  );
  out(`TEST-061 feature matrix: ${features.length} features (${counts})`);
  out(
    'structural checks: unique-ids, dangling-dependency, no-cycles, rule-1-priority, rule-2-release',
  );
  out(`capacity: ${capacity}`);
  if (errors.length) {
    for (const e of errors) out(`  ${e}`);
    out(`TEST-061 FAIL: ${errors.length} violation(s)`);
    return 1;
  }
  out('TEST-061 structural checks PASS');
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}
