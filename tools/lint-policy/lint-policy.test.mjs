// S00-C8 lint policy: every security governance rule in eslint.config.mjs has a fixture that must
// fail and a fixture that must pass, linted through the repository's real config.
// Sources: R0 LLD §15.3 lint row (`no-eval`, `no-restricted-imports` for PrismaClient), §4.4
// (PrismaClient allowed locations), LLD-R0-SEC-006 ($queryRawUnsafe), LLD-R0-SEC-007 (child_process).
// Fixtures are inline code linted at virtual paths, so the rule scope (which directory) is part of
// each case and `pnpm lint` never sees a deliberately failing file.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { ESLint } from 'eslint';

const root = fileURLToPath(new URL('../../', import.meta.url));
const eslint = new ESLint({ cwd: root });

/** Lints `code` as if it lived at `path`; returns the error messages. */
async function lint(path, code) {
  const [result] = await eslint.lintText(code, { filePath: `${root}${path}` });
  assert.ok(result, `no lint result for ${path}`);
  return result.messages.filter((m) => m.severity === 2);
}

async function fails(path, code, ruleId, alsoAllowed = []) {
  const errors = await lint(path, code);
  assert.ok(
    errors.some((e) => e.ruleId === ruleId),
    `${path}: expected ${ruleId}, got ${JSON.stringify(errors.map((e) => e.ruleId ?? e.message))}`,
  );
  assert.ok(
    errors.every((e) => e.ruleId === ruleId || alsoAllowed.includes(e.ruleId)),
    `${path}: unexpected errors ${JSON.stringify(errors.map((e) => `${e.ruleId}: ${e.message}`))}`,
  );
}

async function passes(path, code) {
  const errors = await lint(path, code);
  assert.deepEqual(
    errors.map((e) => `${e.ruleId}: ${e.message}`),
    [],
    `${path} must lint clean`,
  );
}

describe('no-eval / no-implied-eval (R0 LLD §15.3)', () => {
  it('fails on eval', () =>
    fails(
      'packages/db/src/fixture.ts',
      'export const run = (input: string): unknown => eval(input);\n',
      'no-eval',
    ));
  it('passes on JSON.parse', () =>
    passes(
      'packages/db/src/fixture.ts',
      'export const run = (input: string): unknown => JSON.parse(input);\n',
    ));
  it('fails on a string-evaluated timer', () =>
    fails('apps/web/src/fixture.ts', "setTimeout('location.reload()', 10);\n", 'no-implied-eval'));
  it('passes on a function timer', () =>
    passes('apps/web/src/fixture.ts', 'setTimeout(() => location.reload(), 10);\n'));
});

describe('PrismaClient import restriction (R0 LLD §4.4, §15.3)', () => {
  const importIt =
    "import { PrismaClient } from '@prisma/client';\n\nexport const db = new PrismaClient();\n";
  for (const path of [
    'packages/db/src/fixture.ts',
    'packages/contracts/src/fixture.ts',
    'apps/web/src/fixture.ts',
    'apps/api/src/fixture.ts',
    'apps/worker/src/fixture.ts',
    'packages/kernel/src/fixture.ts',
    'packages/modules/org/application/fixture.ts',
  ]) {
    it(`fails in ${path}`, () => fails(path, importIt, 'no-restricted-imports'));
  }
  for (const path of [
    'packages/kernel/tenant-tx/src/fixture.ts',
    'packages/modules/example/infrastructure/fixture.ts',
  ]) {
    it(`passes in allowed location ${path}`, () => passes(path, importIt));
  }
  it('still allows other @prisma/client imports elsewhere', () =>
    passes(
      'packages/db/src/fixture.ts',
      "import { Prisma } from '@prisma/client';\n\nexport const sql = Prisma.sql;\n",
    ));
  it('keeps the existing workspace boundary rules alongside the ban', () =>
    fails(
      'packages/contracts/src/fixture.ts',
      "import { x } from '@ems/db';\n\nexport const y = x;\n",
      'no-restricted-imports',
    ));
});

