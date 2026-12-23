// Worker metrics (R0 LLD §14.1 names): dlq_jobs{queue} gauge and killswitch_propagation_seconds histogram.
import { describe, expect, it } from 'vitest';

import { DLQ_JOBS, KILLSWITCH_PROPAGATION, createWorkerMetrics } from '../src/metrics.js';

function fakeMeter() {
  const gauges = new Map<string, ((r: { observe(v: number, a: object): void }) => void)[]>();
  const records: { name: string; value: number; attrs: object }[] = [];
  const meter = {
    createObservableGauge: (name: string) => ({
      addCallback: (cb: (r: { observe(v: number, a: object): void }) => void) =>
        void gauges.set(name, [...(gauges.get(name) ?? []), cb]),
    }),
    createHistogram: (
      name: string,
      opts: { advice?: { explicitBucketBoundaries?: number[] } },
    ) => ({
      record: (value: number, attrs: object) => void records.push({ name, value, attrs }),
      opts,
    }),
  };
  const observe = (name: string) => {
    const out: { v: number; attrs: object }[] = [];
    for (const cb of gauges.get(name) ?? [])
      cb({ observe: (v, attrs) => void out.push({ v, attrs }) });
    return out;
  };
  return { meter: meter as never, records, observe };
}

describe('worker metrics', () => {
  it('dlq_jobs is observed per queue from the last monitor tick', () => {
    const f = fakeMeter();
    const m = createWorkerMetrics(f.meter);
    expect(f.observe(DLQ_JOBS)).toEqual([]);
    m.setDlqDepth('platform', 2);
    m.setDlqDepth('exports', 0);
    m.setDlqDepth('platform', 3);
    expect(f.observe(DLQ_JOBS)).toEqual([
      { v: 3, attrs: { queue: 'platform' } },
      { v: 0, attrs: { queue: 'exports' } },
    ]);
  });

  it('kill-switch samples are recorded in seconds; a timed-out sample is recorded as such (fail closed)', () => {
    const f = fakeMeter();
    const m = createWorkerMetrics(f.meter);
    m.recordKillSwitch({ ok: true, latencyMs: 42 });
    m.recordKillSwitch({ ok: false, latencyMs: 5000 });
    expect(f.records).toEqual([
      { name: KILLSWITCH_PROPAGATION, value: 0.042, attrs: { result: 'ok' } },
      { name: KILLSWITCH_PROPAGATION, value: 5, attrs: { result: 'timeout' } },
    ]);
  });

  it('uses the LLD names', () => {
    expect(DLQ_JOBS).toBe('dlq_jobs');
    expect(KILLSWITCH_PROPAGATION).toBe('killswitch_propagation_seconds');
  });
});
