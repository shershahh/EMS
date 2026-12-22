import { KillSwitchProbe, type KillSwitchProbeSample } from '@ems/control-plane';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createKillSwitchProbeJob, percentile } from '../src/jobs/killswitch/killswitch-job.js';

const PROBE = '0193e0a0-0000-7000-8000-00000000beef';

type Status = 'ACTIVE' | 'RESTRICTED' | string;

/** In-memory publisher/subscriber pair; `onPublish` decides if and when delivery happens. */
function bus(onPublish: (deliver: () => void, status: Status) => void | Promise<void>) {
  let handler: ((id: string, s: never) => void) | undefined;
  const published: { id: string; status: Status; version: bigint }[] = [];
  let subscribes = 0;
  let unsubscribed = 0;
  return {
    published,
    get subscribes() {
      return subscribes;
    },
    get unsubscribed() {
      return unsubscribed;
    },
    publisher: {
      publish: async (id: string, snap: { status: Status; statusVersion: bigint }) => {
        published.push({ id, status: snap.status, version: snap.statusVersion });
        await onPublish(() => handler?.(id, snap.status as never), snap.status);
      },
    },
    subscriber: {
      subscribe: async (h: (id: string, s: never) => void) => {
        subscribes += 1;
        handler = h;
        return async () => {
          unsubscribed += 1;
        };
      },
    },
  };
}

afterEach(() => vi.useRealTimers());

describe('percentile (nearest rank)', () => {
  it('basic ranks', () => {
    expect(percentile([5], 99)).toBe(5);
    expect(percentile([1, 2, 3, 4], 50)).toBe(2);
    expect(percentile([4, 1, 3, 2], 100)).toBe(4);
    const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(hundred, 99)).toBe(99);
    expect(percentile(hundred, 100)).toBe(100);
    expect(percentile(hundred, 1)).toBe(1);
  });
  it('does not mutate the input and p=0 returns the minimum', () => {
    const v = [3, 1, 2];
    expect(percentile(v, 0)).toBe(1);
    expect(v).toEqual([3, 1, 2]);
  });
  it('one outlier in 100 is the p100 but p99 excludes it; in 50 it is the p99', () => {
    const v = [...Array<number>(99).fill(10), 9000];
    expect(percentile(v, 99)).toBe(10);
    const w = [...Array<number>(49).fill(10), 9000];
    expect(percentile(w, 99)).toBe(9000);
  });
});

