// Config caches (R0 LLD §10): `t:{tid}:cfgver` (redis-control, INCR on EVT-013) and
// `t:{tid}:cfg:{namespace}:v{n}` (redis-cache, 300 s). Neither holds PII.
import { assertNoOpenTenantTx } from '@ems/kernel';
import type { Redis } from 'ioredis';

import type { ConfigRowCache, ConfigVersionStore } from '../ports/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NAMESPACE = /^[a-z][a-z0-9_]{1,40}$/;

export const configVersionKey = (tenantId: string): string => `t:${tenantId}:cfgver`;
export const configRowsKey = (tenantId: string, namespace: string, version: number): string =>
  `t:${tenantId}:cfg:${namespace}:v${String(version)}`;

function assertTenant(tenantId: string): void {
  if (!UUID.test(tenantId)) throw new TypeError('tenantId must be a lowercase UUID');
}

export class RedisControlConfigVersion implements ConfigVersionStore {
  constructor(private readonly redis: Redis) {}

  async get(tenantId: string): Promise<number> {
    assertTenant(tenantId);
    assertNoOpenTenantTx('redis');
    const v = await this.redis.get(configVersionKey(tenantId));
    const n = v === null ? 0 : Number(v);
    return Number.isSafeInteger(n) && n >= 0 ? n : 0;
  }

  async bump(tenantId: string): Promise<number> {
    assertTenant(tenantId);
    assertNoOpenTenantTx('redis');
    return this.redis.incr(configVersionKey(tenantId));
  }
}

export class RedisConfigRowCache implements ConfigRowCache {
  constructor(private readonly redis: Redis) {}

  async get(tenantId: string, namespace: string, version: number): Promise<string | null> {
    assertTenant(tenantId);
    if (!NAMESPACE.test(namespace)) throw new TypeError('invalid namespace');
    assertNoOpenTenantTx('redis');
    return this.redis.get(configRowsKey(tenantId, namespace, version));
  }

  async set(
    tenantId: string,
    namespace: string,
    version: number,
    json: string,
    ttlSeconds: number,
  ): Promise<void> {
    assertTenant(tenantId);
    if (!NAMESPACE.test(namespace)) throw new TypeError('invalid namespace');
    assertNoOpenTenantTx('redis');
    await this.redis.set(configRowsKey(tenantId, namespace, version), json, 'EX', ttlSeconds);
  }
}
