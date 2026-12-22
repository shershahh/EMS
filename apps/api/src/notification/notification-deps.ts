// Dependencies of the notification HTTP surface (R0 LLD §7.1 API-042..044), injected by the composition root
// under `NOTIFICATION_DEPS`. Services are the real `@ems/notification` classes.
import type { RequestPrincipalAccessor } from '@ems/authz';
import type { AuthorizationFacade } from '@ems/authz';
import type {
  NotificationChannelService,
  NotificationQueryService,
  NotificationTemplateService,
} from '@ems/notification';

export interface NotificationApiDeps {
  /** `AuthzModule.guard` (AuthorizationGuard) and `AuthzModule.facade`. */
  readonly authz: {
    readonly guard: { canActivate(context: never): Promise<boolean> };
    readonly facade: AuthorizationFacade;
  };
  readonly principal: RequestPrincipalAccessor;
  readonly templates: NotificationTemplateService;
  readonly channels: NotificationChannelService;
  readonly queries: NotificationQueryService;
}
