// Identity HTTP surface: controllers + the dependency token. The composition root (apps/api/src/platform) provides
// `IDENTITY_DEPS` and lists `IDENTITY_CONTROLLERS` in the Nest module.
import { AuthController, IDENTITY_DEPS } from './auth.controller.js';
import { ScimController } from './scim.controller.js';
import { UsersController } from './users.controller.js';
import { WebhookController } from './webhook.controller.js';

export { IDENTITY_DEPS };
export { registerScimContentType } from './scim.controller.js';
export type { IdentityApiDeps, MeExtras } from './identity-deps.js';
export const IDENTITY_CONTROLLERS = [
  AuthController,
  UsersController,
  ScimController,
  WebhookController,
] as const;
