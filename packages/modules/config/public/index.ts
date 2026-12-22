// @ems/config public surface (R0 LLD §5.4.8, §18 facade list). Only the facade, its types and the
// factory cross the module boundary.
import type { Redis } from 'ioredis';
import type pg from 'pg';

import { ConfigService } from '../application/config-service.js';
import { CustomFieldService } from '../application/custom-field-service.js';
import { EntitlementService, type EntitlementFacade } from '../application/entitlement-service.js';
import { FeatureFlagService, type FeatureFlagFacade } from '../application/feature-flag-service.js';
import { QuotaService } from '../application/quota-service.js';
import type { ConfigRegistry } from '../domain/config-registry.js';
import { Re2RegexEngine } from '../infrastructure/re2-regex-engine.js';
import {
  PlatformRoQuotaLimitSource,
  RedisControlQuotaCache,
} from '../infrastructure/redis-control-quota-cache.js';
import {
  RedisConfigRowCache,
  RedisControlConfigVersion,
} from '../infrastructure/redis-config-cache.js';
import type {
  ConfigAuditRecorder,
  ConfigEventOutbox,
  ConfigTenantTx,
  RegexEngine,
} from '../ports/index.js';
import { PlatformRoFeatureFlagSource } from '../infrastructure/platform-ro-feature-flag-source.js';
import { PlatformRoEntitlementSource } from '../infrastructure/platform-ro-entitlement-source.js';
import { RedisControlEntitlementCache } from '../infrastructure/redis-control-entitlement-cache.js';

export type { EntitlementFacade } from '../application/entitlement-service.js';
export type { EntitlementCache, EntitlementSource } from '../ports/index.js';
export type {
  EntitlementRow,
  EntitlementSnapshot,
  ModuleBit,
} from '../domain/entitlement-bitmap.js';

/** Entitlement service plus the operations the EVT-003 consumer / expiry scheduler will need. */
export interface EntitlementAdmin extends EntitlementFacade {
  rebuild(tenantId: string): Promise<{ bitmap: bigint; version: bigint }>;
  nextExpiry(tenantId: string): Promise<Date | null>;
  listModules(tenantId: string): Promise<{ code: string; enabled: boolean }[]>;
}

export interface CreateEntitlementFacadeOptions {
  /** redis-control client (fail-fast options, as for TenantGuard). */
  readonly redisControl: Redis;
  /** pool connected as `platform_ro`. */
  readonly platformRoPool: pg.Pool;
  /** Allowed when Redis and the DB both fail. [OWNER-DECISION E2] default: empty (deny all). */
  readonly coreModules?: ReadonlySet<string>;
  readonly now?: () => Date;
}

// S06-B3: feature flags (read-only evaluation; writes are in @ems/control-plane).
export {
  FLAG_KEY,
  FLAG_SCOPES,
  FLAG_VALUE_TYPES,
  PLAN_TIERS,
  resolveFlag,
  validateScopeRef,
  valueMatchesType,
  type FeatureFlagDefinition,
  type FeatureFlagOverride,
  type FlagEvaluationContext,
  type FlagScope,
  type FlagValue,
  type FlagValueType,
  type PlanTier,
  type ResolvedFlag,
} from '../domain/feature-flag.js';
export type { FeatureFlagFacade, FeatureFlagView } from '../application/feature-flag-service.js';
export type { FeatureFlagSource } from '../ports/index.js';
export {
  FLAG_SELECT,
  OVERRIDE_SELECT,
  toFlagDefinition,
  toFlagOverride,
} from '../infrastructure/platform-ro-feature-flag-source.js';

