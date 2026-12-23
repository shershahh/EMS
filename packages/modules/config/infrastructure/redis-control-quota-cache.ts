// redis-control `quota:{tid}:{code}` (R0 LLD §10, BLOCKERS Q1): the limit as a decimal string, no TTL.
// Written by the control-plane quota mirror (API-062) and, as a repair, by QuotaService on a miss.
import { assertNoOpenTenantTx } from '@ems/kernel';
import type { Redis } from 'ioredis';
import type pg from 'pg';

import type { QuotaLimitCache, QuotaLimitSource } from '../ports/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CODE = /^[a-z][a-z0-9_]{1,63}$/;

export const quotaLimitKey = (tenantId: string, code: string): string =>
  `quota:${tenantId}:${code}`;

function assertArgs(tenantId: string, code: string): void {
  if (!UUID.test(tenantId)) throw new TypeError('tenantId must be a lowercase UUID');
  if (!CODE.test(code)) throw new TypeError('invalid quota code');
}

export class RedisControlQuotaCache implements QuotaLimitCache {
  constructor(private readonly redis: Redis) {}

  async get(tenantId: string, quotaCode: string): Promise<string | null> {
    assertArgs(tenantId, quotaCode);
    assertNoOpenTenantTx('redis');
    return this.redis.get(quotaLimitKey(tenantId, quotaCode));
  }

  async set(tenantId: string, quotaCode: string, limit: string): Promise<void> {
    assertArgs(tenantId, quotaCode);
    assertNoOpenTenantTx('redis');
    await this.redis.set(quotaLimitKey(tenantId, quotaCode), limit);
  }
}

/** `control.tenant_quotas` through a `platform_ro` pool (SELECT only). */
export class PlatformRoQuotaLimitSource implements QuotaLimitSource {
  constructor(private readonly pool: pg.Pool) {}

  async get(tenantId: string, quotaCode: string): Promise<string | null> {
    assertArgs(tenantId, quotaCode);
    const { rows } = await this.pool.query<{ limit_value: string }>(
      `SELECT limit_value::text AS limit_value FROM control.tenant_quotas
        WHERE tenant_id = $1 AND quota_code = $2`,
      [tenantId, quotaCode],
    );
    return rows[0]?.limit_value ?? null;
  }
}
