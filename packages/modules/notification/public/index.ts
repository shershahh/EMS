// @ems/notification public surface (R0 LLD §4.4: other modules import only through `public`).
// S11-C2a: template renderer (TEST-037), NotificationFacade.request. NOT here: dispatcher JOB-013
// (BullMQ S03-C2b, EmailPort vendor OPEN-R0-03, capability mode at dispatch), JOB-014 cleanup,
// Web Push adapter (VAPID keys in the secret store, OPEN-R0-03), API-042..044 (JWT, S07 / OPEN-R0-02),
// template seed (N1).
export type * from '../ports/index.js';
export { ALL_ON_PREFERENCES } from '../ports/index.js';
export * from '../domain/template-renderer.js';
export {
  CHANNELS,
  NotificationFacade,
  NotificationRequestError,
  type NotificationFacadeDeps,
  type NotificationRequest,
  type RequestedDelivery,
} from '../application/notification-facade.js';
