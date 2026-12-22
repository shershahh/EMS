// EMS root ESLint flat config (S00-C3; security governance rules added in S00-C8).
// Scope: correctness and governance rules only. Formatting belongs to Prettier.
// Not type-aware yet. Deferred until the code they govern exists (R0 LLD §4.4, §15.3):
// no-tenant-literal, no-money-number, `queue.add` ban outside EnqueueService,
// eslint-plugin-boundaries, dependency-cruiser. (no-io-in-tenant-tx: syntactic form added in S01-C3.)
// Every governance rule below has a failing and a passing fixture in
// tools/lint-policy/lint-policy.test.mjs.
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Workspace dependency direction (C1/C2): web -> contracts; db independent.
// Deep imports into another workspace package bypass its `exports` and are banned.
const deepWorkspaceImport = {
  group: ['@ems/*/*'],
  message: 'Import workspace packages through their package entry point only.',
};
const crossPackageRelative = {
  regex: '^(\\.\\./)+(apps|packages)/',
  message: 'Do not reach into another workspace by relative path; use its package name.',
};
const noApps = {
  group: ['@ems/web', '@ems/api'],
  message: 'Applications are not importable by packages or other applications.',
};
const noDb = {
  group: ['@ems/db'],
  message:
    'Architecture boundary: only backend code may depend on @ems/db (web and contracts must not).',
};

// S06-B2 implementation decision: dependency direction is control-plane -> config, never the reverse
// (config owns entitlement domain logic; control-plane owns the write APIs, outbox and Redis mirrors).
const noControlPlane = {
  group: ['@ems/control-plane'],
  message:
    'Architecture boundary: @ems/config must not depend on @ems/control-plane (control-plane -> config only).',
};

// R0 LLD §4.4 [BP-CONSTRAINT] §1.1 p15: `PrismaClient` may be imported only in
// packages/kernel/tenant-tx and packages/modules/*/infrastructure (through the TenantTx provider).
const prismaClientAllowed = [
  'packages/kernel/tenant-tx/**',
  'packages/modules/*/infrastructure/**',
];
const prismaMessage =
  'PrismaClient may be imported only in packages/kernel/tenant-tx and packages/modules/*/infrastructure (R0 LLD §4.4). Use the TenantTx provider.';
const prismaClient = {
  name: '@prisma/client',
  importNames: ['PrismaClient'],
  message: prismaMessage,
};
// S01-C3 (ADR-003 spike finding F-4, SECF-R0-03): Prisma 7's `prisma-client` generator emits the client
// into the repository, imported by relative path, which the module-name rule above cannot see.
const prismaGenerated = {
  regex: '(^|/)generated/prisma/(client|index)([.][cm]?[jt]s)?$',
  importNames: ['PrismaClient'],
  message: prismaMessage,
};

// LLD-R0-SEC-007: no `child_process` in api/worker; the threat row's component is doc-worker.
const childProcessMessage =
  'No child_process in api/worker/doc-worker code (LLD-R0-SEC-007). Talk to external tools over their protocol, never a shell.';
const childProcess = ['child_process', 'node:child_process'].map((name) => ({
  name,
  message: childProcessMessage,
}));
const serverApps = ['apps/api/**', 'apps/worker/**', 'apps/doc-worker/**'];

// One `no-restricted-imports` entry per file scope: in flat config a later matching block
// replaces the rule's options, so every block carries the PrismaClient ban explicitly.
const restrict = (...patterns) => ({
  'no-restricted-imports': [
    'error',
    {
      paths: [prismaClient],
      patterns: [prismaGenerated, deepWorkspaceImport, crossPackageRelative, ...patterns],
    },
  ],
});
// The same boundaries without the PrismaClient ban, for its allowed locations.
const restrictAllowingPrisma = (...patterns) => ({
  'no-restricted-imports': [
    'error',
    { patterns: [deepWorkspaceImport, crossPackageRelative, ...patterns] },
  ],
});

