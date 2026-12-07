// @ems/db — SQL-first database package (R0 LLD §4.3, §6.3, §6.4).
// S01-C1: repo-pinned migration runner and the Gate 1 RLS catalog scanner.
export {
  CLUSTER_BOOTSTRAP_FILE,
  DEFAULT_MIGRATIONS_DIR,
  MIGRATOR_ROLE,
  MigrationError,
  loadMigrations,
  migrateDown,
  migrateUp,
} from './migrate.js';
export type { AppliedMigration, MigrateResult, Migration } from './migrate.js';
export {
  CONTROL_ALLOWLIST_FILE,
  CURRENT_TENANT_BODY,
  POLICY_EXPRESSION,
  POLICY_NAME,
  loadControlAllowlist,
  scanGate1,
} from './gate1.js';
export type { Gate1Code, Gate1Options, Gate1Violation } from './gate1.js';
