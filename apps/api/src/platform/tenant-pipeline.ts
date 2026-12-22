// Tenant request pipeline (R0 LLD §7 / §13, D-delegated "Rules that follow"):
//   1. Fastify preHandler hook `TenantAuthHook`: JWT verify + ACTIVE account -> TenantContext -> TenantGuard
//      (capability by method: GET/HEAD -> SIGN_IN_READ, others -> WRITE). The principal is stored on the request.
//   2. Fastify preHandler hook `installRateLimit` (registered right after, see app.ts).
//   3. Nest route guard `AuthorizationGuard` (`@RequirePermission`, per controller `@UseGuards`).
//   4. Nest global interceptor `TenantPipelineInterceptor`: EntitlementGuard (`@RequireFeature`) -> idempotency.
// [CONF-IMPL candidate] the rate limiter runs before AuthorizationGuard/EntitlementGuard (a Fastify hook cannot be
// ordered after Nest guards), so refused requests are counted too. That is the stricter reading of §14.1.
// Routes that authenticate themselves (identity, SCIM, webhooks, platform operator, health) are excluded by path.
import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { type Observable, firstValueFrom, from } from 'rxjs';

import type { RequestPrincipalAccessor } from '@ems/authz';
import type { EntitlementGuard } from '@ems/config';
import type { TenantGuard } from '@ems/control-plane';
import { bearerToken, type RequestPrincipal, type SessionService } from '@ems/identity';
import { problemHeaders, toProblem, type TenantContext } from '@ems/kernel';
import { currentRequestContext, type Logger } from '@ems/observability';

import { sendProblem, toCatalogError } from '../http/problem-filter.js';
import { captureResponseHeaders } from '../http/idempotency/capture-headers.js';
import { type CapturedResponse, type IdempotencyService } from '../http/idempotency/idempotency.js';
import type { RateLimitTarget } from '../http/rate-limit/policy.js';

const kPrincipal = Symbol.for('ems.request.principal');
type WithPrincipal = FastifyRequest & { [kPrincipal]?: RequestPrincipal };

export const principalOf = (req: unknown): RequestPrincipal | undefined =>
  (req as WithPrincipal)[kPrincipal];

/** `RequestPrincipalAccessor` for authz / org / config / workflow / notification / storage controllers. */
export const requestPrincipalAccessor: RequestPrincipalAccessor = {
  contextOf: (req: unknown): TenantContext | undefined => principalOf(req)?.ctx,
  authenticationOf: (req: unknown) => {
    const p = principalOf(req);
    return p ? { authTime: p.authTime, amr: p.amr } : {};
  },
};

/** Paths that authenticate themselves or are public: the tenant hook never touches them. */
const SELF_AUTHENTICATED =
  /^(?:\/healthz|\/readyz|\/scim\/|\/api\/v1\/(?:auth|me|webhooks|platform)(?:[/?]|$))/;

export const isTenantRoute = (url: string): boolean =>
  url.startsWith('/api/v1/') && !SELF_AUTHENTICATED.test(url);

export interface TenantAuthDeps {
  readonly sessions: Pick<SessionService, 'resolvePrincipal'>;
  readonly guard: Pick<TenantGuard, 'check'>;
  readonly newCorrelationId: () => string;
  readonly logger: Logger;
}

/** Registers the JWT -> TenantContext -> TenantGuard hook. Must be registered BEFORE the rate-limit hook. */
export function installTenantAuth(fastify: FastifyInstance, d: TenantAuthDeps): void {
  fastify.addHook('preHandler', async (request, reply) => {
    if (!isTenantRoute(request.url)) return;
    try {
      const principal = await d.sessions.resolvePrincipal(
        bearerToken(request.headers.authorization),
        d.newCorrelationId(),
      );
      const read = request.method === 'GET' || request.method === 'HEAD';
      await d.guard.check(principal.ctx, {
        capability: read ? 'SIGN_IN_READ' : 'WRITE',
        access: read ? 'read' : 'write',
      });
      (request as WithPrincipal)[kPrincipal] = principal;
    } catch (e) {
      return sendProblem(request, reply, e, d.logger);
    }
    return undefined;
  });
}

