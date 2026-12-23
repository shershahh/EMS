// InboxFacade.consume — R0 LLD §9.2 Consumer:
//   verify envelope (HMAC with kid; iat ≤ 24 h; payloadHash; envelope.tenantId == event.tenantId)
//     else permanent failure -> DLQ (EnvelopeInvalidError, never retried)
//   TenantTx: INSERT INTO app.inbox_events (tenant_id, consumer_name, event_id) ON CONFLICT DO NOTHING
//     RETURNING 1; no row -> duplicate, ack without running the handler; else handler(tx, event)
//   commit
// The handler runs in the same TenantTx as the inbox insert, so the "processed" mark and the handler's
// writes commit or roll back together (exactly-once effect on top of at-least-once delivery). Handlers
// do DB-only work; external I/O writes a work row and happens after commit (TenantTx I/O guard).
import { parseConsumerPayload } from '@ems/contracts';
import {
  EnvelopeInvalidError,
  tenantContext,
  uuidv7,
  verifyEnvelope,
  type EnvelopeKeyring,
} from '@ems/kernel';

import type { EventingTenantTx, EventingTx } from '../ports/index.js';

import type { RelayedEvent } from './relay.js';

export interface EventJob {
  readonly data: { readonly event?: RelayedEvent; readonly envelope?: unknown };
}

export interface InboxDeps {
  readonly tenantTx: EventingTenantTx;
  readonly keyring: EnvelopeKeyring;
  readonly now?: () => number;
  readonly newId?: () => string;
}

export type ConsumeOutcome = 'PROCESSED' | 'DUPLICATE';

export class InboxFacade {
  constructor(private readonly deps: InboxDeps) {}

  async consume(
    consumerName: string,
    job: EventJob,
    handler: (tx: EventingTx, event: RelayedEvent) => Promise<void>,
  ): Promise<ConsumeOutcome> {
    const now = this.deps.now ?? Date.now;
    const newId = this.deps.newId ?? uuidv7;
    const event = job.data.event;
    if (event === undefined || event === null) throw new EnvelopeInvalidError('MISSING');

    // 1. Envelope first: nothing about the event is trusted until its signature, hash, tenant and job
    //    name verified. The tenant comes from the event only to be compared with the signed one.
    const envelope = verifyEnvelope(this.deps.keyring, {
      envelope: job.data.envelope,
      payload: event,
      tenantId: event.tenantId,
      jobName: consumerName,
      nowSeconds: Math.floor(now() / 1000),
    });

    // 2. Registry schema, tolerant of unknown fields (§9.1). A payload the registry rejects is a
    //    producer bug: permanent failure, not a retry loop.
    parseConsumerPayload(event.eventType, event.eventVersion, event.payload);

    // 3. Inbox mark + handler in one TenantTx bound to the envelope's tenant.
    const ctx = tenantContext({
      tenantId: envelope.tenantId,
      actor: { type: envelope.actorType, id: envelope.actorId },
      source: 'ENVELOPE',
      correlationId: event.correlationId,
      requestId: newId(),
    });
    return this.deps.tenantTx(ctx, async (tx) => {
      const inserted = await tx.$queryRaw<{ one: number }[]>`
        INSERT INTO app.inbox_events (tenant_id, consumer_name, event_id)
        VALUES (${envelope.tenantId}::uuid, ${consumerName}, ${event.id}::uuid)
        ON CONFLICT DO NOTHING RETURNING 1 AS one`;
      if (inserted.length === 0) return 'DUPLICATE' as const;
      await handler(tx, event);
      return 'PROCESSED' as const;
    });
  }
}
