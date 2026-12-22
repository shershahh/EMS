// @ems/authz public surface (R0 LLD §4.4, §5.4.3). Published contract first: AuthorizationFacade,
// RequirePermission, AuthorizationGuard; the implementation modules follow below.
export type * from '../ports/index.js';
export { SCOPE_TYPES } from '../ports/index.js';
export {
  RequirePermission,
  AllowWithoutPermission,
  requirementOf,
  isPermissionExempt,
  type PermissionRequirement,
  type ResourceResolver,
} from '../application/require-permission.js';
export {
  AuthorizationGuard,
  STEP_UP_MAX_AGE_SECONDS,
  type AuthorizationGuardOptions,
  type ExecutionContextLike,
} from '../application/authorization-guard.js';
export {
  AuthorizationService,
  GRANT_CACHE_TTL_MS,
  type AuthorizationServiceDeps,
} from '../application/authorization-service.js';
export {
  FieldPolicy,
  maskValue,
  MASKED,
  type FieldDescriptor,
  type FieldPolicyResult,
} from '../application/field-policy.js';
export { RoleAdminService, type RolePage } from '../application/role-admin-service.js';
export {
  AssignmentAdminService,
  type AssignmentPage,
  type GrantInput,
} from '../application/assignment-service.js';
export {
  AuthzCacheInvalidator,
  AUTHZ_CACHE_INVALIDATE_JOB,
} from '../application/cache-invalidator.js';
export {
  createAuthzModule,
  type AuthzModule,
  type AuthzModuleDeps,
} from '../application/compose.js';
export { PgAuthzRepository } from '../infrastructure/pg-authz-repository.js';
export { PgScopeTargetResolver } from '../infrastructure/pg-scope-target-resolver.js';
export {
  RedisAuthzVersionStore,
  InMemoryAuthzVersionStore,
  authzVersionKey,
  type RedisVersionClient,
} from '../infrastructure/version-stores.js';
export {
  isPermissionKey,
  scopeContains,
  sodViolations,
  assignableScopesOf,
} from '../domain/policy.js';
