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
