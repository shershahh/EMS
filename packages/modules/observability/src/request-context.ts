// Per-request telemetry context (R0 LLD §14.1: logs and spans carry `tenant_id`, `request_id`,
// `actor_id`; REQ-R0-053). One AsyncLocalStorage store per request, read by the logger mixin and
// mirrored onto the active span.
//
// S00 scope: `request_id` / `correlation_id` are set at the HTTP edge. `tenant_id` and `actor_id` are
// bound later in the request by the S01 TenantContextResolver through `bindIdentity`; until then they
// are absent, never guessed. `actor_id` is an opaque id, never PII ([BP] §11.5).
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

import { ROOT_CONTEXT, context, trace } from '@opentelemetry/api';

export interface RequestContext {
  readonly request_id: string;
  readonly correlation_id: string;
  tenant_id?: string;
  actor_id?: string;
}

export const TELEMETRY_ATTR = {
  requestId: 'request_id',
  correlationId: 'correlation_id',
  tenantId: 'tenant_id',
  actorId: 'actor_id',
} as const;

const storage = new AsyncLocalStorage<RequestContext>();

// Inbound correlation ids are echoed into logs, so only a short, plain token is accepted.
const CORRELATION_ID = /^[A-Za-z0-9._-]{1,64}$/;
// Bound identifiers are internal ids (UUIDs); anything else is refused rather than logged.
const OPAQUE_ID = /^[A-Za-z0-9-]{1,64}$/;

export function newRequestContext(inboundCorrelationId?: string): RequestContext {
  const request_id = randomUUID();
  const correlation_id =
    inboundCorrelationId !== undefined && CORRELATION_ID.test(inboundCorrelationId)
      ? inboundCorrelationId
      : request_id;
  return { request_id, correlation_id };
}

export function runWithRequestContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function currentRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

/**
 * Runs `fn` with no request context and no active span. For callbacks that fire from a resource
 * created during some request but unrelated to it (pool error events, timers), so their telemetry
 * is not attributed to a request that already finished.
 */
export function runOutsideRequestContext<T>(fn: () => T): T {
  return storage.exit(() => context.with(ROOT_CONTEXT, fn));
}

/**
 * Binds the verified tenant and actor to the current request (called by the S01 tenant-context
 * resolver after credential verification). Updates the log context and the active span together.
 */
export function bindIdentity(identity: { tenant_id?: string; actor_id?: string }): void {
  const ctx = storage.getStore();
  if (ctx === undefined) throw new Error('bindIdentity called outside a request context');
  const span = trace.getActiveSpan();
  if (identity.tenant_id !== undefined) {
    if (!OPAQUE_ID.test(identity.tenant_id)) throw new Error('tenant_id must be an opaque id');
    ctx.tenant_id = identity.tenant_id;
    span?.setAttribute(TELEMETRY_ATTR.tenantId, identity.tenant_id);
  }
  if (identity.actor_id !== undefined) {
    if (!OPAQUE_ID.test(identity.actor_id)) throw new Error('actor_id must be an opaque id');
    ctx.actor_id = identity.actor_id;
    span?.setAttribute(TELEMETRY_ATTR.actorId, identity.actor_id);
  }
}
