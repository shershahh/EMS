// Wiring helpers for the DLQ operator API: platform audit writer (API-068 "platform W") and the
// `dlq.replay.count` counter (R0 LLD §7.1). The composition root builds PlatformDlqDeps from these.
import { metrics } from '@opentelemetry/api';

import { appendPlatformAudit } from '@ems/audit';
import type { ControlTxRunner } from '@ems/control-plane';

import type { PlatformDlqDeps } from './dlq.controller.js';

/** One `control_rw` transaction per audit row. `reason` is operator-supplied (Class C audit detail); the
 *  job payload is never part of the audit row. */
export function createDlqReplayAuditor(tx: ControlTxRunner): PlatformDlqDeps['auditReplay'] {
  return (e) =>
    tx(async (t) => {
      await appendPlatformAudit(t, {
        actorType: 'PLATFORM_OPERATOR',
        actorId: e.operatorId,
        action: 'platform.dlq.replay',
        targetTenantId: e.result.tenantId || null,
        resourceType: 'dlq_job',
        resourceId: `${e.result.queue}/${e.result.jobId}`,
        detail: {
          queue: e.result.queue,
          jobId: e.result.jobId,
          replayJobId: e.result.replayJobId,
          replayCount: e.result.replayCount,
          reason: e.reason,
          force: e.force,
        },
        correlationId: e.correlationId,
        sourceIp: e.sourceIp,
      });
    });
}

/** R0 LLD §7.1 API-067 metric `dlq.size{queue}`: an observable gauge read at each metrics export.
 *  A Redis failure skips that queue's observation (telemetry must never throw). */
export function registerDlqSizeGauge(
  store: { size(queue: string): Promise<number> },
  queues: readonly string[],
): void {
  const gauge = metrics
    .getMeter('ems.api')
    .createObservableGauge('dlq.size', { description: 'Dead letters held per queue (API-067)' });
  gauge.addCallback(async (r) => {
    await Promise.all(
      queues.map(async (queue) => {
        try {
          r.observe(await store.size(queue), { queue });
        } catch {
          // skip this observation
        }
      }),
    );
  });
}

/** R0 LLD §7.1 API-068 metric `dlq.replay.count`. */
export function createDlqReplayCounter(): PlatformDlqDeps['onReplay'] {
  const counter = metrics
    .getMeter('ems.api')
    .createCounter('dlq.replay.count', { description: 'DLQ replays issued through API-068' });
  return (queue) => counter.add(1, { queue });
}