describe('S00-C10 workspace boundaries (apps/api, packages/modules/observability)', () => {
  it('api may use observability through its entry point', () =>
    passes(
      'apps/api/src/fixture.ts',
      "import { createLogger } from '@ems/observability';\n\nexport const make = createLogger;\n",
    ));
  it('api may not deep-import a workspace package', () =>
    fails(
      'apps/api/src/fixture.ts',
      "import { redactString } from '@ems/observability/src/redact.js';\n\nexport const r = redactString;\n",
      'no-restricted-imports',
    ));
  it('api may not import another application', () =>
    fails(
      'apps/api/src/fixture.ts',
      "import { x } from '@ems/web';\n\nexport const y = x;\n",
      'no-restricted-imports',
    ));
  it('api keeps the PrismaClient ban', () =>
    fails(
      'apps/api/src/fixture.ts',
      "import { PrismaClient } from '@prisma/client';\n\nexport const c = PrismaClient;\n",
      'no-restricted-imports',
    ));
  it('observability may not depend on the database package', () =>
    fails(
      'packages/modules/observability/src/fixture.ts',
      "import { x } from '@ems/db';\n\nexport const y = x;\n",
      'no-restricted-imports',
    ));
  it('no package may import the api application', () =>
    fails(
      'packages/modules/observability/src/fixture.ts',
      "import { x } from '@ems/api';\n\nexport const y = x;\n",
      'no-restricted-imports',
    ));
});

describe('S06-B2 dependency direction (control-plane -> config only)', () => {
  it('config production code may not import control-plane', () =>
    fails(
      'packages/modules/config/src/fixture.ts',
      "import { x } from '@ems/control-plane';\n\nexport const y = x;\n",
      'no-restricted-imports',
    ));
  it('config tests may not import control-plane', () =>
    fails(
      'packages/modules/config/test/fixture.ts',
      "import { x } from '@ems/control-plane';\n\nexport const y = x;\n",
      'no-restricted-imports',
    ));
  it('control-plane may import config through its entry point', () =>
    passes(
      'packages/modules/control-plane/src/fixture.ts',
      "import { x } from '@ems/config';\n\nexport const y = x;\n",
    ));
});

describe('child_process ban in api/worker/doc-worker (LLD-R0-SEC-007)', () => {
  const cases = [
    [
      'apps/api/src/fixture.ts',
      "import { exec } from 'node:child_process';\n\nexport const run = exec;\n",
      'no-restricted-imports',
    ],
    [
      'apps/worker/src/fixture.ts',
      "import cp from 'child_process';\n\nexport const run = cp.spawn;\n",
      'no-restricted-imports',
    ],
    [
      'apps/doc-worker/src/fixture.ts',
      "export const load = () => import('node:child_process');\n",
      'no-restricted-syntax',
    ],
  ];
  for (const [path, code, ruleId] of cases) {
    it(`fails in ${path} (${ruleId})`, () => fails(path, code, ruleId));
  }
  // TypeScript already forbids require() (@typescript-eslint/no-require-imports); the ban still
  // names child_process explicitly so it holds if that rule is ever relaxed.
  it('fails on require() in api code (no-restricted-syntax)', () =>
    fails(
      'apps/api/src/fixture.ts',
      "declare const require: (id: string) => unknown;\n\nexport const cp = require('child_process');\n",
      'no-restricted-syntax',
      ['@typescript-eslint/no-require-imports'],
    ));
  it('passes for other Node modules in api code', () =>
    passes(
      'apps/api/src/fixture.ts',
      "import { readFile } from 'node:fs/promises';\n\nexport const load = readFile;\n",
    ));
  it('passes outside the server deployables (repository tooling)', () =>
    passes(
      'tools/fixture.mjs',
      "import { execFileSync } from 'node:child_process';\n\nexport const run = execFileSync;\n",
    ));
});

