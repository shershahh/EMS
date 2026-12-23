// Identity ports (R0 LLD §4.4: application → ports → infrastructure). Everything outside PostgreSQL is a port so
// the module needs no dependency on crypto / audit / eventing packages: the composition root passes their
// facades (structurally compatible) or small adapters.
import type { TenantContext } from '@ems/kernel';

import type { JsonWebKeySet } from '../domain/token-verifier.js';

// ---------------------------------------------------------------------------------------------------------
// IdentityProviderPort — R0 LLD §5.4.2 (LLD-R0-ADR-009), verbatim signatures.
export interface TokenSet {
  readonly accessToken: string;
  /** Absent when the IdP does not rotate or issue one. */
  readonly refreshToken?: string;
  /** Seconds. */
  readonly expiresIn: number;
  /** Verified e-mail of the subject from the ID token / userinfo; used to link an INVITED account. */
  readonly email?: string;
  readonly emailVerified?: boolean;
}

export interface IdentityProviderPort {
  readonly vendor: string;
  jwks(): Promise<JsonWebKeySet>;
  createOrganization(t: {
    tenantId: string;
    displayName: string;
  }): Promise<{ orgExternalId: string }>;
  inviteUser(i: {
    orgExternalId: string;
    email: string;
    locale: 'en' | 'hi';
    redirectUri: string;
  }): Promise<{ invitationId: string }>;
  setUserBlocked(u: { orgExternalId: string; subject: string; blocked: boolean }): Promise<void>;
  revokeUserSessions(u: { orgExternalId: string; subject: string }): Promise<void>;
  revokeTenantSessions(t: { orgExternalId: string }): Promise<void>;
  configureSamlFederation(f: {
    orgExternalId: string;
    metadataUrl?: string;
    metadataXml?: string;
    enforce: boolean;
  }): Promise<void>;
  setMfaPolicy(p: { orgExternalId: string; required: boolean }): Promise<void>;
  exchangeCode(c: { code: string; codeVerifier: string; redirectUri: string }): Promise<TokenSet>;
  refresh(r: { refreshToken: string }): Promise<TokenSet>;
  revokeRefreshToken(r: { refreshToken: string }): Promise<void>;
}

// ---------------------------------------------------------------------------------------------------------
// Persistence: the raw-SQL surface of the caller's TenantTx (same shape as AuditTx / EventingTx).
export interface IdentityTx {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<number>;
  afterCommit(hook: () => void | Promise<void>): void;
}
export type IdentityTenantTx = <T>(
  ctx: TenantContext,
  fn: (tx: IdentityTx) => Promise<T>,
) => Promise<T>;

/** Structurally the `CryptoFieldFacade` encrypt/decrypt subset of `@ems/crypto`. Never called inside a TenantTx. */
export interface FieldCrypto {
  encryptField(
    ctx: TenantContext,
    cls: 'A' | 'B',
    purpose: string,
    plaintext: Buffer,
  ): Promise<Buffer>;
  decryptField(
    ctx: TenantContext,
    cls: 'A' | 'B',
    purpose: string,
    ciphertext: Buffer,
  ): Promise<Buffer>;
}

/**
 * HMAC-A blind index (§5.4.2 "email uniqueness per tenant via HMAC-A blind index"). `keyVersion` is the ACTIVE
 * HMAC-A secret version stored in `bidx_key_version`. Input is the already-normalised value; the adapter binds
 * the field name into the MAC input so an e-mail index never equals a phone index.
 */
export interface BlindIndexer {
  index(
    tenantId: string,
    field: string,
    normalized: string,
  ): Promise<{ readonly bidx: Buffer; readonly keyVersion: number }>;
}

/** Structurally `AuditFacade` of `@ems/audit` (record inside the caller's TenantTx; sensitive read in its own). */
export interface AuditEntryInput {
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly before?: unknown;
  readonly after?: unknown;
  readonly reason?: string;
  readonly sourceChannel: 'WEB' | 'API' | 'SCIM' | 'WEBHOOK' | 'WORKER' | 'CONSOLE';
  readonly clientIp?: string;
  readonly userAgent?: string;
}
export interface AuditRecorder {
  record(
    tx: IdentityTx,
    ctx: TenantContext,
    entry: AuditEntryInput,
    sensitive?: readonly string[],
  ): Promise<string>;
  recordSensitiveRead(
    ctx: TenantContext,
    entry: AuditEntryInput & { readonly fieldsRead: readonly string[] },
  ): Promise<string>;
}

/** Structurally `OutboxFacade.append` of `@ems/eventing` (payload validated against the registry there). */
export interface OutboxAppender {
  append(
    tx: IdentityTx,
    ctx: { readonly tenantId: string; readonly correlationId: string },
    e: {
      readonly aggregateType: string;
      readonly aggregateId: string;
      readonly eventType: string;
      readonly eventVersion: number;
      readonly payload: unknown;
      readonly causationId?: string;
    },
  ): Promise<string>;
}

export type ScopeType =
  'TENANT' | 'LEGAL_ENTITY' | 'ORG_UNIT' | 'LOCATION' | 'COST_CENTRE' | 'SELF' | 'REPORTS';
export interface RoleGrant {
  readonly roleId: string;
  readonly scopeType: ScopeType;
  readonly scopeId?: string | null;
  /** ISO date; defaults to today. */
  readonly effectiveFrom?: string;
  readonly effectiveTo?: string | null;
}

