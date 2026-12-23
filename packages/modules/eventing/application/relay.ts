// Tenant relay (JOB-001) — R0 LLD §9.2 "Relay job":
//   loop up to 10 batches or 2 s:  claim tx -> publish (no transaction) -> ack tx; stop on an empty batch.
// Only the head row of each aggregate is claimable (lowest unpublished `seq`), and the next row becomes
// the head only after the previous one is published, so per-aggregate publish order equals `seq` order.
// A crash between publish and ack leaves the lease to expire and the row is re-published; BullMQ job-id
// de-duplication and the consumer inbox absorb the duplicate (TEST-062).
//
// [DERIVED, CONF-IMPL-R0-11]
//   * `signed_envelope` (one jsonb column) stores `{ "<consumerJobName>": <envelope> }`: an event with
//     several consumers has one envelope per consumer job (the envelope binds `jobName`);
//   * the consumer list comes from `ref.event_registry.consumers` (§9.1 registry), read in the claim tx;
//   * a row whose registry entry is missing or inactive is a failed publication (retried, then dead),
//     never silently dropped.
import { mintEnvelope, tenantContext, uuidv7, type EnvelopeKeyring } from '@ems/kernel';

import { MAX_ATTEMPTS, backoffDelayMs, jobIdFor, queueForJob } from '../domain/policy.js';
import type { EventingTenantTx, QueuePublisher } from '../ports/index.js';

export const RELAY_ACTOR_ID = 'system:outbox-relay';
const CLAIM_LIMIT = 100;
const LEASE_SECONDS = 30;
const MAX_BATCHES = 10;
const MAX_LOOP_MS = 2_000;

export interface OutboxRow {
  readonly id: string;
  readonly tenant_id: string;
  readonly aggregate_type: string;
  readonly aggregate_id: string;
  readonly seq: string | number;
  readonly event_type: string;
  readonly event_version: number;
  readonly payload: unknown;
  readonly correlation_id: string;
  readonly causation_id: string | null;
  readonly created_at: Date | string;
  readonly attempts: number;
}

/** The job payload consumers receive and the envelope's `payloadHash` covers. */
export interface RelayedEvent {
  readonly id: string;
  readonly tenantId: string;
  readonly eventType: string;
  readonly eventVersion: number;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly seq: number;
  readonly payload: unknown;
  readonly correlationId: string;
  readonly causationId: string | null;
  readonly createdAt: string;
}

export interface RelayDeps {
  readonly tenantTx: EventingTenantTx;
  readonly queue: QueuePublisher;
  readonly keyring: EnvelopeKeyring;
  readonly workerId: string;
  readonly now?: () => number;
  readonly newId?: () => string;
  /** Called per row that exhausted its attempts (dead_at set): feeds the DLQ alert (§9.2, JOB-005). */
  readonly onDead?: (row: { tenantId: string; id: string; error: string }) => void;
}

export interface RelayResult {
  readonly published: number;
  readonly failed: number;
  readonly dead: number;
  readonly batches: number;
}

export function toRelayedEvent(row: OutboxRow): RelayedEvent {
  const created = row.created_at instanceof Date ? row.created_at : new Date(row.created_at);
  return {
    id: row.id,
    tenantId: row.tenant_id,
    eventType: row.event_type,
    eventVersion: row.event_version,
    aggregateType: row.aggregate_type,
    aggregateId: row.aggregate_id,
    seq: Number(row.seq),
    payload: row.payload,
    correlationId: row.correlation_id,
    causationId: row.causation_id,
    createdAt: created.toISOString(),
  };
}

function relayContext(tenantId: string, newId: () => string) {
  return tenantContext({
    tenantId,
    actor: { type: 'SYSTEM', id: RELAY_ACTOR_ID },
    source: 'SCHEDULER',
    correlationId: `relay-${newId()}`,
    requestId: newId(),
  });
}

