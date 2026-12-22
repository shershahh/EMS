// Control relay (JOB-003 `eventing.relay.control`) — R0 LLD §9.2, §5.4.7 "Kill-switch protocol".
// Same contract as the tenant relay (claim tx → publish without a transaction → ack tx; only the head
// row of each aggregate is claimable, so per-aggregate order = seq order) over `control.outbox_events`,
// run as `control_rw` (no RLS in `control`, LLD-R0-ADR-002).
//
// [DERIVED, CONF-IMPL-R0-13]
//   * `control.outbox_events` has no correlation/causation columns: the relayed event carries
//     `correlationId = "control-<row id>"` and `causationId = null`;
//   * the consumer list comes from the frozen in-process catalog (`@ems/contracts`), not `ref.event_registry`
//     (control_rw has no grant on `ref`); the migration-0014 seed is generated from the same catalog;
//   * `beforePublish` runs for every row before its jobs are enqueued — the control plane uses it to
//     republish the kill-switch SET + PUBLISH ("the control relay also republishes", §5.4.7). A failing
//     hook is a failed publication (retried, then dead), never a silent skip;
//   * a row without `tenant_id` cannot get a tenant-bound envelope: failed publication.
import { findEvent } from '@ems/contracts';
import { mintEnvelope, type EnvelopeKeyring } from '@ems/kernel';

import { MAX_ATTEMPTS, backoffDelayMs, jobIdFor, queueForJob } from '../domain/policy.js';
import type { QueuePublisher } from '../ports/index.js';

export const CONTROL_RELAY_ACTOR_ID = 'system:control-relay';
const CLAIM_LIMIT = 100;
const LEASE_SECONDS = 30;
const MAX_BATCHES = 10;
const MAX_LOOP_MS = 2_000;

export interface ControlRelayTx {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): PromiseLike<{ rows: R[] }>;
}
export type ControlRelayTxRunner = <T>(fn: (tx: ControlRelayTx) => Promise<T>) => Promise<T>;

export interface ControlOutboxRow {
  readonly id: string;
  readonly tenant_id: string | null;
  readonly aggregate_type: string;
  readonly aggregate_id: string;
  readonly seq: string | number;
  readonly event_type: string;
  readonly event_version: number;
  readonly payload: unknown;
  readonly created_at: Date | string;
  readonly attempts: number;
}

export interface ControlRelayedEvent {
  readonly id: string;
  readonly tenantId: string;
  readonly eventType: string;
  readonly eventVersion: number;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly seq: number;
  readonly payload: unknown;
  readonly correlationId: string;
  readonly causationId: null;
  readonly createdAt: string;
}

export interface ControlRelayDeps {
  readonly tx: ControlRelayTxRunner;
  readonly queue: QueuePublisher;
  readonly keyring: EnvelopeKeyring;
  readonly workerId: string;
  readonly beforePublish?: (event: ControlRelayedEvent) => Promise<void>;
  readonly now?: () => number;
  readonly onDead?: (row: { id: string; error: string }) => void;
}

export interface ControlRelayResult {
  readonly published: number;
  readonly failed: number;
  readonly dead: number;
  readonly batches: number;
}

export function toControlRelayedEvent(row: ControlOutboxRow): ControlRelayedEvent {
  if (row.tenant_id === null) throw new Error('control outbox row has no tenant_id');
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
    correlationId: `control-${row.id}`,
    causationId: null,
    createdAt: created.toISOString(),
  };
}

/** One JOB-003 run (scheduled every 1 s; concurrency 1, advisory lock as a second guard). */
export async function relayControl(deps: ControlRelayDeps): Promise<ControlRelayResult> {
  const now = deps.now ?? Date.now;
  const started = now();
  let published = 0;
  let failed = 0;
  let dead = 0;
  let batches = 0;

  while (batches < MAX_BATCHES && now() - started < MAX_LOOP_MS) {
    const rows = await deps.tx(async (tx) => {
      const lock = await tx.query<{ ok: boolean }>(
        `SELECT pg_try_advisory_xact_lock(hashtextextended('control:outbox', 0)) AS ok`,
      );
      if (!lock.rows[0]?.ok) return [];
      return (
        await tx.query<ControlOutboxRow>(
          `WITH heads AS (
             SELECT DISTINCT ON (aggregate_type, aggregate_id) id, lease_until
               FROM control.outbox_events
              WHERE published_at IS NULL AND dead_at IS NULL
              ORDER BY aggregate_type, aggregate_id, seq
              LIMIT $1)
           UPDATE control.outbox_events o
              SET lease_until = now() + make_interval(secs => $2), lease_owner = $3
             FROM heads h
            WHERE o.id = h.id AND (h.lease_until IS NULL OR h.lease_until < now())
           RETURNING o.id, o.tenant_id, o.aggregate_type, o.aggregate_id, o.seq, o.event_type,
                     o.event_version, o.payload, o.created_at, o.attempts`,
          [CLAIM_LIMIT, LEASE_SECONDS, deps.workerId],
        )
      ).rows;
    });
    if (rows.length === 0) break;
    batches += 1;

    const ok: { id: string; envelopes: Record<string, unknown> }[] = [];
    const bad: { id: string; attempts: number; error: string }[] = [];
    for (const row of rows) {
      try {
        const def = findEvent(row.event_type, row.event_version);
        if (!def)
          throw new Error(`event ${row.event_type} v${String(row.event_version)} not in catalog`);
        const event = toControlRelayedEvent(row);
        await deps.beforePublish?.(event);
        const envelopes: Record<string, unknown> = {};
        for (const consumer of def.consumers) {
          const envelope = mintEnvelope(deps.keyring, {
            tenantId: event.tenantId,
            actorId: CONTROL_RELAY_ACTOR_ID,
            actorType: 'SYSTEM',
            jobName: consumer,
            payload: event,
            nowSeconds: Math.floor(now() / 1000),
          });
          await deps.queue.add(
            queueForJob(consumer),
            consumer,
            { event, envelope },
            { jobId: jobIdFor(consumer, row.id), attempts: MAX_ATTEMPTS },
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

    await deps.tx(async (tx) => {
      for (const o of ok)
        await tx.query(
          `UPDATE control.outbox_events
              SET published_at = now(), lease_until = NULL, lease_owner = NULL, signed_envelope = $2::jsonb
            WHERE id = $1 AND published_at IS NULL`,
          [o.id, JSON.stringify(o.envelopes)],
        );
      for (const b of bad) {
        const delaySec = backoffDelayMs(Math.min(b.attempts + 1, MAX_ATTEMPTS)) / 1000;
        await tx.query(
          `UPDATE control.outbox_events
              SET attempts = attempts + 1, last_error = $2,
                  lease_until = now() + make_interval(secs => $3),
                  dead_at = CASE WHEN attempts + 1 >= $4 THEN now() END
            WHERE id = $1 AND published_at IS NULL`,
          [b.id, b.error, delaySec, MAX_ATTEMPTS],
        );
      }
    });
    published += ok.length;
    failed += bad.length;
    for (const b of bad)
      if (b.attempts + 1 >= MAX_ATTEMPTS) {
        dead += 1;
        deps.onDead?.({ id: b.id, error: b.error });
      }
  }
  return { published, failed, dead, batches };
}
