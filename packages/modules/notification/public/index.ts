// @ems/notification public surface (R0 LLD §4.4: other modules import only through `public`).
// S11-C2a: template renderer (TEST-037), NotificationFacade.request.
// S11-C2b: dispatcher JOB-013, cleanup JOB-014, SMTP / capture / redis-rate-limit adapters, API-042..044
// service layer (controllers: wave 2). NOT here: a real Web Push adapter (VAPID keys, OPEN-R0-03).
export type * from '../ports/index.js';
export { ALL_ON_PREFERENCES } from '../ports/index.js';
export * from '../domain/template-renderer.js';
export * from '../domain/dispatch-policy.js';
export * from '../application/dispatcher.js';
export * from '../application/cleanup.js';
export * from '../application/template-service.js';
export * from '../application/channel-service.js';
export * from '../application/query-service.js';
export * from '../infrastructure/smtp-email-adapter.js';
export * from '../infrastructure/capture-adapters.js';
export * from '../infrastructure/redis-rate-limiter.js';
export {
  CHANNELS,
  NotificationFacade,
  NotificationRequestError,
  type NotificationFacadeDeps,
  type NotificationRequest,
  type RequestedDelivery,
} from '../application/notification-facade.js';