describe('$queryRawUnsafe / $executeRawUnsafe (LLD-R0-SEC-006)', () => {
  const decl =
    'declare const prisma: Record<string, (sql: string) => Promise<unknown>> & {\n' +
    '  $queryRawUnsafe(sql: string): Promise<unknown>;\n' +
    '  $executeRawUnsafe(sql: string): Promise<unknown>;\n' +
    '  $queryRaw(sql: TemplateStringsArray, ...values: unknown[]): Promise<unknown>;\n' +
    '};\n';
  const bad = [
    [
      'interpolated template',
      'export const q = (id: string) => prisma.$queryRawUnsafe(`SELECT * FROM t WHERE id = ${id}`);\n',
    ],
    ['variable', 'export const q = (sql: string) => prisma.$executeRawUnsafe(sql);\n'],
    ['concatenation', "export const q = (id: string) => prisma.$queryRawUnsafe('SELECT ' + id);\n"],
    ['computed member', "export const q = (sql: string) => prisma['$queryRawUnsafe'](sql);\n"],
  ];
  for (const [label, code] of bad) {
    it(`fails on a ${label}`, () =>
      fails(
        'packages/modules/example/infrastructure/fixture.ts',
        decl + code,
        'no-restricted-syntax',
      ));
  }
  it('fails in api code too (scope block keeps the rule)', () =>
    fails('apps/api/src/fixture.ts', decl + bad[1][1], 'no-restricted-syntax'));
  it('passes with a constant literal', () =>
    passes(
      'packages/modules/example/infrastructure/fixture.ts',
      decl +
        "export const a = () => prisma.$queryRawUnsafe('SELECT 1');\n" +
        'export const b = () => prisma.$executeRawUnsafe(`SET LOCAL lock_timeout = 1000`);\n',
    ));
  it('passes with the $queryRaw tagged template', () =>
    passes(
      'packages/modules/example/infrastructure/fixture.ts',
      decl +
        'export const q = (id: string) => prisma.$queryRaw`SELECT * FROM t WHERE id = ${id}`;\n',
    ));
});

describe('ADR-003 Mode A: no statementNameGenerator outside the spike (ERRATA-R0-05)', () => {
  const modeB =
    "declare const PrismaPg: new (o: object) => unknown;\n\nexport const a = new PrismaPg({ statementNameGenerator: () => 's1' });\n";
  for (const path of [
    'packages/kernel/tenant-tx/src/fixture.ts',
    'packages/modules/example/infrastructure/fixture.ts',
    'apps/api/src/fixture.ts',
  ]) {
    it(`fails in ${path}`, () => fails(path, modeB, 'no-restricted-syntax'));
  }
  it('passes for the Mode A adapter shape', () =>
    passes(
      'packages/kernel/tenant-tx/src/fixture.ts',
      "declare const PrismaPg: new (o: object) => unknown;\n\nexport const a = new PrismaPg({ connectionString: 'x' });\n",
    ));
  it('passes in the ADR-003 spike, which measures both modes', () =>
    passes('packages/adr-003-spike/src/fixture.ts', modeB));
});

describe('S01-C3: PrismaClient from the generated client path (ADR-003 spike F-4, SECF-R0-03)', () => {
  const generated =
    "import { PrismaClient } from '../generated/prisma/client.js';\n\nexport const p = new PrismaClient({} as never);\n";
  for (const path of [
    'packages/db/src/fixture.ts',
    'apps/api/src/fixture.ts',
    'packages/kernel/uuidv7/fixture.ts',
  ])
    it(`fails in ${path}`, () => fails(path, generated, 'no-restricted-imports'));
  for (const path of [
    'packages/kernel/tenant-tx/fixture.ts',
    'packages/kernel/tenant-tx/test/fixture.ts',
    'packages/modules/example/infrastructure/fixture.ts',
  ])
    it(`passes in allowed location ${path}`, () => passes(path, generated));
  it('still allows type-only Prisma helpers from the generated path elsewhere', () =>
    passes(
      'packages/db/src/fixture.ts',
      "import type { Prisma } from '../generated/prisma/client.js';\n\nexport type X = Prisma.TransactionIsolationLevel;\n",
    ));
});