/** Runs the relay for one tenant (JOB-001). */
export async function relayTenant(deps: RelayDeps, tenantId: string): Promise<RelayResult> {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? uuidv7;
  const started = now();
  let published = 0;
  let failed = 0;
  let dead = 0;
  let batches = 0;

  while (batches < MAX_BATCHES && now() - started < MAX_LOOP_MS) {
    // ---- claim tx ------------------------------------------------------------------------------
    const claim = await deps.tenantTx(relayContext(tenantId, newId), async (tx) => {
      const lock = await tx.$queryRaw<{ ok: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${tenantId}::text || ':outbox', 0)) AS ok`;
      if (!lock[0]?.ok) return null; // another relay is active for this tenant
      const rows = await tx.$queryRaw<OutboxRow[]>`
        WITH heads AS (
          SELECT DISTINCT ON (aggregate_type, aggregate_id) id, lease_until
            FROM app.outbox_events
           WHERE published_at IS NULL AND dead_at IS NULL
           ORDER BY aggregate_type, aggregate_id, seq
           LIMIT ${CLAIM_LIMIT})
        UPDATE app.outbox_events o
           SET lease_until = now() + make_interval(secs => ${LEASE_SECONDS}), lease_owner = ${deps.workerId}
          FROM heads h
         WHERE o.tenant_id = app.current_tenant() AND o.id = h.id
           AND (h.lease_until IS NULL OR h.lease_until < now())
        RETURNING o.id, o.tenant_id, o.aggregate_type, o.aggregate_id, o.seq, o.event_type, o.event_version,
                  o.payload, o.correlation_id, o.causation_id, o.created_at, o.attempts`;
      if (rows.length === 0) return { rows, registry: new Map<string, readonly string[]>() };
      const reg = await tx.$queryRaw<
        { event_type: string; event_version: number; consumers: string[] }[]
      >`
        SELECT event_type, event_version, consumers FROM ref.event_registry WHERE status = 'ACTIVE'`;
      return {
        rows,
        registry: new Map(
          reg.map((r) => [`${r.event_type}@${String(r.event_version)}`, r.consumers] as const),
        ),
      };
    });
    if (claim === null || claim.rows.length === 0) break;
    batches += 1;

    // ---- publish (no transaction) --------------------------------------------------------------
    const ok: { id: string; envelopes: Record<string, unknown> }[] = [];
    const bad: { id: string; attempts: number; error: string }[] = [];
    for (const row of claim.rows) {
      try {
        const consumers = claim.registry.get(`${row.event_type}@${String(row.event_version)}`);
        if (consumers === undefined)
          throw new Error(`event ${row.event_type} v${String(row.event_version)} not in registry`);
        const event = toRelayedEvent(row);
        const envelopes: Record<string, unknown> = {};
        for (const consumer of consumers) {
          const envelope = mintEnvelope(deps.keyring, {
            tenantId,
            actorId: RELAY_ACTOR_ID,
            actorType: 'SYSTEM',
            jobName: consumer,
            payload: event,
            nowSeconds: Math.floor(now() / 1000),
          });
          await deps.queue.add(
            queueForJob(consumer),
            consumer,
            { event, envelope },
            {
              jobId: jobIdFor(consumer, row.id),
              attempts: MAX_ATTEMPTS,
            },
          );
          envelopes[consumer] = envelope;
        }
        ok.push({ id: row.id, envelopes });
      } catch (e) {
        bad.push({
          id: row.id,
          attempts: row.attempts,
          error: String((e as Error).message).slice(0, 500),
        });
      }
    }

    // ---- ack tx --------------------------------------------------------------------------------
    await deps.tenantTx(relayContext(tenantId, newId), async (tx) => {
      for (const o of ok) {
        const env = JSON.stringify(o.envelopes);
        await tx.$executeRaw`
          UPDATE app.outbox_events
             SET published_at = now(), lease_until = NULL, lease_owner = NULL, signed_envelope = ${env}::jsonb
           WHERE tenant_id = app.current_tenant() AND id = ${o.id}::uuid AND published_at IS NULL`;
      }
      for (const b of bad) {
        const next = b.attempts + 1;
        const delaySec = backoffDelayMs(Math.min(next, MAX_ATTEMPTS)) / 1000;
        await tx.$executeRaw`
          UPDATE app.outbox_events
             SET attempts = attempts + 1, last_error = ${b.error},
                 lease_until = now() + make_interval(secs => ${delaySec}),
                 dead_at = CASE WHEN attempts + 1 >= ${MAX_ATTEMPTS} THEN now() END
           WHERE tenant_id = app.current_tenant() AND id = ${b.id}::uuid AND published_at IS NULL`;
      }
    });
    published += ok.length;
    failed += bad.length;
    for (const b of bad) {
      if (b.attempts + 1 >= MAX_ATTEMPTS) {
        dead += 1;
        deps.onDead?.({ tenantId, id: b.id, error: b.error });
      }
    }
  }
  return { published, failed, dead, batches };
}
