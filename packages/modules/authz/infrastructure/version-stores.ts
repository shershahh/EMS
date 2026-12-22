// `AuthzVersionStore` adapters (R0 LLD §10: version key `t:{tid}:authzver`, bumped by JOB-024, read per
// request via redis-cache GET). The Redis adapter takes a structural client (ioredis-compatible) so the
// module imports no Redis library; the composition root passes the `redis-cache` connection.
import type { AuthzVersionStore } from '../ports/index.js';

export interface RedisVersionClient {
  get(key: string): Promise<string | null>;
  incr(key: string): Promise<number>;
}

export const authzVersionKey = (tenantId: string): string => `t:${tenantId}:authzver`;

export class RedisAuthzVersionStore implements AuthzVersionStore {
  constructor(private readonly redis: RedisVersionClient) {}

  async read(tenantId: string): Promise<string> {
    return (await this.redis.get(authzVersionKey(tenantId))) ?? '0';
  }

  async bump(tenantId: string): Promise<string> {
    return String(await this.redis.incr(authzVersionKey(tenantId)));
  }
}

/** Single-process store for local runs and tests; production uses Redis so every instance sees bumps. */
export class InMemoryAuthzVersionStore implements AuthzVersionStore {
  private readonly versions = new Map<string, number>();
  read(tenantId: string): Promise<string> {
    return Promise.resolve(String(this.versions.get(tenantId) ?? 0));
  }
  bump(tenantId: string): Promise<string> {
    const next = (this.versions.get(tenantId) ?? 0) + 1;
    this.versions.set(tenantId, next);
    return Promise.resolve(String(next));
  }
}
