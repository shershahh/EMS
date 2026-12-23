// Notification HTTP surface (API-042..044): controller + dependency token. The composition root provides
// `NOTIFICATION_DEPS` and lists `NOTIFICATION_CONTROLLERS` (plus `NotificationNestGuard` as a provider).
import {
  NOTIFICATION_DEPS,
  NotificationController,
  NotificationNestGuard,
} from './notification.controller.js';

export { NOTIFICATION_DEPS, NotificationNestGuard };
export type { NotificationApiDeps } from './notification-deps.js';
export const NOTIFICATION_CONTROLLERS = [NotificationController] as const;
