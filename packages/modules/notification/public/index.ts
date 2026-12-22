// @ems/notification public surface (R0 LLD §4.4: other modules import only through `public`).
// S11-C2a: template renderer (TEST-037), NotificationFacade.request.
// S11-C2b: dispatcher JOB-013, cleanup JOB-014, SMTP / capture / redis-rate-limit adapters, API-042..044
// service layer (controllers: wave 2). Web Push: VapidWebPushAdapter lives in infrastructure/web-push-adapter.ts (VAPID keys are operator-generated; WEBPUSH_MODE=capture by default).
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
export * from '../infrastructure/web-push-adapter.js';
export * from '../infrastructure/web-push-crypto.js';
export {
  isBlockedAddress,
  parsePushEndpoint,
  PushEndpointError,
  type PushTransport,
} from '../infrastructure/web-push-egress.js';
export {
  CHANNELS,
  NotificationFacade,
  NotificationRequestError,
  type NotificationFacadeDeps,
  type NotificationRequest,
  type RequestedDelivery,
} from '../application/notification-facade.js';
