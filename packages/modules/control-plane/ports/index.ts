// Control-plane ports (R0 LLD §4.4: application → ports → infrastructure).
import type { TenantContext } from '@ems/kernel';

import type {
  CapabilityMatrix,
  TenantStatus,
  TenantStatusSnapshot,
} from '../domain/capability-policy.js';

/**
 * redis-control `t:{tenantId}:status` (R0 LLD §10). `null` = no usable value (miss or malformed).
 * Throws when redis-control cannot be reached.
 */
export interface TenantStatusCache {
  get(tenantId: string): Promise<TenantStatusSnapshot | null>;
}

/**
 * Source of truth `control.tenants` read through `platform_ro` (R0 LLD §5.1, §5.4.7). `null` = no
 * tenant with that id. Throws when the database cannot be reached.
 */
export interface TenantStatusSource {
  get(tenantId: string): Promise<TenantStatusSnapshot | null>;
  /** `control.capability_matrix`, one `matrix_version` (seeded by migration; read-only at runtime). */
  loadCapabilityMatrix(): Promise<CapabilityMatrix>;
}

/** Kill-switch publish after a status commit: SET `t:{id}:status` + PUBLISH `ctl:tenant-status`. */
export interface TenantStatusPublisher {
  publish(tenantId: string, snapshot: TenantStatusSnapshot): Promise<void>;
}

/** Kill-switch subscription on `ctl:tenant-status`; the handler gets the changed tenant id. */
export interface TenantStatusSubscriber {
  subscribe(
    onChange: (tenantId: string, status: TenantStatus) => void,
  ): Promise<() => Promise<void>>;
}

/**
 * `AuthorizationFacade.hasSystemRole(ctx, 'TENANT_ADMIN')` (R0 LLD §18.1 F-07), used only for the
 * `ADMINS_ONLY` mode. The authz module (S08) provides it; until then it has no production binding.
 */
export interface SystemRoleCheck {
  hasSystemRole(ctx: TenantContext, role: 'TENANT_ADMIN'): Promise<boolean>;
}

/**
 * One `control_rw` transaction (R0 LLD §8 "control tx" row): a pg-style client plus post-commit hooks.
 * Hooks run only after COMMIT; a failing hook never fails the transition (the control relay JOB-003
 * republishes the kill-switch message from the outbox row, at-least-once).
 */
export interface ControlTx {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): PromiseLike<{ rows: R[] }>;
  afterCommit(hook: () => void | Promise<void>): void;
}

/** Opens a `control_rw` transaction around `fn` (commit on resolve, rollback on throw). */
export type ControlTxRunner = <T>(fn: (tx: ControlTx) => Promise<T>) => Promise<T>;

/** Post-commit refresh of the redis-control entitlement mirror `t:{tid}:ent` (bitmap + version). */
export interface EntitlementMirror {
  refresh(tenantId: string): Promise<void>;
}

/** Post-commit publish of a quota limit to redis-control `quota:{tid}:{code}` (decimal string). */
export interface QuotaMirror {
  publish(tenantId: string, quotaCode: string, limit: string): Promise<void>;
}

/**
 * `PayrollRunStateFacade` (R0 LLD §5.2.1 TL-05): true while a payroll run is QUEUED..SETTLED. R0 has no
 * payroll, so the default binding answers `false` until R2a.
 */
export interface PayrollRunState {
  hasActiveRun(tenantId: string): Promise<boolean>;
}

// ---- S02 provisioning saga ports (R0 LLD §5.2.2, PV-01..06) ----------------------------------------

/** PV-01 external I/O (KMS CreateKey/CreateAlias): returns the primary key ARN; idempotent per (tenant, class). */
export interface TenantKeyProvisioner {
  ensureKek(tenantId: string, cls: 'A' | 'B'): Promise<string>;
}

/** PV-02: a fresh 32-byte secret wrapped by the class KEK, as the ESDK message stored in `wrapped_material`. */
export interface TenantSecretWrapper {
  wrapNewSecret(tenantId: string, purpose: 'HMAC_A' | 'HMAC_B' | 'AUDIT_B'): Promise<Buffer>;
}

/** Class C sealing of the admin e-mail kept in `provisioning_jobs.admin_email_enc` until COMPLETE. */
export interface AdminEmailVault {
  seal(tenantId: string, email: string): Promise<Buffer>;
  open(tenantId: string, sealed: Buffer): Promise<string>;
}

/** PV-04: seeds the tenant's own tables in a TenantTx (system roles, audit chain head). Idempotent. */
export interface TenantSeeder {
  seed(tenantId: string): Promise<void>;
}

/**
 * PV-05 / PV-06 (S07, `IdentityProviderPort`; vendor = OPEN-R0-02). Both must be idempotent: look up
 * before create, external ids and the INVITED account are the saga's proof of completion.
 */
export interface IdentityProvisioning {
  ensureOrganization(t: { tenantId: string; slug: string; legalName: string }): Promise<void>;
  inviteFirstAdmin(t: { tenantId: string; email: string }): Promise<void>;
}
