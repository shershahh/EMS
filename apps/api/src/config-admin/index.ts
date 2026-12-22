// Config admin HTTP surface (API-029..032). The composition root provides `CONFIG_ADMIN_DEPS` and lists
// `CONFIG_ADMIN_CONTROLLERS` (plus `ConfigAdminNestGuard` as a provider).
import {
  ConfigAdminNestGuard,
  ConfigValuesController,
  CustomFieldsController,
  EntitlementsController,
} from './config-admin.controller.js';
import { CONFIG_ADMIN_DEPS } from './config-admin-deps.js';

export { CONFIG_ADMIN_DEPS, ConfigAdminNestGuard };
export type { ConfigAdminApiDeps } from './config-admin-deps.js';
export const CONFIG_ADMIN_CONTROLLERS = [
  EntitlementsController,
  CustomFieldsController,
  ConfigValuesController,
] as const;
