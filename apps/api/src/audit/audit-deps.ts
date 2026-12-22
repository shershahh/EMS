// Dependencies of the audit HTTP surface, bound by the composition root.
import type { AuditQueryService, VerificationService } from '@ems/audit';
import type { AuthorizationFacade, AuthorizationGuard, RequestPrincipalAccessor } from '@ems/authz';

export interface AuditApiDeps {
  readonly query: AuditQueryService;
  /** API-046 chain verification (request + result; the work runs in the worker). */
  readonly verification: VerificationService;
  /** Used to decide `audit.event.read_ip` (IP unmasking) at tenant scope. */
  readonly authz: AuthorizationFacade;
  /** The module's `AuthorizationGuard` (step-up for `audit.event.read` is enforced by it, catalog flag). */
  readonly guard: Pick<AuthorizationGuard, 'canActivate'>;
  readonly principal: RequestPrincipalAccessor;
}
export const AUDIT_DEPS = Symbol('AUDIT_DEPS');
