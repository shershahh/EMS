// Rate limiter at the HTTP edge (R0 LLD §4.2 request flow: … TenantGuard → rate limiter →
// @RequireFeature …) [BP §11.2]. A Fastify preHandler: the per-route classifier supplies the
// endpoint class, tier and identifiers (S07 wires it to the verified JWT / TenantContext; until then
// callers pass their own classifier). Refusal = 429 RATE_LIMIT_EXCEEDED (RFC 9457) with Retry-After
// and RateLimit-Policy / RateLimit headers (R0 LLD §7.1 common response headers).
// redis-cache unavailable: reads (and, [DERIVED] CONF-IMPL-R0-02, non-auth writes) pass; auth
// endpoints fail closed with 503 SYSTEM_TIMEOUT + Retry-After (R0 LLD §14.3; precedent: the same code
// for an unavailable internal dependency, PostgreSQL primary down).
import { randomUUID } from 'node:crypto';

import { metrics } from '@opentelemetry/api';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { ProblemError, problemHeaders, toProblem } from '@ems/kernel';
import { currentRequestContext } from '@ems/observability';

import {
  BULK_CONCURRENCY,
  RATE_WINDOW_MS,
  failsClosedWhenUnavailable,
  windowChecks,
  type RateLimitTarget,
} from './policy.js';
import { rateKey, type RateLimitStore } from './redis-store.js';

/** R0 LLD §14.1 metric key name. */
export const RATE_LIMITED_TOTAL = 'rate_limited_total';

export interface RateLimitOptions {
  readonly store: RateLimitStore;
  /** `undefined` = route not rate limited (health probes). */
  readonly classify: (request: FastifyRequest) => RateLimitTarget | undefined;
  /** Bulk/export lease; a holder that never answers frees its slot after this. Default 5 min. */
  readonly bulkLeaseMs?: number;
  readonly onStoreError?: (error: unknown) => void;
}

const kLease = Symbol('ems.rateLimit.lease');
type WithLease = FastifyRequest & { [kLease]?: { key: string; token: string } };

export function installRateLimit(fastify: FastifyInstance, opts: RateLimitOptions): void {
  const limited = metrics
    .getMeter('ems.api')
    .createCounter(RATE_LIMITED_TOTAL, { description: 'Requests refused by the rate limiter' });
  const leaseMs = opts.bulkLeaseMs ?? 300_000;

  const send = (request: FastifyRequest, reply: FastifyReply, error: ProblemError) => {
    const doc = toProblem(error, {
      instance: request.url,
      correlationId: currentRequestContext()?.correlation_id ?? '',
    });
    return reply.code(doc.status).headers(problemHeaders(error)).send(JSON.stringify(doc));
  };

  fastify.addHook('preHandler', async (request, reply) => {
    const target = opts.classify(request);
    if (target === undefined) return;
    try {
      for (const check of windowChecks(target)) {
        const r = await opts.store.hit(rateKey(check.scope, check.id), check.limit, RATE_WINDOW_MS);
        void reply.header('ratelimit-policy', `"${check.scope}";q=${check.limit};w=60`);
        if (!r.allowed) {
          limited.add(1, { scope: check.scope });
          const seconds = Math.max(1, Math.ceil(r.retryAfterMs / 1000));
          void reply.header('ratelimit', `"${check.scope}";r=0;t=${seconds}`);
          return send(
            request,
            reply,
            new ProblemError('RATE_LIMIT_EXCEEDED', { retryAfterSeconds: seconds }),
          );
        }
        void reply.header('ratelimit', `"${check.scope}";r=${r.remaining}`);
      }
      if (target.endpoint === 'bulk' && target.tenantId) {
        const key = rateKey('bulk_tenant', target.tenantId);
        const token = randomUUID();
        if (!(await opts.store.acquire(key, BULK_CONCURRENCY[target.tier], leaseMs, token))) {
          limited.add(1, { scope: 'bulk_tenant' });
          return send(
            request,
            reply,
            new ProblemError('RATE_LIMIT_EXCEEDED', {
              detail: 'Too many concurrent bulk or export requests',
              retryAfterSeconds: 1,
            }),
          );
        }
        (request as WithLease)[kLease] = { key, token };
      }
    } catch (error) {
      opts.onStoreError?.(error);
      if (failsClosedWhenUnavailable(target.endpoint)) {
        limited.add(1, { scope: 'unavailable' });
        return send(
          request,
          reply,
          new ProblemError('SYSTEM_TIMEOUT', {
            detail: 'Rate limiting is temporarily unavailable',
            retryAfterSeconds: 1,
            cause: error,
          }),
        );
      }
      // reads, and non-auth writes ([DERIVED] CONF-IMPL-R0-02): degrade open
    }
  });

  const releaseLease = async (request: FastifyRequest) => {
    const lease = (request as WithLease)[kLease];
    if (lease === undefined) return;
    delete (request as WithLease)[kLease];
    try {
      await opts.store.release(lease.key, lease.token);
    } catch (error) {
      opts.onStoreError?.(error); // the lease expires on its own
    }
  };
  fastify.addHook('onResponse', releaseLease);
  fastify.addHook('onRequestAbort', releaseLease);
}
