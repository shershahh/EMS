// Worker metrics named by R0 LLD §14.1 (PA-26) for the signals this process already measures. The OTel SDK is
// started by `main.ts` (`startTelemetry`); before it starts these instruments are no-ops, which is the intended
// behaviour in tests. Signals that need tenant-scoped reads (outbox backlog, audit chain lag, queue lag) are NOT
// emitted yet: tracked as GAP-R0-OBS-01 in Docs/execution/BLOCKERS.md.
import { metrics } from '@opentelemetry/api';

/** `dlq_jobs{queue}` — dead letters per queue, refreshed by the JOB-005 monitor tick. */
export const DLQ_JOBS = 'dlq_jobs';
/** `killswitch_propagation_seconds` — publish -> first delivery of the JOB-017 synthetic probe. */
export const KILLSWITCH_PROPAGATION = 'killswitch_propagation_seconds';

export interface WorkerMetrics {
  setDlqDepth(queue: string, depth: number): void;
  recordKillSwitch(sample: { ok: boolean; latencyMs: number }): void;
}

export function createWorkerMetrics(meter = metrics.getMeter('ems.worker')): WorkerMetrics {
  const depths = new Map<string, number>();
  meter
    .createObservableGauge(DLQ_JOBS, {
      description: 'Dead letters held per queue (JOB-005 monitor)',
    })
    .addCallback((r) => {
      for (const [queue, depth] of depths) r.observe(depth, { queue });
    });
  const propagation = meter.createHistogram(KILLSWITCH_PROPAGATION, {
    unit: 's',
    description: 'Kill-switch propagation latency of the synthetic probe (JOB-017)',
    // 5 s is the SLO (p99 <= 5 s): keep a bucket edge exactly on it.
    advice: {
      explicitBucketBoundaries: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 3, 4, 5, 7.5, 10],
    },
  });
  return {
    setDlqDepth: (queue, depth) => void depths.set(queue, depth),
    // A failed sample's latency equals the probe timeout (fail-closed): recording it keeps the p99 honest.
    recordKillSwitch: (s) =>
      propagation.record(s.latencyMs / 1000, { result: s.ok ? 'ok' : 'timeout' }),
  };
}
