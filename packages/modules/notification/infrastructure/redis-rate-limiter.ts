// Per tenant per channel token bucket in redis-cache (R0 LLD §11.2 "Rate limit": key
// `t:{tid}:rl:notify:{channel}`, default 600/min EMAIL [ASSUMPTION]; excess stays QUEUED).
// Atomic Lua bucket on the Redis server clock: capacity = per-minute rate, refill = rate / 60 s.
// A Redis outage throws (the job retries); it never silently allows or drops sends.
import { DEFAULT_RATE_PER_MINUTE } from '../domain/dispatch-policy.js';
import type { Channel } from '../domain/template-renderer.js';
import type { NotificationRateLimiter } from '../ports/index.js';

/** The part of an ioredis client this adapter needs. */
export interface RedisEvalClient {
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
}

const BUCKET_LUA = `
local rate = tonumber(ARGV[1])
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local d = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(d[1])
local ts = tonumber(d[2])
if tokens == nil then tokens = rate; ts = now end
tokens = math.min(rate, tokens + (now - ts) * rate / 60000)
local ok = 0
if tokens >= 1 then tokens = tokens - 1; ok = 1 end
redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'ts', tostring(now))
redis.call('PEXPIRE', KEYS[1], 120000)
return ok`;

export class RedisNotificationRateLimiter implements NotificationRateLimiter {
  constructor(
    private readonly redis: RedisEvalClient,
    private readonly perMinute: Readonly<Record<string, number>> = DEFAULT_RATE_PER_MINUTE,
  ) {}

  async tryAcquire(tenantId: string, channel: Channel): Promise<boolean> {
    const rate = this.perMinute[channel];
    if (rate === undefined) return true; // IN_APP has no provider to protect
    const r = await this.redis.eval(BUCKET_LUA, 1, `t:{${tenantId}}:rl:notify:${channel}`, rate);
    return r === 1;
  }
}
