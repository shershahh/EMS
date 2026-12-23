// @ems/identity public surface (R0 LLD §4.4). S07: OIDC access-token verification, platform-operator directory,
// IdentityProviderPort (+ generic OIDC adapter, local/dev IdP), sessions (API-001..004), request principal,
// persons / person_pii, user administration (API-005..008), SCIM (API-009..012), IdP webhook (API-055).
export * from '../domain/token-verifier.js';
export * from '../domain/user-account.js';
export * from '../domain/scim.js';
export type * from '../ports/index.js';
export * from '../infrastructure/platform-ro-operator-directory.js';
export * from '../infrastructure/oidc-idp.js';
export * from '../infrastructure/local-idp.js';
export * from '../infrastructure/http-idp-management.js';
export * from '../infrastructure/pg-credential-store.js';
export * from '../infrastructure/pg-idp-org-mappings.js';
export { countUsers, insertUser, selectUsers } from '../application/user-repo.js';
export { emitRoleGranted, emitUserEvent, nowOf } from '../application/deps.js';
export * from '../infrastructure/sql-role-assignments.js';
export * from '../infrastructure/hmac-webhook-verifier.js';
export * from '../infrastructure/sql-sso-config-store.js';
export { PersonStore, type PersonStoreDeps } from '../application/person-store.js';
export type { IdentityDeps } from '../application/deps.js';
export * from '../application/user-admin-service.js';
export * from '../application/session-service.js';
export * from '../application/scim-service.js';
export * from '../application/scim-credential-service.js';
export * from '../application/webhook-service.js';
export * from '../application/sso-service.js';