// ---- S06 remainder (P7): quotas, ConfigFacade, custom fields, guard, flag registry sync ---------------
export {
  QuotaService,
  type QuotaFacade,
  type QuotaServiceDeps,
  type QuotaStatus,
} from '../application/quota-service.js';
export {
  ConfigService,
  LOCAL_CONFIG_TTL_MS,
  REDIS_CONFIG_TTL_SECONDS,
  type ConfigFacade,
  type ConfigServiceDeps,
  type ConfigValueDto,
  type SetConfigValueInput,
} from '../application/config-service.js';
export {
  CustomFieldService,
  type CustomFieldFacade,
  type CustomFieldListQuery,
  type CustomFieldPage,
  type CustomFieldServiceDeps,
} from '../application/custom-field-service.js';
export {
  EntitlementGuard,
  RequireFeature,
  findUndecoratedRoutes,
  getRequiredFeature,
  type ControllerClass,
  type CoverageScanOptions,
  type EntitlementGuardOptions,
  type FeatureGuardContext,
} from '../application/entitlement-guard.js';
export { EntitlementsView, type EntitlementsOverview } from '../application/entitlements-view.js';
export {
  CONFIG_CACHE_INVALIDATE_CONSUMER,
  ENTITLEMENTS_REBUILD_CONSUMER,
  createConfigValueChangedConsumer,
  createEntitlementsChangedConsumer,
  type ConfigConsumedEvent,
  type ConfigConsumerJob,
  type ConfigInbox,
} from '../application/event-consumers.js';
export type {
  ConfigAuditEntry,
  ConfigAuditRecorder,
  ConfigEventOutbox,
  ConfigRowCache,
  ConfigTenantTx,
  ConfigTx,
  ConfigVersionStore,
  QuotaLimitCache,
  QuotaLimitSource,
  RegexEngine,
} from '../ports/index.js';
export * from '../domain/config-registry.js';
export {
  CUSTOM_FIELD_ENTITIES,
  CUSTOM_FIELD_STATUSES,
  CUSTOM_FIELD_TYPES,
  MAX_ACTIVE_PER_ENTITY,
  validateValues as validateCustomFieldValues,
  type CustomFieldDefinitionCreate,
  type CustomFieldDefinitionDto,
  type CustomFieldDefinitionPatch,
  type CustomFieldEntity,
  type CustomFieldStatus,
  type CustomFieldType,
  type CustomFieldValidation,
  type ValidationResult,
  type ValueIssue,
} from '../domain/custom-field.js';
export { formatDecimal4, parseDecimal4 } from '../domain/decimal.js';
export {
  DEFAULT_ALERT_PCTS,
  crossedThresholds,
  rearmedWatermark,
  usagePct,
} from '../domain/quota.js';
export {
  FLAG_REGISTRY,
  validateFlagRegistry,
  type FlagRegistration,
} from '../domain/flag-registry.js';
export { syncFlagRegistry, type FlagSyncResult } from '../infrastructure/pg-flag-registry-sync.js';
export { Re2RegexEngine } from '../infrastructure/re2-regex-engine.js';
export {
  PlatformRoQuotaLimitSource,
  RedisControlQuotaCache,
  quotaLimitKey,
} from '../infrastructure/redis-control-quota-cache.js';
export {
  RedisConfigRowCache,
  RedisControlConfigVersion,
  configRowsKey,
  configVersionKey,
} from '../infrastructure/redis-config-cache.js';

export interface CreateQuotaServiceOptions {
  readonly tenantTx: ConfigTenantTx;
  readonly outbox: ConfigEventOutbox;
  readonly redisControl: Redis;
  readonly platformRoPool: pg.Pool;
}

export function createQuotaService(options: CreateQuotaServiceOptions): QuotaService {
  return new QuotaService({
    tenantTx: options.tenantTx,
    outbox: options.outbox,
    limits: new RedisControlQuotaCache(options.redisControl),
    source: new PlatformRoQuotaLimitSource(options.platformRoPool),
  });
}

export interface CreateConfigServiceOptions {
  readonly registry: ConfigRegistry;
  readonly tenantTx: ConfigTenantTx;
  readonly entitlements: EntitlementFacade;
  readonly outbox: ConfigEventOutbox;
  readonly audit: ConfigAuditRecorder;
  readonly redisControl: Redis;
  readonly redisCache: Redis;
  readonly newId: () => string;
  readonly onCacheError?: (error: unknown) => void;
}

export function createConfigService(options: CreateConfigServiceOptions): ConfigService {
  return new ConfigService({
    registry: options.registry,
    tenantTx: options.tenantTx,
    entitlements: options.entitlements,
    outbox: options.outbox,
    audit: options.audit,
    versions: new RedisControlConfigVersion(options.redisControl),
    rowCache: new RedisConfigRowCache(options.redisCache),
    newId: options.newId,
    ...(options.onCacheError ? { onCacheError: options.onCacheError } : {}),
  });
}

export interface CreateCustomFieldServiceOptions {
  readonly tenantTx: ConfigTenantTx;
  readonly outbox: ConfigEventOutbox;
  readonly audit: ConfigAuditRecorder;
  readonly newId: () => string;
  /** Defaults to the re2-wasm engine (D-08). */
  readonly regex?: RegexEngine;
}

export function createCustomFieldService(
  options: CreateCustomFieldServiceOptions,
): CustomFieldService {
  return new CustomFieldService({
    tenantTx: options.tenantTx,
    outbox: options.outbox,
    audit: options.audit,
    newId: options.newId,
    regex: options.regex ?? new Re2RegexEngine(),
  });
}

export function createFeatureFlagFacade(platformRoPool: pg.Pool): FeatureFlagFacade {
  return new FeatureFlagService(new PlatformRoFeatureFlagSource(platformRoPool));
}

export function createEntitlementFacade(options: CreateEntitlementFacadeOptions): EntitlementAdmin {
  return new EntitlementService({
    cache: new RedisControlEntitlementCache(options.redisControl),
    source: new PlatformRoEntitlementSource(options.platformRoPool),
    ...(options.coreModules ? { coreModules: options.coreModules } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
}
