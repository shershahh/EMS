// JOB-024 `authz.cache.invalidate` (R0 LLD §9 jobs table, §10): triggered by EVT-007, EVT-008, EVT-010 via
// the inbox. Idempotent by construction: it only bumps the tenant's version key, so a redelivery merely
// invalidates once more ("safe"). The worker wires `handle` behind `InboxFacade.consume`.
import type { AuthorizationService } from './authorization-service.js';
import type { AuthzVersionStore } from '../ports/index.js';

export const AUTHZ_CACHE_INVALIDATE_JOB = 'authz.cache.invalidate';

export class AuthzCacheInvalidator {
  constructor(
    private readonly versions: AuthzVersionStore,
    private readonly local?: Pick<AuthorizationService, 'evictTenant'>,
  ) {}

  /** Bumps `t:{tenantId}:authzver` and drops this process's local entries for the tenant. */
  async handle(tenantId: string): Promise<string> {
    const version = await this.versions.bump(tenantId);
    this.local?.evictTenant(tenantId);
    return version;
  }
}
