// Dependencies of the org HTTP surface, bound by the composition root.
import type { AuthorizationFacade, AuthorizationGuard, RequestPrincipalAccessor } from '@ems/authz';
import type { OrgFacade } from '@ems/org';

export interface OrgApiDeps {
  readonly org: OrgFacade;
  /** Used to re-check scoped permissions on the target row and the Class A field policy (address). */
  readonly authz: AuthorizationFacade;
  /** The module's `AuthorizationGuard` (the same instance the authz controllers use). */
  readonly guard: Pick<AuthorizationGuard, 'canActivate'>;
  readonly principal: RequestPrincipalAccessor;
}
export const ORG_DEPS = Symbol('ORG_DEPS');
