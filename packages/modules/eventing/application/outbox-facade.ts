// OutboxFacade.append — R0 LLD §9.2 Producer:
//   append(tx, {aggregateType, aggregateId, eventType, eventVersion, payload, causationId}): EventId
// Runs inside the business TenantTx. `seq = coalesce(max(seq),0)+1` per (tenant, aggregate) is safe
// because the producer already holds the aggregate row lock (§8.1 order); UNIQUE (tenant, aggregate,
// seq) backs it. The payload is validated against the registry schema (strict) before the insert, so an
// unregistered event or a payload that drifts from the frozen contract can never reach the outbox.
// `event_type` is stored in registry-key form (no `.vN`); the version is its own column (DB-025).
import { parseProducerPayload, findEvent } from '@ems/contracts';
import { uuidv7 } from '@ems/kernel';

import type { EventingTx, WorkSignal } from '../ports/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface OutboxEvent {
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventType: string;
  readonly eventVersion: number;
  readonly payload: unknown;
  readonly causationId?: string;
}

export interface OutboxContext {
  readonly tenantId: string;
  /** Originating request id (§9.1 "correlation = request"). */
  readonly correlationId: string;
}

export type OutboxErrorCode =
  'UNKNOWN_EVENT' | 'INVALID_PAYLOAD' | 'TENANT_MISMATCH' | 'INVALID_REQUEST';

export class OutboxError extends Error {
  constructor(
    readonly code: OutboxErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'OutboxError';
  }
}

export interface OutboxFacadeDeps {
  readonly workSignal: WorkSignal;
  readonly newId?: () => string;
  /** Called when the best-effort work signal fails (delivery then waits for the 30 s sweep). */
  readonly onSignalError?: (e: unknown) => void;
}

export class OutboxFacade {
  private readonly newId: () => string;
  constructor(private readonly deps: OutboxFacadeDeps) {
    this.newId = deps.newId ?? uuidv7;
  }

  async append(tx: EventingTx, ctx: OutboxContext, e: OutboxEvent): Promise<string> {
    if (!UUID.test(ctx.tenantId) || !UUID.test(e.aggregateId))
      throw new OutboxError('INVALID_REQUEST', 'tenantId and aggregateId must be UUIDs');
    if (e.causationId !== undefined && !UUID.test(e.causationId))
      throw new OutboxError('INVALID_REQUEST', 'causationId must be a UUID');
    if (typeof ctx.correlationId !== 'string' || ctx.correlationId === '')
      throw new OutboxError('INVALID_REQUEST', 'correlationId is required');
    if (!findEvent(e.eventType, e.eventVersion))
      throw new OutboxError(
        'UNKNOWN_EVENT',
        `event ${e.eventType} v${String(e.eventVersion)} is not registered`,
      );

    let payload: unknown;
    try {
      payload = parseProducerPayload(e.eventType, e.eventVersion, e.payload);
    } catch (cause) {
      throw new OutboxError(
        'INVALID_PAYLOAD',
        `payload does not match ${e.eventType} v${String(e.eventVersion)}: ${(cause as Error).message}`,
      );
    }
    // The envelope tenant is the transaction's tenant; a payload that names another tenant is a bug
    // (or an attack) in the producer, never a cross-tenant publish.
    const named = (payload as { tenantId?: string }).tenantId;
    if (named !== undefined && named.toLowerCase() !== ctx.tenantId.toLowerCase())
      throw new OutboxError(
        'TENANT_MISMATCH',
        'payload.tenantId differs from the transaction tenant',
      );

    const id = this.newId();
    const json = JSON.stringify(payload);
    await tx.$executeRaw`
      INSERT INTO app.outbox_events
        (tenant_id, id, aggregate_type, aggregate_id, seq, event_type, event_version, payload, correlation_id, causation_id)
      SELECT ${ctx.tenantId}::uuid, ${id}::uuid, ${e.aggregateType}, ${e.aggregateId}::uuid,
             coalesce(max(seq), 0) + 1, ${e.eventType}, ${e.eventVersion}::smallint, ${json}::jsonb,
             ${ctx.correlationId}, ${e.causationId ?? null}::uuid
        FROM app.outbox_events
       WHERE tenant_id = ${ctx.tenantId}::uuid AND aggregate_type = ${e.aggregateType}
         AND aggregate_id = ${e.aggregateId}::uuid`;

    tx.afterCommit(async () => {
      try {
        await this.deps.workSignal.mark(ctx.tenantId);
      } catch (err) {
        this.deps.onSignalError?.(err);
      }
    });
    return id;
  }
}
