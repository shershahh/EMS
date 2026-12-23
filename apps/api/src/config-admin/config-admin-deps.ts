// Dependencies of the config/entitlement/custom-field HTTP surface, bound by the composition root.
import type { AuthorizationGuard, RequestPrincipalAccessor } from '@ems/authz';
import type { ConfigService, CustomFieldService, EntitlementsView } from '@ems/config';

export interface ConfigAdminApiDeps {
  readonly entitlements: EntitlementsView;
  readonly config: ConfigService;
  readonly customFields: CustomFieldService;
  /** The module's `AuthorizationGuard` (the same instance the authz controllers use). */
  readonly guard: Pick<AuthorizationGuard, 'canActivate'>;
  readonly principal: RequestPrincipalAccessor;
}
export const CONFIG_ADMIN_DEPS = Symbol('CONFIG_ADMIN_DEPS');