// LLD-R0-SEC-006: `$queryRawUnsafe` is banned by lint except with a constant literal.
// `$executeRawUnsafe` (same raw-SQL risk) is held to the same rule [DERIVED, owner-approved C8 scope].
const rawUnsafeName = '/^\\$(queryRawUnsafe|executeRawUnsafe)$/';
const constantSql =
  ":not([arguments.0.type='Literal']):not([arguments.0.type='TemplateLiteral'][arguments.0.expressions.length=0])";
const rawUnsafe = [
  {
    selector: `CallExpression[callee.type='MemberExpression'][callee.property.name=${rawUnsafeName}]${constantSql}`,
    message:
      '$queryRawUnsafe/$executeRawUnsafe only with a constant SQL literal (LLD-R0-SEC-006). Use the $queryRaw tagged template for values.',
  },
  {
    selector: `CallExpression[callee.type='MemberExpression'][callee.computed=true][callee.property.value=${rawUnsafeName}]${constantSql}`,
    message:
      '$queryRawUnsafe/$executeRawUnsafe only with a constant SQL literal (LLD-R0-SEC-006). Use the $queryRaw tagged template for values.',
  },
];
// LLD-R0-ADR-003 Mode A (selected 2026-12-06, ERRATA-R0-05): adapter-pg must not get a
// `statementNameGenerator` (that is Mode B's named prepared statements). Only the spike may.
const modeBStatementNames = [
  {
    selector: "Property[key.name='statementNameGenerator']",
    message:
      'ADR-003 Mode A: no statementNameGenerator (named prepared statements are Mode B). Changing mode needs an ADR-003 update.',
  },
];
// R0 LLD §5.4.1 / §8.1 `no-io-in-tenant-tx` (syntactic form, S01-C3): no network I/O inside the
// callback passed to tenantTx(). The runtime guard (SYSTEM_IO_IN_TRANSACTION) covers what syntax
// cannot see (adapters called through other functions).
const tenantTxCall =
  "CallExpression:matches([callee.name='tenantTx'], [callee.property.name='tenantTx'])";
const ioInTenantTx = [
  {
    selector: `${tenantTxCall} :function CallExpression:matches([callee.name=/^(fetch|guardedFetch)$/], [callee.object.name=/^(https?|axios|got|undici)$/])`,
    message:
      'No external I/O inside a TenantTx callback (R0 LLD §5.4.1 no-io-in-tenant-tx, LLD-R0-ADR-001). Read in a short TenantTx, do I/O outside, persist in another.',
  },
  {
    selector: `${tenantTxCall} :function ImportExpression`,
    message:
      'No dynamic import inside a TenantTx callback (R0 LLD §5.4.1 no-io-in-tenant-tx): load clients outside the transaction.',
  },
];
// R0 LLD §9.2 / §15.3 lint row: "`queue.add` ban outside EnqueueService". BullMQ is the only way to add a
// job, so importing it is confined to the eventing infrastructure (the publisher and worker factory, the
// one place that mints and enqueues signed envelopes); everything else enqueues through that module.
const bullmqBan = [
  {
    selector:
      "ImportDeclaration[source.value='bullmq'], ImportExpression[source.value='bullmq'], CallExpression[callee.name='require'][arguments.0.value='bullmq']",
    message:
      'BullMQ may be imported only in packages/modules/eventing/infrastructure (R0 LLD §9.2: jobs are enqueued only by EnqueueService / the relay with a signed envelope). Use the eventing public API.',
  },
];
// `no-restricted-imports` does not see require() or import(); these cover the same modules.
const childProcessCalls = [
  {
    selector:
      "CallExpression[callee.name='require'][arguments.0.value=/^(node:)?child_process$/], ImportExpression[source.value=/^(node:)?child_process$/]",
    message: childProcessMessage,
  },
];

