// LLD-R0-TEST-025 — rate limits per tier [BP §11.2]; 429 + Retry-After; cache down → reads open, auth
// closed. Real redis-cache (Testcontainers, digest-pinned) behind the production hook and store.
import Fastify, { type FastifyInstance } from 'fastify';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { RATE_LIMITS, type PlanTier, type RateLimitTarget } from '../src/http/rate-limit/policy.js';
import { installRateLimit } from '../src/http/rate-limit/rate-limit-hook.js';
import { RedisRateLimitStore } from '../src/http/rate-limit/redis-store.js';

// [DERIVED] No Redis version is fixed by the Blueprint/LLD; 7.4 LTS line, pinned by digest.
const REDIS_IMAGE =
  'redis:7.4.7-alpine@sha256:02f2cc4882f8bf87c79a220ac958f58c700bdec0dfb9b9ea61b62fb0e8f1bfcf';

let container: StartedTestContainer;
let redis: Redis;
const TIERS: PlanTier[] = ['FREE', 'STANDARD', 'ENTERPRISE'];
let seq = 0;
const uniq = (p: string) => `${p}-${process.pid}-${++seq}`;

function app(store: RedisRateLimitStore, gate?: Promise<void>): FastifyInstance {
  const f = Fastify({ logger: false });
  installRateLimit(f, {
    store,
    classify: (req) => {
      const h = req.headers;
      if (req.url.startsWith('/healthz')) return undefined;
      const target: RateLimitTarget = {
        endpoint: String(h['x-endpoint'] ?? 'api') as RateLimitTarget['endpoint'],
        tier: String(h['x-tier'] ?? 'FREE') as PlanTier,
        ...(h['x-tenant'] ? { tenantId: String(h['x-tenant']) } : {}),
        ...(h['x-user'] ? { userId: String(h['x-user']) } : {}),
        ...(h['x-ip'] ? { ip: String(h['x-ip']) } : {}),
      };
      return target;
    },
  });
  f.get('/healthz', async () => 'ok');
  f.get('/r', async () => 'ok');
  f.post('/r', async () => 'ok');
  f.post('/bulk', async () => {
    await gate;
    return 'ok';
  });
  return f;
}

async function burst(f: FastifyInstance, n: number, headers: () => Record<string, string>) {
  const statuses: number[] = [];
  for (let i = 0; i < n; i += 100) {
    const batch = Array.from({ length: Math.min(100, n - i) }, () =>
      f.inject({ method: 'GET', url: '/r', headers: headers() }).then((r) => r.statusCode),
    );
    statuses.push(...(await Promise.all(batch)));
  }
  return statuses;
}

// The sliding-window counter is approximate by design (R0 LLD §10 "approximate"): a burst that
// straddles a minute boundary weights the previous window down and can admit a few extra requests.
// The exact-count assertions therefore start a burst at least 5 s before the boundary (Redis clock).
async function awayFromBoundary(): Promise<void> {
  const [sec, usec] = await redis.time();
  const intoWindow = (Number(sec) * 1000 + Math.floor(Number(usec) / 1000)) % 60_000;
  if (intoWindow > 55_000) await new Promise((r) => setTimeout(r, 60_000 - intoWindow + 50));
}

beforeAll(async () => {
  container = await new GenericContainer(REDIS_IMAGE).withExposedPorts(6379).start();
  redis = new Redis({
    host: container.getHost(),
    port: container.getMappedPort(6379),
    maxRetriesPerRequest: 1,
  });
});

afterAll(async () => {
  redis?.disconnect();
  await container?.stop();
});

describe('LLD-R0-TEST-025 rate limits per tier [BP §11.2]', () => {
  const scopes = [
    { scope: 'user', endpoint: 'api', vary: 'x-tenant', fixed: 'x-user' },
    { scope: 'tenant', endpoint: 'api', vary: 'x-user', fixed: 'x-tenant' },
    { scope: 'auth_ip', endpoint: 'auth', vary: 'x-user', fixed: 'x-ip' },
    { scope: 'webhook_tenant', endpoint: 'webhook', vary: 'x-user', fixed: 'x-tenant' },
    { scope: 'bot_user', endpoint: 'bot', vary: 'x-tenant', fixed: 'x-user' },
  ] as const;

  for (const s of scopes)
    for (const tier of TIERS)
      it(`${s.scope} ${tier}: exactly ${RATE_LIMITS[s.scope][tier]}/min pass, the next gets 429`, async () => {
        const f = app(new RedisRateLimitStore(redis));
        const limit = RATE_LIMITS[s.scope][tier];
        const fixedId = uniq(s.scope);
        const headers = () => ({
          'x-endpoint': s.endpoint,
          'x-tier': tier,
          [s.fixed]: fixedId,
          [s.vary]: uniq('v'), // the other scope never binds
        });
        await awayFromBoundary();
        const ok = await burst(f, limit, headers);
        expect(ok.filter((c) => c !== 200)).toEqual([]);
        const refused = await f.inject({ method: 'GET', url: '/r', headers: headers() });
        expect(refused.statusCode).toBe(429);
        expect(refused.headers['content-type']).toMatch(/^application\/problem\+json(;|$)/);
        expect(Number(refused.headers['retry-after'])).toBeGreaterThanOrEqual(1);
        expect(Number(refused.headers['retry-after'])).toBeLessThanOrEqual(120);
        expect(refused.headers['ratelimit-policy']).toBe(`"${s.scope}";q=${limit};w=60`);
        expect(refused.json()).toMatchObject({ status: 429, code: 'RATE_LIMIT_EXCEEDED' });
        await f.close();
      }, 120_000);

  it('limits are isolated per tenant and per user', async () => {
    const f = app(new RedisRateLimitStore(redis));
    const [a, b] = [uniq('tA'), uniq('tB')];
    await awayFromBoundary();
    await burst(f, 600, () => ({ 'x-tenant': a, 'x-user': uniq('u') }));
    const blocked = await f.inject({ method: 'GET', url: '/r', headers: { 'x-tenant': a } });
    const other = await f.inject({ method: 'GET', url: '/r', headers: { 'x-tenant': b } });
    expect([blocked.statusCode, other.statusCode]).toEqual([429, 200]);
    await f.close();
  });

  it('health probes are never limited', async () => {
    const f = app(new RedisRateLimitStore(redis));
    const r = await Promise.all(
      Array.from({ length: 50 }, () => f.inject({ method: 'GET', url: '/healthz' })),
    );
    expect(r.every((x) => x.statusCode === 200)).toBe(true);
    await f.close();
  });
});