/**
 * Role-assignment writes needed by invitations, deactivation and SCIM groups. The authz module (S08) owns
 * `app.roles` / `app.role_assignments`; `SqlRoleAssignments` is the interim adapter until it publishes one.
 */
export interface RoleAssignments {
  assertRolesExist(tx: IdentityTx, tenantId: string, roleIds: readonly string[]): Promise<void>;
  /** Idempotent: an identical open assignment is returned with `created: false`. */
  grant(
    tx: IdentityTx,
    tenantId: string,
    userId: string,
    grant: RoleGrant,
    meta: { grantedBy: string; source: 'ADMIN' | 'SCIM' | 'PROVISIONING' },
  ): Promise<{ id: string; created: boolean }>;
  /** End-dates every open assignment of the user (§5.2.8). Returns the number ended. */
  endAll(tx: IdentityTx, tenantId: string, userId: string): Promise<number>;
  /** End-dates open SCIM-sourced assignments of one role/scope for the user (SCIM group removal); returns ids. */
  endScimRole(
    tx: IdentityTx,
    tenantId: string,
    userId: string,
    roleId: string,
    scope: { scopeType: ScopeType; scopeId: string | null },
  ): Promise<string[]>;
  /** User ids holding an open SCIM-sourced assignment of the role/scope (group membership). */
  scimMembers(
    tx: IdentityTx,
    tenantId: string,
    roleId: string,
    scope: { scopeType: ScopeType; scopeId: string | null },
  ): Promise<string[]>;
  /**
   * `true` when `userId` is an ACTIVE account holding the system role TENANT_ADMIN today and no other ACTIVE
   * account does (so removing it would leave the tenant without an administrator, API-008).
   */
  isLastActiveTenantAdmin(tx: IdentityTx, tenantId: string, userId: string): Promise<boolean>;
}

// ---------------------------------------------------------------------------------------------------------
// tenant SSO settings (app.sso_config, migration 0019): the persisted copy of what API-013 applied at the IdP.
export interface SsoConfigRow {
  readonly samlMetadataUrl: string | null;
  readonly samlMetadataProvided: boolean;
  readonly enforceSso: boolean;
  readonly mfaRequired: boolean;
  readonly updatedAt: Date;
  readonly version: number;
}
export interface SsoConfigStore {
  get(tx: IdentityTx, tenantId: string): Promise<SsoConfigRow | null>;
  /**
   * Compare-and-set upsert. `expected` = null creates (no row may exist); otherwise the row's version must be one of
   * `expected`. Returns null when the precondition fails (caller maps to 412).
   */
  save(
    tx: IdentityTx,
    tenantId: string,
    value: Omit<SsoConfigRow, 'updatedAt' | 'version'>,
    expected: readonly number[] | null,
    updatedBy: string | null,
  ): Promise<SsoConfigRow | null>;
}

// ---------------------------------------------------------------------------------------------------------
// control plane (control_rw): SCIM credentials, LLD-R0-DB-009 / ADR-005.
export interface ScimCredentialRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly prefix: string;
  readonly subjectRef: string | null;
  readonly status: 'ACTIVE' | 'REVOKED';
  readonly expiresAt: Date | null;
  readonly createdAt: Date;
}
export interface CredentialStore {
  create(c: {
    id: string;
    tenantId: string;
    secretSha256: Buffer;
    prefix: string;
    name: string;
    expiresAt: Date | null;
    createdBy: string;
  }): Promise<void>;
  /** ACTIVE, unexpired SCIM_TOKEN credential by `SHA-256(secret)`; also stamps `last_used_at`. */
  resolveScim(secretSha256: Buffer, now: Date): Promise<{ id: string; tenantId: string } | null>;
  /** Revoke (idempotent). `null` when the credential does not exist for this tenant. */
  revoke(tenantId: string, id: string, now: Date): Promise<ScimCredentialRecord | null>;
  list(tenantId: string): Promise<readonly ScimCredentialRecord[]>;
  /** Tenant of an inbound webhook mapping (`control.webhook_mappings`, provider `idp`). */
  resolveWebhookTenant(provider: string, externalId: string): Promise<string | null>;
  /** The tenant's IdP organization id (`control.webhook_mappings`, provider `idp`, ACTIVE), or `null`. */
  orgExternalId(tenantId: string): Promise<string | null>;
}

/** Per-tenant feature gate for SCIM / SAML (`identity.enterprise_sso`, §5.4.2 [LLD-DECISION]). */
export interface FeatureGate {
  isEnabled(tenantId: string, flag: string): Promise<boolean>;
}

/** Redis-cache style once-only claim (`webhook:{provider}:{eventId}`, 24 h, API-055). */
export interface DedupeStore {
  /** `true` when this call claimed the key, `false` when it already existed. */
  claim(key: string, ttlSeconds: number): Promise<boolean>;
}

/** Provider signature verification of API-055; provider specifics stay in the adapter. */
export interface WebhookVerifier {
  /** Throws `INTEGRATION_SIGNATURE_INVALID` unless the signature and ±5 min timestamp are valid. */
  verify(input: {
    provider: string;
    rawBody: Buffer;
    headers: Readonly<Record<string, string | undefined>>;
    now: Date;
  }): void;
}

/** Verified tenant access-token claims, as produced by `OidcTokenVerifier.verifyTenant`. */
export interface TenantTokenVerifier {
  verifyTenant(token: string): Promise<{
    readonly sub: string;
    readonly tid: string;
    readonly orgId: string;
    readonly amr: readonly string[];
    readonly authTime: number;
    readonly sid: string;
    readonly exp: number;
  }>;
}
