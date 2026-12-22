// Audit HTTP surface (API-045). The composition root provides `AUDIT_DEPS` and lists `AUDIT_CONTROLLERS`
// (plus `AuditNestGuard` as a provider, which `@UseGuards` resolves from the module).
import { AUDIT_DEPS } from './audit-deps.js';
import { AuditController, AuditNestGuard } from './audit.controller.js';

export { AUDIT_DEPS, AuditNestGuard };
export type { AuditApiDeps } from './audit-deps.js';
export const AUDIT_CONTROLLERS = [AuditController] as const;
