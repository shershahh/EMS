// Dependencies of the storage HTTP surface (R0 LLD §7.1 API-047..052, 064, 065), injected by the composition root.
// Tenant routes run behind the tenant pipeline (JWT -> TenantContext -> TenantGuard -> EntitlementGuard -> idempotency
// interceptor); the controllers read the established `TenantContext` through `principal`.
import type { RequestPrincipalAccessor } from '@ems/authz';
import type { PlatformOperator } from '@ems/identity';
import type { TenantContext } from '@ems/kernel';

import type {
  ApiStorageServices,
  PermissionChecker,
  PurposeFacts,
  StorageProviderAdminService,
} from './storage-services.js';

export interface StorageApiDeps {
  /** `buildStorageServices(...)`. */
  readonly services: ApiStorageServices;
  /** Same accessor the AuthorizationGuard uses; yields the verified tenant context of the request. */
  readonly principal: RequestPrincipalAccessor;
  /** Tenant-wide permission check (`AuthorizationFacade.check(...).allowed`). */
  readonly permissions: PermissionChecker;
  /** `lookupPurpose(tenantTx, ctx, code)`. */
  lookupPurpose(ctx: TenantContext, code: string): Promise<PurposeFacts | null>;
  /**
   * EntitlementGuard for API-047: "owning module code if purpose belongs to a paid pack". Throws
   * TENANT_CAPABILITY_DENIED (or the guard's problem) when the module is not enabled; no-op for core modules.
   */
  assertModuleEntitled(ctx: TenantContext, ownerModule: string): Promise<void>;
}

/** Platform-operator surface (API-064/065): platform JWT + ACTIVE operator row, as `PlatformController`. */
export interface StoragePlatformDeps {
  readonly verifier: { verifyPlatform(token: string): Promise<{ readonly sub: string }> };
  readonly directory: { bySubject(subject: string): Promise<PlatformOperator | null> };
  readonly providers: StorageProviderAdminService;
}