describe('createKillSwitchProbeJob', () => {
  it('delivered sample is ok, alternates RESTRICTED -> ACTIVE, no breach', async () => {
    const b = bus((deliver) => deliver());
    const samples: KillSwitchProbeSample[] = [];
    const breaches: unknown[] = [];
    const job = createKillSwitchProbeJob({
      publisher: b.publisher,
      subscriber: b.subscriber,
      probeTenantId: PROBE,
      onSample: (s) => samples.push(s),
      onSloBreach: (i) => breaches.push(i),
    });
    const s1 = await job.tick();
    const s2 = await job.tick();
    expect(s1).toMatchObject({ ok: true, status: 'RESTRICTED' });
    expect(s2).toMatchObject({ ok: true, status: 'ACTIVE' });
    expect(s1.latencyMs).toBeGreaterThanOrEqual(0);
    expect(s1.latencyMs).toBeLessThan(1000);
    expect(samples).toEqual([s1, s2]);
    expect(breaches).toEqual([]);
    expect(b.published.map((p) => p.id)).toEqual([PROBE, PROBE]);
    expect(b.subscribes).toBe(1);
    expect(s2.statusVersion > s1.statusVersion).toBe(true);
    await job.close();
    expect(b.unsubscribed).toBe(1);
  });

  it('timeout is a failed sample at the timeout value and fires the SLO breach callback', async () => {
    const b = bus(() => undefined); // never delivered
    const samples: KillSwitchProbeSample[] = [];
    const breaches: { p99Ms: number; samples: number; lastOk: boolean }[] = [];
    const job = createKillSwitchProbeJob({
      publisher: b.publisher,
      subscriber: b.subscriber,
      probeTenantId: PROBE,
      timeoutMs: 25,
      onSample: (s) => samples.push(s),
      onSloBreach: (i) => breaches.push(i),
    });
    const s = await job.tick();
    expect(s).toMatchObject({ ok: false, latencyMs: 25, status: 'RESTRICTED' });
    expect(breaches).toEqual([{ p99Ms: 25, samples: 1, lastOk: false }]);
    // the next status flips only after a recorded sample, so the probe re-asserts RESTRICTED->ACTIVE
    const s2 = await job.tick();
    expect(s2.status).toBe('ACTIVE');
    expect(breaches).toHaveLength(2);
    await job.close();
  });

  it('ignores deliveries for other tenants or the wrong status', async () => {
    let handler: ((id: string, s: string) => void) | undefined;
    const job = createKillSwitchProbeJob({
      publisher: {
        publish: async () => {
          handler?.('0193e0a0-0000-7000-8000-000000000001', 'RESTRICTED'); // other tenant
          handler?.(PROBE, 'ACTIVE'); // wrong status (expecting RESTRICTED)
        },
      },
      subscriber: {
        subscribe: async (h) => {
          handler = h as never;
          return async () => undefined;
        },
      },
      probeTenantId: PROBE,
      timeoutMs: 20,
      onSample: () => undefined,
      onSloBreach: () => undefined,
    });
    expect((await job.tick()).ok).toBe(false);
    await job.close();
  });

  it('p99 over 5000 ms breaches even when the sample itself is ok', async () => {
    vi.useFakeTimers();
    const b = bus(async (deliver) => {
      await vi.advanceTimersByTimeAsync(6_000);
      deliver();
    });
    const breaches: { p99Ms: number; samples: number; lastOk: boolean }[] = [];
    const job = createKillSwitchProbeJob({
      publisher: b.publisher,
      subscriber: b.subscriber,
      probeTenantId: PROBE,
      timeoutMs: 20_000,
      onSample: () => undefined,
      onSloBreach: (i) => breaches.push(i),
    });
    const s = await job.tick();
    expect(s.ok).toBe(true);
    expect(s.latencyMs).toBeGreaterThan(5_000);
    expect(breaches).toHaveLength(1);
    expect(breaches[0]).toMatchObject({ lastOk: true, samples: 1 });
    expect(breaches[0]!.p99Ms).toBeGreaterThan(5_000);
    await job.close();
  });

  it('a slow sample stays in the rolling window: later fast samples still breach until it ages out', async () => {
    vi.useFakeTimers();
    let delay = 6_000;
    const b = bus(async (deliver) => {
      await vi.advanceTimersByTimeAsync(delay);
      deliver();
    });
    const breaches: unknown[] = [];
    const job = createKillSwitchProbeJob({
      publisher: b.publisher,
      subscriber: b.subscriber,
      probeTenantId: PROBE,
      timeoutMs: 20_000,
      onSample: () => undefined,
      onSloBreach: (i) => breaches.push(i),
    });
    await job.tick();
    delay = 10;
    await job.tick();
    expect(breaches).toHaveLength(2); // p99 of [6000, 10] is still 6000
    await job.close();
  });

  it('publish errors propagate and record no sample', async () => {
    const samples: unknown[] = [];
    const job = createKillSwitchProbeJob({
      publisher: {
        publish: async () => {
          throw new Error('redis-control down');
        },
      },
      subscriber: { subscribe: async () => async () => undefined },
      probeTenantId: PROBE,
      onSample: (s) => samples.push(s),
      onSloBreach: () => undefined,
    });
    await expect(job.tick()).rejects.toThrow('redis-control down');
    expect(samples).toEqual([]);
  });
});

describe('KillSwitchProbe', () => {
  it('versions grow strictly even when the wall clock stalls or goes backwards', async () => {
    const b = bus((deliver) => deliver());
    const walls = [1000, 1000, 500];
    let i = 0;
    const probe = new KillSwitchProbe({
      publisher: b.publisher,
      subscriber: b.subscriber,
      probeTenantId: PROBE,
      record: () => undefined,
      wallMs: () => walls[i++]!,
    });
    const v = [
      (await probe.tick()).statusVersion,
      (await probe.tick()).statusVersion,
      (await probe.tick()).statusVersion,
    ];
    expect(v).toEqual([1000n, 1001n, 1002n]);
    await probe.close();
  });

  it('retries subscribing after a subscribe failure', async () => {
    let n = 0;
    const probe = new KillSwitchProbe({
      publisher: { publish: async () => undefined },
      subscriber: {
        subscribe: async () => {
          n += 1;
          if (n === 1) throw new Error('subscribe failed');
          return async () => undefined;
        },
      },
      probeTenantId: PROBE,
      record: () => undefined,
      timeoutMs: 10,
    });
    await expect(probe.tick()).rejects.toThrow('subscribe failed');
    expect((await probe.tick()).ok).toBe(false); // subscribed now, nothing delivered
    expect(n).toBe(2);
  });
});