describe('LLD-R0-TEST-025 sliding window and Retry-After', () => {
  it('refuses past the limit, then admits again once Retry-After has elapsed', async () => {
    const store = new RedisRateLimitStore(redis);
    const key = `rl:test:${uniq('w')}`;
    for (let i = 0; i < 3; i++) expect((await store.hit(key, 3, 1_000)).allowed).toBe(true);
    const refused = await store.hit(key, 3, 1_000);
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterMs).toBeGreaterThan(0);
    expect(refused.retryAfterMs).toBeLessThanOrEqual(2_000);
    await new Promise((r) => setTimeout(r, refused.retryAfterMs + 50));
    expect((await store.hit(key, 3, 1_000)).allowed).toBe(true);
  });
});

describe('LLD-R0-TEST-025 bulk and export concurrency [BP §11.2]', () => {
  it('FREE admits 1 concurrent bulk request per tenant; the slot frees on response', async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const f = app(new RedisRateLimitStore(redis), gate);
    const tenant = uniq('bulk');
    const h = { 'x-endpoint': 'bulk', 'x-tier': 'FREE', 'x-tenant': tenant };
    const first = f.inject({
      method: 'POST',
      url: '/bulk',
      headers: { ...h, 'x-user': uniq('u') },
    });
    await new Promise((r) => setTimeout(r, 100));
    const second = await f.inject({
      method: 'POST',
      url: '/bulk',
      headers: { ...h, 'x-user': uniq('u') },
    });
    expect(second.statusCode).toBe(429);
    expect(second.json()).toMatchObject({ code: 'RATE_LIMIT_EXCEEDED' });
    open();
    expect((await first).statusCode).toBe(200);
    const third = await f.inject({
      method: 'POST',
      url: '/bulk',
      headers: { ...h, 'x-user': uniq('u') },
    });
    expect(third.statusCode).toBe(200);
    await f.close();
  });

  it('a lease that is never released expires', async () => {
    const store = new RedisRateLimitStore(redis);
    const key = `rl:bulk_tenant:${uniq('lease')}`;
    expect(await store.acquire(key, 1, 200, 'a')).toBe(true);
    expect(await store.acquire(key, 1, 200, 'b')).toBe(false);
    await new Promise((r) => setTimeout(r, 300));
    expect(await store.acquire(key, 1, 200, 'c')).toBe(true);
  });
});

describe('LLD-R0-TEST-025 redis-cache unavailable [BP §11.2, R0 LLD §14.3]', () => {
  let down: Redis;
  let f: FastifyInstance;
  beforeAll(() => {
    down = new Redis({
      host: '127.0.0.1',
      port: 1,
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      retryStrategy: () => null,
    });
    f = app(new RedisRateLimitStore(down));
  });
  afterAll(async () => {
    await f.close();
    down.disconnect();
  });

  it('reads degrade open', async () => {
    const r = await f.inject({
      method: 'GET',
      url: '/r',
      headers: { 'x-user': 'u', 'x-tenant': 't' },
    });
    expect(r.statusCode).toBe(200);
  });

  it('[DERIVED CONF-IMPL-R0-02] non-auth writes degrade open', async () => {
    const r = await f.inject({
      method: 'POST',
      url: '/r',
      headers: { 'x-user': 'u', 'x-tenant': 't' },
    });
    expect(r.statusCode).toBe(200);
  });

  it('auth endpoints fail closed: 503 SYSTEM_TIMEOUT with Retry-After', async () => {
    for (const method of ['GET', 'POST'] as const) {
      const r = await f.inject({
        method,
        url: '/r',
        headers: { 'x-endpoint': 'auth', 'x-ip': '203.0.113.9' },
      });
      expect(r.statusCode).toBe(503);
      expect(r.headers['retry-after']).toBe('1');
      expect(r.json()).toMatchObject({ code: 'SYSTEM_TIMEOUT', status: 503 });
      expect(r.body).not.toMatch(/ECONNREFUSED|ioredis|stack|127\.0\.0\.1/);
    }
  });
});
