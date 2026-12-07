// Rate-limit counters on redis-cache (R0 LLD §10 key `rl:{scope}:{id}:{window}`, sliding window,
// "approximate" consistency) [BP §11.2]. Two primitives, each one atomic Lua script that reads the
// clock with Redis TIME, so API instances with skewed clocks share one window:
//   hit      — sliding-window counter: estimate = prev * (1 - elapsed/window) + current
//   acquire  — concurrency lease set (bulk/export): a sorted set of tokens scored by lease expiry,
//              so a crashed holder's slot frees itself when its lease ends.
// Single-node / non-cluster key layout (keys derived inside the script). A cluster-mode redis-cache
// needs hash-tagged keys passed as KEYS; revisit with the S02 infrastructure (D-4).
import type { Redis } from 'ioredis';

export interface HitResult {
  readonly allowed: boolean;
  /** Milliseconds until one more request would be allowed (0 when allowed). */
  readonly retryAfterMs: number;
  /** Requests left in the current window after this one (0 when refused). */
  readonly remaining: number;
}

export interface RateLimitStore {
  hit(base: string, limit: number, windowMs: number): Promise<HitResult>;
  acquire(base: string, limit: number, leaseMs: number, token: string): Promise<boolean>;
  release(base: string, token: string): Promise<void>;
}

const HIT = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local w = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local cur = math.floor(now / w)
local elapsed = now - cur * w
local ck = KEYS[1] .. ':' .. cur
local c = tonumber(redis.call('GET', ck) or '0')
local p = tonumber(redis.call('GET', KEYS[1] .. ':' .. (cur - 1)) or '0')
local est = p * (w - elapsed) / w + c
if est + 1 <= limit then
  redis.call('INCR', ck)
  redis.call('PEXPIRE', ck, 2 * w)
  return {1, 0, math.floor(limit - est - 1)}
end
local ra
if c + 1 <= limit then
  ra = (w - (limit - c - 1) * w / p) - elapsed
else
  ra = (w - elapsed) + w * (1 - (limit - 1) / c)
end
if ra < 1 then ra = 1 end
return {0, math.ceil(ra), 0}
`;

const ACQUIRE = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[1]) then return 0 end
redis.call('ZADD', KEYS[1], now + tonumber(ARGV[2]), ARGV[3])
redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[2]))
return 1
`;

export class RedisRateLimitStore implements RateLimitStore {
  constructor(private readonly redis: Redis) {}

  async hit(base: string, limit: number, windowMs: number): Promise<HitResult> {
    const [allowed, retryAfterMs, remaining] = (await this.redis.eval(
      HIT,
      1,
      base,
      windowMs,
      limit,
    )) as [number, number, number];
    return { allowed: allowed === 1, retryAfterMs, remaining };
  }

  async acquire(base: string, limit: number, leaseMs: number, token: string): Promise<boolean> {
    return (await this.redis.eval(ACQUIRE, 1, base, limit, leaseMs, token)) === 1;
  }

  async release(base: string, token: string): Promise<void> {
    await this.redis.zrem(base, token);
  }
}

/** `rl:{scope}:{id}` — the window index is appended by the script. */
export function rateKey(scope: string, id: string): string {
  return `rl:${scope}:${id}`;
}
