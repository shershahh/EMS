// TenantContext value object — R0 LLD §5.4.1 (LLD-R0-DOM-001):
//   TenantContext {tenantId, actor: {type: USER|SYSTEM|PLATFORM_OPERATOR|SCIM|WEBHOOK, id},
//                  source: JWT|ENVELOPE|WEBHOOK_MAPPING|CREDENTIAL_MAPPING|SCHEDULER, correlationId, requestId}
// Invariant: the tenant id never comes from client input — callers build a context only from a
// verified credential source (LLD-R0-ADR-005); this module validates shape, not provenance.
import { isUuidV7 } from '../uuidv7/index.js';

export const ACTOR_TYPES = ['USER', 'SYSTEM', 'PLATFORM_OPERATOR', 'SCIM', 'WEBHOOK'] as const;
export const CONTEXT_SOURCES = [
  'JWT',
  'ENVELOPE',
  'WEBHOOK_MAPPING',
  'CREDENTIAL_MAPPING',
  'SCHEDULER',
] as const;

export type ActorType = (typeof ACTOR_TYPES)[number];
export type ContextSource = (typeof CONTEXT_SOURCES)[number];

/** UUIDv7 tenant id (validated). */
export type TenantId = string & { readonly __brand: 'TenantId' };

export interface TenantContext {
  readonly tenantId: TenantId;
  readonly actor: { readonly type: ActorType; readonly id: string };
  readonly source: ContextSource;
  readonly correlationId: string;
  readonly requestId: string;
}

export class InvalidTenantContextError extends TypeError {
  constructor(reason: string) {
    super(`invalid tenant context: ${reason}`);
    this.name = 'InvalidTenantContextError';
  }
}

/** Validates and brands a tenant id: canonical lowercase UUIDv7 only. */
export function toTenantId(value: unknown): TenantId {
  if (!isUuidV7(value)) throw new InvalidTenantContextError('tenantId must be a UUIDv7');
  return value as TenantId;
}

/** Throws unless `ctx` is a complete, well-formed TenantContext. Runs before any binding. */
export function assertTenantContext(ctx: unknown): asserts ctx is TenantContext {
  if (typeof ctx !== 'object' || ctx === null) throw new InvalidTenantContextError('not an object');
  const c = ctx as Partial<Record<keyof TenantContext, unknown>>;
  toTenantId(c.tenantId);
  const actor = c.actor as { type?: unknown; id?: unknown } | undefined;
  if (typeof actor !== 'object' || actor === null)
    throw new InvalidTenantContextError('actor missing');
  if (!ACTOR_TYPES.includes(actor.type as ActorType))
    throw new InvalidTenantContextError('actor.type invalid');
  if (typeof actor.id !== 'string' || actor.id.length === 0)
    throw new InvalidTenantContextError('actor.id missing');
  if (!CONTEXT_SOURCES.includes(c.source as ContextSource))
    throw new InvalidTenantContextError('source invalid');
  for (const k of ['correlationId', 'requestId'] as const)
    if (typeof c[k] !== 'string' || (c[k] as string).length === 0)
      throw new InvalidTenantContextError(`${k} missing`);
}

/** Builds a validated, frozen TenantContext. */
export function tenantContext(input: {
  tenantId: string;
  actor: { type: ActorType; id: string };
  source: ContextSource;
  correlationId: string;
  requestId: string;
}): TenantContext {
  const ctx = {
    tenantId: input.tenantId,
    actor: Object.freeze({ type: input.actor.type, id: input.actor.id }),
    source: input.source,
    correlationId: input.correlationId,
    requestId: input.requestId,
  };
  assertTenantContext(ctx);
  return Object.freeze(ctx);
}