/** Rate-limit classification for tenant routes (plan tier defaults to STANDARD until tenant plan is read, R0). */
export function classifyTenantRequest(request: FastifyRequest): RateLimitTarget | undefined {
  if (request.url === '/healthz' || request.url === '/readyz') return undefined;
  const p = principalOf(request);
  if (p)
    return {
      endpoint: 'api',
      tier: 'STANDARD',
      tenantId: p.ctx.tenantId,
      userId: p.userId,
      ip: request.ip,
    };
  if (/^\/api\/v1\/(?:auth|webhooks)(?:[/?]|$)/.test(request.url))
    return {
      endpoint: request.url.includes('/webhooks') ? 'webhook' : 'auth',
      tier: 'STANDARD',
      ip: request.ip,
    };
  // [DERIVED, D-33] Platform-operator routes authenticate inside PlatformController (no tenant principal), so
  // they used to match no scope (unlimited). Limit them per client IP under the 'user' scope (STANDARD 120/min).
  if (/^\/api\/v1\/platform(?:[/?]|$)/.test(request.url))
    return { endpoint: 'api', tier: 'STANDARD', userId: `ip:${request.ip}`, ip: request.ip };
  return { endpoint: 'api', tier: 'STANDARD', ip: request.ip };
}

export interface PipelineInterceptorDeps {
  readonly entitlementGuard: Pick<EntitlementGuard, 'canActivate'>;
  /** One lightweight service per request URL (the stored problem body carries the request `instance`). */
  readonly idempotencyFor: (url: string) => Pick<IdempotencyService, 'execute'>;
}

/** Renders a thrown error exactly as the response filter does (stored and replayed by the idempotency service). */
export function renderProblemResponse(
  url: string,
  onServerError?: (e: unknown, code: string) => void,
): (e: unknown) => CapturedResponse {
  return (e) => {
    const error = toCatalogError(e);
    const doc = toProblem(error, {
      instance: url,
      correlationId: currentRequestContext()?.correlation_id ?? '',
    });
    // the idempotency service renders problems itself: a 5xx must still reach the masking logger
    if (doc.status >= 500) onServerError?.(e, doc.code);
    return {
      status: doc.status,
      headers: { ...(problemHeaders(error) as Record<string, string>) },
      body: Buffer.from(JSON.stringify(doc)),
    };
  };
}

@Injectable()
export class TenantPipelineInterceptor implements NestInterceptor {
  constructor(private readonly d: PipelineInterceptorDeps) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const http = context.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const principal = principalOf(request);
    if (!principal) return next.handle(); // self-authenticated or public route
    return from(this.run(context, request, http.getResponse<FastifyReply>(), principal, next));
  }

  private async run(
    context: ExecutionContext,
    request: FastifyRequest,
    reply: FastifyReply,
    principal: RequestPrincipal,
    next: CallHandler,
  ): Promise<unknown> {
    await this.d.entitlementGuard.canActivate(context);
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    const handle = (): Promise<unknown> =>
      firstValueFrom(next.handle(), { defaultValue: undefined });
    if (!mutating) return handle();

    let captured = false;
    const res = await this.d.idempotencyFor(request.url).execute(
      {
        scope: { context: principal.ctx, actorId: principal.ctx.actor.id },
        method: request.method,
        route: request.routeOptions.url ?? request.url,
        headers: request.headers,
        body: request.body,
      },
      async () => {
        const value = await handle();
        captured = true;
        return {
          status: reply.statusCode,
          headers: captureResponseHeaders(reply.getHeaders()),
          body: Buffer.from(JSON.stringify(value ?? null)),
        };
      },
    );
    // First execution of a handler that returned normally: hand back the live value's JSON unchanged.
    if (captured && res.status < 400) return JSON.parse(res.body.toString('utf8')) as unknown;
    void reply.status(res.status);
    if (res.status >= 400) void reply.header('content-type', 'application/problem+json');
    for (const [k, v] of Object.entries(res.headers)) void reply.header(k, v);
    return JSON.parse(res.body.toString('utf8')) as unknown;
  }
}
