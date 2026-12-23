// Config module ports (R0 LLD §4.4: application → ports → infrastructure).
import type { TenantContext } from '@ems/kernel';

import type { FeatureFlagDefinition, FeatureFlagOverride } from '../domain/feature-flag.js';
import type {
  EntitlementRow,
  EntitlementSnapshot,
  ModuleBit,
} from '../domain/entitlement-bitmap.js';

/**
 * redis-control `t:{tenantId}:ent` (R0 LLD §10). `null` = no usable value (miss or malformed).
 * Throws when redis-control cannot be reached.
 */
export interface EntitlementCache {
  get(tenantId: string): Promise<EntitlementSnapshot | null>;
  set(tenantId: string, snapshot: EntitlementSnapshot): Promise<void>;
}

/**
 * Source of truth read through `platform_ro` (R0 LLD §10 row `t:{tid}:ent`): `ref.modules` and the
 * tenant's `control.tenant_entitlements` rows. Throws when the database cannot be reached.
 */
export interface EntitlementSource {
  loadModules(): Promise<readonly ModuleBit[]>;
  loadEntitlements(tenantId: string): Promise<readonly EntitlementRow[]>;
}

// ---- S06 remainder: quotas, configuration hierarchy, custom fields ---------------------------------

/** Raw-SQL surface of the caller's TenantTx (same shape the eventing / audit modules accept). */
export interface ConfigTx {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<number>;
  afterCommit(hook: () => void | Promise<void>): void;
}

/** The kernel TenantTx function as the config services open their own transactions. */
export type ConfigTenantTx = <T>(
  ctx: TenantContext,
  fn: (tx: ConfigTx) => Promise<T>,
  opts?: { readOnly?: boolean },
) => Promise<T>;

/** `OutboxFacade.append` (eventing). Validates the payload against the frozen registry. */
export interface ConfigEventOutbox {
  append(
    tx: ConfigTx,
    ctx: { readonly tenantId: string; readonly correlationId: string },
    event: {
      readonly aggregateType: string;
      readonly aggregateId: string;
      readonly eventType: string;
      readonly eventVersion: number;
      readonly payload: unknown;
      readonly causationId?: string;
    },
  ): Promise<string>;
}

export interface ConfigAuditEntry {
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly before?: unknown;
  readonly after?: unknown;
  readonly reason?: string;
  readonly sourceChannel: 'WEB' | 'API' | 'SCIM' | 'WEBHOOK' | 'WORKER' | 'CONSOLE';
}

/** `AuditFacade.record` (audit): stages the audit row inside the caller's TenantTx. */
export interface ConfigAuditRecorder {
  record(tx: ConfigTx, ctx: TenantContext, entry: ConfigAuditEntry): Promise<string>;
}

/** redis-control `quota:{tid}:{code}` = limit as a decimal string (written by API-062's mirror). */
export interface QuotaLimitCache {
  /** `null` = no key. Throws when redis-control cannot be reached. */
  get(tenantId: string, quotaCode: string): Promise<string | null>;
  set(tenantId: string, quotaCode: string, limit: string): Promise<void>;
}

/** `control.tenant_quotas` through `platform_ro` (rebuild source for a missing redis key). */
export interface QuotaLimitSource {
  get(tenantId: string, quotaCode: string): Promise<string | null>;
}

/** `t:{tid}:cfgver` in redis-control (R0 LLD §10). EVT-013 handling bumps it. */
export interface ConfigVersionStore {
  get(tenantId: string): Promise<number>;
  bump(tenantId: string): Promise<number>;
}

/** redis-cache `t:{tid}:cfg:{namespace}:v{n}` (JSON text, TTL 300 s; no PII). */
export interface ConfigRowCache {
  get(tenantId: string, namespace: string, version: number): Promise<string | null>;
  set(
    tenantId: string,
    namespace: string,
    version: number,
    json: string,
    ttlSeconds: number,
  ): Promise<void>;
}

/** CF1 (D-08): RE2-subset regular expressions. Linear-time engine only; never `RegExp`. */
export interface RegexEngine {
  /** `null` when the pattern compiles under RE2, else a short reason. */
  validate(pattern: string): string | null;
  /** Unanchored search, like `RegExp.test`. Throws on an invalid pattern. */
  test(pattern: string, input: string): boolean;
}

/** `control.feature_flags` + `control.feature_flag_overrides` through `platform_ro` (DB-014/015). */
export interface FeatureFlagSource {
  listFlags(): Promise<readonly FeatureFlagDefinition[]>;
  getFlag(key: string): Promise<FeatureFlagDefinition | null>;
  /** All overrides, or those of one flag. */
  listOverrides(key?: string): Promise<readonly FeatureFlagOverride[]>;
}
