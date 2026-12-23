// JOB-017 control.killswitch.probe (R0 LLD §9.2 catalog, §14.1 "Synthetic probe"): platform singleton, 10 s
// cadence [ASSUMPTION in LLD]. Like the other platform jobs (CONF-IMPL-R0-13) it is an in-process,
// overlap-guarded loop: it has no tenant to bind a §9.1 envelope to (the probe tenant owns no data).
import {
  KILLSWITCH_SLO_MS,
  KillSwitchProbe,
  type KillSwitchProbeSample,
  type TenantStatusPublisher,
  type TenantStatusSubscriber,
} from '@ems/control-plane';

export const KILLSWITCH_PROBE_INTERVAL_MS = 10_000;
/** Rolling window for the p99 alert: 6 samples/min -> about 17 min. */
const WINDOW = 100;

export interface KillSwitchProbeJobDeps {
  readonly publisher: TenantStatusPublisher;
  readonly subscriber: TenantStatusSubscriber;
  readonly probeTenantId: string;
  /** Emits `killswitch.propagation.ms` (histogram) with `ok` as attribute. */
  readonly onSample: (s: KillSwitchProbeSample) => void;
  /** Called when the rolling p99 exceeds the 5 s SLO, or a sample timed out (alert at first, §14.1). */
  readonly onSloBreach: (info: { p99Ms: number; samples: number; lastOk: boolean }) => void;
  readonly timeoutMs?: number;
}

/** Nearest-rank percentile of `values` (non-empty). */
export function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1]!;
}

export interface KillSwitchProbeJob {
  tick(): Promise<KillSwitchProbeSample>;
  close(): Promise<void>;
}

export function createKillSwitchProbeJob(d: KillSwitchProbeJobDeps): KillSwitchProbeJob {
  const window: number[] = [];
  const probe = new KillSwitchProbe({
    publisher: d.publisher,
    subscriber: d.subscriber,
    probeTenantId: d.probeTenantId,
    ...(d.timeoutMs !== undefined ? { timeoutMs: d.timeoutMs } : {}),
    record: (s) => {
      d.onSample(s);
      window.push(s.latencyMs);
      if (window.length > WINDOW) window.shift();
      const p99Ms = percentile(window, 99);
      if (!s.ok || p99Ms > KILLSWITCH_SLO_MS)
        d.onSloBreach({ p99Ms, samples: window.length, lastOk: s.ok });
    },
  });
  return { tick: () => probe.tick(), close: () => probe.close() };
}
