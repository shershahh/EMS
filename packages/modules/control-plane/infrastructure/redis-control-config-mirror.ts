// redis-control mirrors written after an entitlement / quota commit (R0 LLD §10, BLOCKERS E1/Q1):
//   t:{tid}:ent          bitmap + version — rebuilt by @ems/config's EntitlementAdmin.rebuild
//   quota:{tid}:{code}   limit as a decimal string (no TTL) — read by QuotaService (missing => deny)
import type { EntitlementAdmin } from '@ems/config';
import { assertNoOpenTenantTx } from '@ems/kernel';
import type { Redis } from 'ioredis';

import type { EntitlementMirror, QuotaMirror } from '../ports/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const quotaKey = (tenantId: string, code: string): string => `quota:${tenantId}:${code}`;
// Same key as @ems/config `entitlementKey` (not exported from its public surface).
const entKey = (tenantId: string): string => `t:${tenantId}:ent`;

function assertTenantId(tenantId: string): void {
  if (!UUID.test(tenantId)) throw new TypeError('tenantId must be a lowercase UUID');
}

/**
 * Refreshes `t:{tid}:ent` through the config module (`rebuild` reads the committed rows and SETs the
 * key). If that fails the key is deleted so readers miss and rebuild from the database (or deny when
 * that also fails) instead of trusting a stale bitmap; the original error is rethrown.
 */
export class RedisEntitlementMirror implements EntitlementMirror {
  constructor(
    private readonly admin: Pick<EntitlementAdmin, 'rebuild'>,
    private readonly redis: Redis,
  ) {}

  async refresh(tenantId: string): Promise<void> {
    assertTenantId(tenantId);
    try {
      await this.admin.rebuild(tenantId);
    } catch (e) {
      try {
        assertNoOpenTenantTx('redis');
        await this.redis.del(entKey(tenantId));
      } catch {
        /* redis-control unreachable: nothing more to do; readers fail closed on their own */
      }
      throw e;
    }
  }
}

export class RedisQuotaMirror implements QuotaMirror {
  constructor(private readonly redis: Redis) {}

  async publish(tenantId: string, quotaCode: string, limit: string): Promise<void> {
    assertTenantId(tenantId);
    assertNoOpenTenantTx('redis');
    await this.redis.set(quotaKey(tenantId, quotaCode), limit);
  }
}
