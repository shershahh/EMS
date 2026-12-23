// redis-control entitlement bitmap adapter (R0 LLD §5.4.8, §10):
//   key  t:{tenantId}:ent = `{256-bit hex}:{version}`   (no TTL; rebuilt on EVT-003 and on miss)
// The value holds no PII. Client options are the caller's (fail-fast client, as for TenantGuard), so a
// redis-control outage surfaces as a rejection that the service turns into a database rebuild.
import { assertNoOpenTenantTx } from '@ems/kernel';
import type { Redis } from 'ioredis';

import {
  formatEntitlementValue,
  parseEntitlementValue,
  type EntitlementSnapshot,
} from '../domain/entitlement-bitmap.js';
import type { EntitlementCache } from '../ports/index.js';

export const entitlementKey = (tenantId: string): string => `t:${tenantId}:ent`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function assertTenantId(tenantId: string): void {
  if (!UUID.test(tenantId)) throw new TypeError('tenantId must be a lowercase UUID');
}

export class RedisControlEntitlementCache implements EntitlementCache {
  constructor(private readonly redis: Redis) {}

  async get(tenantId: string): Promise<EntitlementSnapshot | null> {
    assertTenantId(tenantId);
    assertNoOpenTenantTx('redis');
    const value = await this.redis.get(entitlementKey(tenantId));
    return value === null ? null : (parseEntitlementValue(value) ?? null);
  }

  async set(tenantId: string, snapshot: EntitlementSnapshot): Promise<void> {
    assertTenantId(tenantId);
    assertNoOpenTenantTx('redis');
    await this.redis.set(entitlementKey(tenantId), formatEntitlementValue(snapshot));
  }
}
