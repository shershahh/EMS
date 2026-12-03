// EMS root ESLint flat config (S00-C3).
// Scope: correctness rules only. Formatting belongs to Prettier.
// Not type-aware yet: the R0 lint gates that need type information or EMS
// custom rules (no-tenant-literal, no-money-number, PrismaClient import ban,
// eslint-plugin-boundaries, dependency-cruiser; R0 LLD §4.4, §15.3) are added
// when the code they govern exists.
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
  group: ['@ems/web'],
  message: 'Applications are not importable by packages or other applications.',
};
const noDb = {
  group: ['@ems/db'],
  message:
    'Architecture boundary: only backend code may depend on @ems/db (web and contracts must not).',
};

const restrict = (...patterns) => ({
  'no-restricted-imports': [
    'error',
    { patterns: [deepWorkspaceImport, crossPackageRelative, ...patterns] },
  ],
});

export default defineConfig([
  globalIgnores(['**/dist/', '**/.turbo/', '**/node_modules/', 'Docs/']),

  js.configs.recommended,
  tseslint.configs.recommended,

  {
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },

  // Boundaries
  { files: ['apps/web/**'], rules: restrict(noDb, noApps) },
  { files: ['packages/contracts/**'], rules: restrict(noDb, noApps) },
  { files: ['packages/db/**'], rules: restrict(noApps) },

  // Web: browser + React hooks
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    extends: [reactHooks.configs.flat['recommended-latest']],
  },

  // Tool configuration files and repository tooling (tools/, S00-C7) run in Node
  {
    files: ['**/*.config.{js,mjs,ts}', 'tools/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
]);
