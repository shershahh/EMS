// Composition helper: builds the whole authz module from its ports so the API and worker roots wire it in
// one call (runtime wiring stays in the apps; this keeps the module's internal graph in one place).
import { PgAuthzRepository } from '../infrastructure/pg-authz-repository.js';
import { PgScopeTargetResolver } from '../infrastructure/pg-scope-target-resolver.js';
import type {
  AuthzAuditPort,
  AuthzOutboxPort,
  AuthzRepository,
  AuthzTenantTx,
  AuthzVersionStore,
  RequestPrincipalAccessor,
  ScopeTargetResolver,
} from '../ports/index.js';
import { AssignmentAdminService } from './assignment-service.js';
import { AuthorizationGuard } from './authorization-guard.js';
import { AuthorizationService } from './authorization-service.js';
import { AuthzCacheInvalidator } from './cache-invalidator.js';
import { FieldPolicy } from './field-policy.js';
import { RoleAdminService } from './role-admin-service.js';

export interface AuthzModuleDeps {
  readonly tenantTx: AuthzTenantTx;
  readonly versions: AuthzVersionStore;
  readonly audit: AuthzAuditPort;
  readonly outbox: AuthzOutboxPort;
  readonly principal: RequestPrincipalAccessor;
  readonly repo?: AuthzRepository;
  readonly targets?: ScopeTargetResolver;
  readonly now?: () => Date;
  readonly onDenied?: (info: { permission: string; reason: string }) => void;
  readonly onVersionStoreError?: (e: unknown) => void;
}

export function createAuthzModule(deps: AuthzModuleDeps) {
  const repo = deps.repo ?? new PgAuthzRepository();
  const targets = deps.targets ?? new PgScopeTargetResolver();
  const now = deps.now;
  const authz = new AuthorizationService({
    tenantTx: deps.tenantTx,
    repo,
    versions: deps.versions,
    ...(now ? { now } : {}),
    ...(deps.onVersionStoreError ? { onVersionStoreError: deps.onVersionStoreError } : {}),
  });
  const common = {
    tenantTx: deps.tenantTx,
    repo,
    authz,
    audit: deps.audit,
    outbox: deps.outbox,
    ...(now ? { now } : {}),
  };
  return {
    /** The cross-module contract (`AuthorizationFacade`). */
    facade: authz,
    guard: new AuthorizationGuard({
      facade: authz,
      principal: deps.principal,
      ...(deps.onDenied ? { onDenied: deps.onDenied } : {}),
    }),
    fieldPolicy: new FieldPolicy(authz),
    roles: new RoleAdminService(common),
    assignments: new AssignmentAdminService({ ...common, facade: authz, targets }),
    cacheInvalidator: new AuthzCacheInvalidator(deps.versions, authz),
  };
}
export type AuthzModule = ReturnType<typeof createAuthzModule>;