describe('S01-C3: no-io-in-tenant-tx (R0 LLD §5.4.1, §8.1; syntactic form)', () => {
  const decl =
    'declare const tenantTx: (c: unknown, f: (tx: unknown) => Promise<unknown>) => Promise<unknown>;\ndeclare const ctx: unknown;\n';
  const cases = [
    ['fetch', 'export const a = tenantTx(ctx, async () => fetch("https://example.invalid"));\n'],
    [
      'guardedFetch',
      'declare const guardedFetch: (u: string) => Promise<unknown>;\nexport const a = tenantTx(ctx, async () => { await guardedFetch("https://x.invalid"); });\n',
    ],
    [
      'https.request',
      'declare const https: { request: (u: string) => void };\nexport const a = tenantTx(ctx, async () => { https.request("https://x.invalid"); });\n',
    ],
    [
      'member tenantTx + fetch',
      'declare const svc: { tenantTx: typeof tenantTx };\nexport const t = tenantTx;\nexport const a = svc.tenantTx(ctx, async function () { return fetch("https://x.invalid"); });\n',
    ],
    ['dynamic import', 'export const a = tenantTx(ctx, async () => import("node:fs"));\n'],
  ];
  for (const [label, code] of cases) {
    it(`fails on ${label} inside the callback`, () =>
      fails('packages/modules/org/application/fixture.ts', decl + code, 'no-restricted-syntax'));
  }
  it('fails in api code too (scope block keeps the rule)', () =>
    fails('apps/api/src/fixture.ts', decl + cases[0][1], 'no-restricted-syntax'));
  it('passes when the I/O happens outside the transaction', () =>
    passes(
      'packages/modules/org/application/fixture.ts',
      decl +
        'export async function run(): Promise<unknown> {\n  const res = await fetch("https://example.invalid");\n  return tenantTx(ctx, async () => res.status);\n}\n',
    ));
});

describe('S01-C3 kernel boundaries', () => {
  it('kernel production code may not depend on the database package', () =>
    fails(
      'packages/kernel/tenant-tx/fixture.ts',
      "export * from '@ems/db';\n",
      'no-restricted-imports',
    ));
  it('kernel tenant-tx tests may use @ems/db fixtures', () =>
    passes('packages/kernel/tenant-tx/test/fixture.ts', "export { migrateUp } from '@ems/db';\n"));
  it('kernel may not import an application', () =>
    fails(
      'packages/kernel/problem/fixture.ts',
      "export * from '@ems/api';\n",
      'no-restricted-imports',
    ));
});

describe('S03-C2b: BullMQ import confined to the eventing infrastructure (R0 LLD §9.2 / §15.3 `queue.add` ban)', () => {
  const imp = "import { Queue } from 'bullmq';\nexport const q = (n: string) => new Queue(n);\n";
  for (const path of [
    'packages/modules/org/application/fixture.ts',
    'packages/modules/notification/application/fixture.ts',
    'packages/kernel/envelope/fixture.ts',
    'apps/api/src/fixture.ts',
    'packages/modules/eventing/application/fixture.ts',
  ])
    it(`fails in ${path}`, () => fails(path, imp, 'no-restricted-syntax'));
  it('fails on dynamic import and require()', () => {
    return Promise.all([
      fails(
        'packages/modules/org/application/fixture.ts',
        "export const m = () => import('bullmq');\n",
        'no-restricted-syntax',
      ),
      fails(
        'apps/api/src/fixture.ts',
        "declare const require: (m: string) => unknown;\nexport const m = require('bullmq');\n",
        'no-restricted-syntax',
      ),
    ]);
  });
  it('passes in the eventing infrastructure and its tests', async () => {
    await passes('packages/modules/eventing/infrastructure/fixture.ts', imp);
    await passes('packages/modules/eventing/test/fixture.ts', imp);
  });
});
