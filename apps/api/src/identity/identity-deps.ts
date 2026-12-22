// Dependencies of the identity HTTP surface (R0 LLD §7.1 API-001..013, API-055), injected by the composition root.
// The services are the real `@ems/identity` classes; the pipeline steps owned by other packs (tenant status gate,
// entitlement, authorization) arrive as three small functions so this slice compiles and tests without them.
import type {
  AuditRecorder,
  RequestPrincipal,
  ScimCredentialService,
  ScimService,
  SessionService,
  SsoService,
  UserAdminService,
  WebhookService,
} from '@ems/identity';

export interface MeExtras {
  readonly tenant: { readonly id: string; readonly status: string; readonly capabilities: unknown };
  readonly permissions: readonly string[];
  readonly entitlements: readonly string[];
}

export interface IdentityApiDeps {
  readonly sessions: SessionService;
  readonly users: UserAdminService;
  readonly scim: ScimService;
  readonly scimTokens: ScimCredentialService;
  readonly sso: SsoService;
  readonly webhooks: WebhookService;
  readonly audit: AuditRecorder;
  /**
   * TenantGuard (+ EntitlementGuard where a module code applies): throws TENANT_LOCKED / TENANT_CAPABILITY_DENIED /
   * TENANT_STATUS_UNAVAILABLE. `kind` is the capability class of the route (`R` read, `W` write).
   */
  guard(p: RequestPrincipal, kind: 'R' | 'W'): Promise<void>;
  /**
   * AuthorizationGuard: throws AUTHZ_FORBIDDEN, or 401 AUTH_STEP_UP_REQUIRED when `stepUp` is set and the principal's
   * `amr`/`authTime` do not satisfy the 10-minute MFA rule (§5.4.2).
   */
  authorize(p: RequestPrincipal, permission: string, opts?: { stepUp?: boolean }): Promise<void>;
  /** `true` when the principal holds `data.class_a.read` (unmasked e-mail). Never throws for a plain "no". */
  canReadClassA(p: RequestPrincipal): Promise<boolean>;
  /** Composes the non-identity parts of MeDto (API-004). */
  meExtras(p: RequestPrincipal): Promise<MeExtras>;
  newCorrelationId(): string;
}