export default defineConfig([
  globalIgnores(['**/dist/', '**/.turbo/', '**/node_modules/', '**/generated/', 'Docs/']),

  js.configs.recommended,
  tseslint.configs.recommended,

  {
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      // R0 LLD §15.3 lint row: `no-eval`; `no-implied-eval` covers string timers and Function-like eval.
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-restricted-syntax': [
        'error',
        ...rawUnsafe,
        ...modeBStatementNames,
        ...ioInTenantTx,
        ...bullmqBan,
      ],
    },
  },

  // PrismaClient import ban everywhere except its two allowed locations.
  {
    ignores: prismaClientAllowed,
    rules: {
      'no-restricted-imports': ['error', { paths: [prismaClient], patterns: [prismaGenerated] }],
    },
  },

  // Server deployables (R0 LLD §4.3): no child_process (LLD-R0-SEC-007).
  {
    files: serverApps,
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [prismaClient, ...childProcess], patterns: [prismaGenerated] },
      ],
      'no-restricted-syntax': [
        'error',
        ...rawUnsafe,
        ...childProcessCalls,
        ...modeBStatementNames,
        ...ioInTenantTx,
        ...bullmqBan,
      ],
    },
  },

  // Boundaries
  { files: ['apps/web/**'], rules: restrict(noDb, noApps) },
  { files: ['packages/ui/**'], rules: restrict(noDb, noApps) },
  { files: ['packages/contracts/**'], rules: restrict(noDb, noApps) },
  { files: ['packages/db/**'], rules: restrict(noApps) },
  // S00-C10: observability is a leaf module (no database, no applications).
  { files: ['packages/modules/observability/**'], rules: restrict(noDb, noApps) },
  // S02-C2a: control-plane module — no applications, no @ems/db in production code (it reads
  // `control` through a platform_ro pg pool); its tests may use the @ems/db migration fixtures.
  {
    files: ['packages/modules/control-plane/**'],
    ignores: ['packages/modules/control-plane/test/**'],
    rules: restrict(noDb, noApps),
  },
  { files: ['packages/modules/control-plane/test/**'], rules: restrict(noApps) },
  // S05-C1: crypto module — same shape as control-plane (reads control.tenant_keys through a
  // platform_ro pg pool); its tests may use the @ems/db migration fixtures.
  {
    files: ['packages/modules/crypto/**'],
    ignores: ['packages/modules/crypto/test/**'],
    rules: restrict(noDb, noApps),
  },
  { files: ['packages/modules/crypto/test/**'], rules: restrict(noApps) },
  // S07-C2a: identity module — token verification + the platform_ro operator directory; no @ems/db in
  // production code and no applications; its tests may use the @ems/db migration fixtures.
  {
    files: ['packages/modules/identity/**'],
    ignores: ['packages/modules/identity/test/**'],
    rules: restrict(noDb, noApps),
  },
  { files: ['packages/modules/identity/test/**'], rules: restrict(noApps) },
  // S10-C2: storage module — same shape as crypto (reads control.tenant_storage_configs /
  // storage_providers through a platform_ro pg pool); its tests may use the @ems/db migration fixtures.
  {
    files: ['packages/modules/storage/**'],
    ignores: ['packages/modules/storage/test/**'],
    rules: restrict(noDb, noApps),
  },
  { files: ['packages/modules/storage/test/**'], rules: restrict(noApps) },
  // S06-B1: config module — same shape as storage/crypto (reads ref.modules and
  // control.tenant_entitlements through a platform_ro pg pool); its tests may use @ems/db fixtures.
  {
    files: ['packages/modules/config/**'],
    ignores: ['packages/modules/config/test/**'],
    rules: restrict(noDb, noApps, noControlPlane),
  },
  { files: ['packages/modules/config/test/**'], rules: restrict(noApps, noControlPlane) },
  // S07-S09: authz and org modules — no @ems/db in production code, no applications; tests may use @ems/db fixtures.
  {
    files: ['packages/modules/authz/**', 'packages/modules/org/**'],
    ignores: ['packages/modules/authz/test/**', 'packages/modules/org/test/**'],
    rules: restrict(noDb, noApps),
  },
  {
    files: ['packages/modules/authz/test/**', 'packages/modules/org/test/**'],
    rules: restrict(noApps),
  },
  // S11-C2a: notification module — writes app.notifications only through the caller's TenantTx;
  // no database package in production code; its tests may use the @ems/db migration fixtures.
  {
    files: ['packages/modules/notification/**'],
    ignores: ['packages/modules/notification/test/**'],
    rules: restrict(noDb, noApps),
  },
  { files: ['packages/modules/notification/test/**'], rules: restrict(noApps) },
  // S03-C2b: eventing module — the one place BullMQ is imported; PostgreSQL only through the caller's /
  // its own TenantTx; its tests may use @ems/db fixtures.
  {
    files: ['packages/modules/eventing/**'],
    ignores: ['packages/modules/eventing/test/**'],
    rules: restrict(noDb, noApps),
  },
  { files: ['packages/modules/eventing/test/**'], rules: restrict(noApps) },
  {
    files: ['packages/modules/eventing/infrastructure/**', 'packages/modules/eventing/test/**'],
    rules: {
      'no-restricted-syntax': ['error', ...rawUnsafe, ...modeBStatementNames, ...ioInTenantTx],
    },
  },
  // S04-C2/C3: audit module — PostgreSQL only through the caller's / its own TenantTx or the platform tx port.
  {
    files: ['packages/modules/audit/**'],
    ignores: ['packages/modules/audit/test/**'],
    rules: restrict(noDb, noApps),
  },
  { files: ['packages/modules/audit/test/**'], rules: restrict(noApps) },
  // S12-C2a: workflow module — pure graph validator; no database package, no applications.
  { files: ['packages/modules/workflow/**'], rules: restrict(noDb, noApps) },
  // S01-C3: the kernel is a leaf (no applications, no database package in production code).
  // tenant-tx is a PrismaClient-allowed location (R0 LLD §4.4); its tests may use @ems/db fixtures.
  {
    files: ['packages/kernel/**'],
    ignores: ['packages/kernel/tenant-tx/**', 'packages/kernel/**/test/**'],
    rules: restrict(noDb, noApps),
  },
  {
    files: ['packages/kernel/tenant-tx/**'],
    ignores: ['packages/kernel/tenant-tx/test/**'],
    rules: restrictAllowingPrisma(noDb, noApps),
  },
  // Tenancy module: owns the production PrismaClient composition (R0 LLD §4.4; infrastructure only).
  {
    files: ['packages/modules/tenancy/infrastructure/**'],
    rules: restrictAllowingPrisma(noDb, noApps),
  },
  {
    files: ['packages/modules/tenancy/**'],
    ignores: ['packages/modules/tenancy/infrastructure/**', 'packages/modules/tenancy/test/**'],
    rules: restrict(noDb, noApps),
  },
  { files: ['packages/modules/tenancy/test/**'], rules: restrict(noApps) },
  { files: ['packages/kernel/test/**'], rules: restrict(noApps) },
  { files: ['packages/kernel/tenant-tx/test/**'], rules: restrictAllowingPrisma(noApps) },
  // S00-C10: the api deployable. This block replaces the server-apps `no-restricted-imports`
  // options for apps/api, so it restates the child_process ban (LLD-R0-SEC-007).
  {
    files: ['apps/api/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [prismaClient, ...childProcess],
          patterns: [prismaGenerated, deepWorkspaceImport, crossPackageRelative, noApps],
        },
      ],
    },
  },

  // The ADR-003 spike measures both modes, so it alone may configure Mode B. It is a test-only
  // harness that builds its own generated client (nothing imports it), so the generated-client
  // form of the PrismaClient ban does not apply to it; the @prisma/client form still does.
  {
    files: ['packages/adr-003-spike/**'],
    rules: {
      'no-restricted-syntax': ['error', ...rawUnsafe],
      'no-restricted-imports': ['error', { paths: [prismaClient] }],
    },
  },

  // Web: browser + React hooks
  {
    files: ['apps/web/src/**/*.{ts,tsx}', 'packages/ui/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    extends: [reactHooks.configs.flat['recommended-latest']],
  },

  // Tool configuration files and repository tooling (tools/, S00-C7) run in Node
  {
    files: ['**/*.config.{js,mjs,ts}', 'tools/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
]);
