// @ems/control-plane public surface (R0 LLD §4.4: other modules import only through `public`).
// S02-C2a: TenantGuard + kill-switch publisher/subscriber. Tenant transitions, approvals,
// provisioning and the platform audit chainer are NOT implemented (owner decisions open:
// platform_audit_head genesis row, audit canonical encoding A1, S03-C2a O1/O7, D-3; see BLOCKERS).
export * from '../domain/capability-policy.js';
export type * from '../ports/index.js';
export {
  TenantStatusResolver,
  bindKillSwitch,
  LOCAL_STATUS_TTL_MS,
  STALE_READ_MAX_MS,
  DEFAULT_LOCAL_MAX_ENTRIES,
  type ResolvedStatus,
  type StatusOrigin,
  type TenantStatusResolverOptions,
} from '../application/tenant-status-resolver.js';
export {
  TenantGuard,
  type TenantGuardOptions,
  type TenantGuardPass,
  type TenantGuardRequest,
} from '../application/tenant-guard.js';
export {
  RedisControlStatusStore,
  RedisControlStatusSubscriber,
  STATUS_CHANNEL,
  statusKey,
  parseStatusMessage,
} from '../infrastructure/redis-control-status.js';
export { PlatformRoStatusSource } from '../infrastructure/platform-ro-status-source.js';
// S02-C2b: tenant lifecycle (TL-01..TL-12), two-person approvals, platform audit via @ems/audit.
export * from '../domain/lifecycle.js';
export * from '../application/lifecycle-service.js';
export { pgControlTx, type PgControlTxOptions } from '../infrastructure/pg-control-tx.js';
export * from '../application/tenant-audit-hook.js';
export * from '../application/provisioning-service.js';
export * from '../infrastructure/pg-tenant-seeder.js';
export * from '../application/platform-queries.js';
// S06-B2: API-061/062 entitlement + quota writes, EVT-003, redis-control mirrors.
export * from '../application/entitlement-admin-service.js';
// S06-B3: API-063 feature-flag writes (reads/evaluation: @ems/config).
export * from '../application/feature-flag-admin-service.js';
// JOB-017 kill-switch synthetic probe.
export * from '../application/killswitch-probe.js';
export {
  RedisEntitlementMirror,
  RedisQuotaMirror,
  quotaKey,
} from '../infrastructure/redis-control-config-mirror.js';
