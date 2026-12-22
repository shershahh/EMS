// Org HTTP surface (API-020..028). The composition root provides `ORG_DEPS` and lists `ORG_CONTROLLERS`
// (plus `OrgNestGuard` as a provider, which `@UseGuards` resolves from the module).
import { OrgController, OrgNestGuard } from './org.controller.js';
import { ORG_DEPS } from './org-deps.js';

export { ORG_DEPS, OrgNestGuard };
export { ConfigOrgCustomFieldValidator, type CustomFieldValues } from './custom-field-validator.js';
export type { OrgApiDeps } from './org-deps.js';
export const ORG_CONTROLLERS = [OrgController] as const;
