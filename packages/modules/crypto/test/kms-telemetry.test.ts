import { describe, expect, it } from 'vitest';

import {
  KmsTelemetryQuery,
  buildDto,
  collectKmsTelemetry,
  estimateCost,
  utcMonth,
  type KmsInventorySnapshot,
  type KmsTelemetryStore,
} from '../application/kms-telemetry.js';
import { KmsRequestTally } from '../infrastructure/kms-aws.js';
import { AwsKmsInventoryReader } from '../infrastructure/kms-telemetry.js';

const SNAP: KmsInventorySnapshot = {
  collectedAt: '2026-12-22T00:00:00.000Z',
  total: 10,
  byRegion: { 'eu-west-1': 7, 'eu-central-1': 3 },
  byClass: { A: 3, B: 3, C: 1, other: 3 },
  byEnv: { prod: 7 },
};

class MemStore implements KmsTelemetryStore {
  snaps = new Map<string, KmsInventorySnapshot>();
  reqs = new Map<string, { requests: number; throttled: number }>();
  async saveSnapshot(m: string, s: KmsInventorySnapshot) {
    this.snaps.set(m, s);
  }
  async loadSnapshot(m: string) {
    return this.snaps.get(m) ?? null;
  }
  async addRequests(m: string, d: { requests: number; throttled: number }) {
    const c = this.reqs.get(m) ?? { requests: 0, throttled: 0 };
    this.reqs.set(m, { requests: c.requests + d.requests, throttled: c.throttled + d.throttled });
  }
  async loadRequests(m: string) {
    return this.reqs.get(m) ?? { requests: 0, throttled: 0 };
  }
}

describe('estimateCost', () => {
  it('prices unset -> PRICE_NOT_CONFIGURED, estimate null', () => {
    expect(estimateCost(10, 1000, {})).toEqual({
      status: 'PRICE_NOT_CONFIGURED',
      currency: null,
      estimate: null,
      keyMonthlyPrice: null,
      requestPrice: null,
    });
  });

  it('only one price configured is still not configured and reports the known one', () => {
    const c = estimateCost(10, 1000, { keyMonthlyPrice: 1, currency: 'USD' });
    expect(c).toMatchObject({
      status: 'PRICE_NOT_CONFIGURED',
      estimate: null,
      keyMonthlyPrice: 1,
      requestPrice: null,
      currency: 'USD',
    });
  });

  it('negative or non-finite prices are treated as not configured', () => {
    expect(estimateCost(1, 1, { keyMonthlyPrice: -1, requestPrice: 1 }).status).toBe(
      'PRICE_NOT_CONFIGURED',
    );
    expect(estimateCost(1, 1, { keyMonthlyPrice: 1, requestPrice: Number.NaN }).status).toBe(
      'PRICE_NOT_CONFIGURED',
    );
    expect(estimateCost(1, 1, { keyMonthlyPrice: Infinity, requestPrice: 1 }).status).toBe(
      'PRICE_NOT_CONFIGURED',
    );
  });

  it('configured -> keys*monthly + requests*price exactly', () => {
    const c = estimateCost(10, 2000, {
      keyMonthlyPrice: 1,
      requestPrice: 0.000003,
      currency: 'USD',
    });
    expect(c).toEqual({
      status: 'ESTIMATED',
      currency: 'USD',
      estimate: 10 * 1 + 2000 * 0.000003,
      keyMonthlyPrice: 1,
      requestPrice: 0.000003,
    });
    expect(c.estimate).toBe(10.006);
  });

  it('zero prices are valid (estimate 0)', () => {
    expect(estimateCost(5, 5, { keyMonthlyPrice: 0, requestPrice: 0 })).toMatchObject({
      status: 'ESTIMATED',
      estimate: 0,
    });
  });
});

describe('buildDto', () => {
  it('quota ratio is null with no configured limit (no default invented)', () => {
    const d = buildDto('2026-12', SNAP, { requests: 5, throttled: 1 }, {}, null);
    expect(d.quota).toEqual({ keyLimit: null, keyUsed: 10, keyUseRatio: null });
    expect(d.requests).toEqual({ total: 5, throttled: 1 });
    expect(d.cost.status).toBe('PRICE_NOT_CONFIGURED');
    expect(d.keys).toEqual({
      total: 10,
      byRegion: SNAP.byRegion,
      byClass: SNAP.byClass,
      byEnv: SNAP.byEnv,
    });
  });

  it('ratio = used/limit when configured; limit 0 yields null (no division by zero)', () => {
    expect(buildDto('2026-12', SNAP, { requests: 0, throttled: 0 }, {}, 40).quota.keyUseRatio).toBe(
      0.25,
    );
    expect(buildDto('2026-12', SNAP, { requests: 0, throttled: 0 }, {}, 0).quota.keyUseRatio).toBe(
      null,
    );
  });

  it('cost uses snapshot total and request total', () => {
    const d = buildDto(
      '2026-12',
      SNAP,
      { requests: 100, throttled: 0 },
      { keyMonthlyPrice: 2, requestPrice: 0.5 },
      null,
    );
    expect(d.cost.estimate).toBe(10 * 2 + 100 * 0.5);
  });
});

describe('collectKmsTelemetry', () => {
  it('saves the snapshot for the UTC month and drains the tally exactly once', async () => {
    const store = new MemStore();
    const tally = new KmsRequestTally();
    tally.record('ok');
    tally.record('throttled');
    tally.record('error');
    let drains = 0;
    const deps = {
      inventory: { inventory: async () => SNAP },
      store,
      drainTally: () => {
        drains += 1;
        return tally.drain();
      },
      now: () => new Date('2026-12-31T23:59:59Z'),
    };
    const out = await collectKmsTelemetry(deps);
    expect(out).toBe(SNAP);
    expect(drains).toBe(1);
    expect(store.snaps.get('2026-12')).toBe(SNAP);
    expect(store.reqs.get('2026-12')).toEqual({ requests: 3, throttled: 1 });
    // second run: tally already drained -> no double counting
    await collectKmsTelemetry(deps);
    expect(store.reqs.get('2026-12')).toEqual({ requests: 3, throttled: 1 });
  });

  it('does not write request counters when nothing was recorded; month rolls with the clock', async () => {
    const store = new MemStore();
    await collectKmsTelemetry({
      inventory: { inventory: async () => SNAP },
      store,
      drainTally: () => ({ requests: 0, throttled: 0 }),
      now: () => new Date('2027-01-01T00:00:00Z'),
    });
    expect(store.reqs.size).toBe(0);
    expect([...store.snaps.keys()]).toEqual(['2027-01']);
  });

  it('inventory failure propagates and persists nothing, tally not drained', async () => {
    const store = new MemStore();
    let drained = false;
    await expect(
      collectKmsTelemetry({
        inventory: {
          inventory: async () => {
            throw new Error('kms down');
          },
        },
        store,
        drainTally: () => {
          drained = true;
          return { requests: 1, throttled: 0 };
        },
      }),
    ).rejects.toThrow('kms down');
    expect(store.snaps.size).toBe(0);
    expect(drained).toBe(false);
  });
});

describe('KmsTelemetryQuery', () => {
  it('returns null without a snapshot, DTO with one, default month = current UTC month', async () => {
    const store = new MemStore();
    const q = new KmsTelemetryQuery(
      store,
      { keyMonthlyPrice: 1, requestPrice: 1 },
      20,
      () => new Date('2026-12-05T10:00:00Z'),
    );
    expect(await q.get()).toBeNull();
    await store.saveSnapshot('2026-12', SNAP);
    await store.addRequests('2026-12', { requests: 4, throttled: 2 });
    const dto = await q.get();
    expect(dto).toMatchObject({
      month: '2026-12',
      quota: { keyLimit: 20, keyUsed: 10, keyUseRatio: 0.5 },
      requests: { total: 4, throttled: 2 },
      cost: { status: 'ESTIMATED', estimate: 14 },
    });
    expect(await q.get('2026-11')).toBeNull();
  });

  it.each(['2026-13', '2026-00', '26-12', '2026-1', '2026-12-01', '', 'abcd-ef'])(
    'rejects malformed month %j',
    async (m) => {
      const q = new KmsTelemetryQuery(new MemStore(), {}, null);
      await expect(q.get(m)).rejects.toThrow(TypeError);
    },
  );
});

describe('utcMonth', () => {
  it('uses UTC, not local time', () => {
    expect(utcMonth(new Date('2026-01-31T23:30:00Z'))).toBe('2026-01');
    expect(utcMonth(new Date('2026-02-01T00:00:00Z'))).toBe('2026-02');
  });
});

describe('KmsRequestTally', () => {
  it('counts ok/throttled/error and drains once', () => {
    const t = new KmsRequestTally();
    expect(t.drain()).toEqual({ requests: 0, throttled: 0 });
    t.record('ok');
    t.record('ok');
    t.record('throttled');
    t.record('error');
    expect(t.drain()).toEqual({ requests: 4, throttled: 1 });
    expect(t.drain()).toEqual({ requests: 0, throttled: 0 });
    t.record('throttled');
    expect(t.drain()).toEqual({ requests: 1, throttled: 1 });
  });
});

describe('AwsKmsInventoryReader alias classification', () => {
  const page = (keys: number, aliases: string[]) => ({
    listKeys: async () => ({
      Keys: Array.from({ length: keys }, (_, i) => ({ KeyId: `k${i}` })),
      Truncated: false,
    }),
    listAliases: async () => ({
      Aliases: aliases.map((AliasName) => ({ AliasName })),
      Truncated: false,
    }),
  });

  it('counts by region, class and env from the alias scheme; unaliased keys are other', async () => {
    const reader = new AwsKmsInventoryReader(
      new Map([
        [
          'eu-west-1',
          page(6, [
            'alias/ems/prod/t/0193e0a0-aaaa/kek-a',
            'alias/ems/prod/t/0193e0a0-aaaa/kek-b',
            'alias/ems/prod/t/0193e0a0-bbbb/kek-a',
            'alias/ems/prod/platform/class-c',
            'alias/aws/s3', // AWS-managed alias: ignored
          ]),
        ],
        ['eu-central-1', page(2, ['alias/ems/staging/t/x1/kek-b', 'alias/ems/prod/t/x/kek-c'])],
      ]) as never,
      () => new Date('2026-12-22T01:02:03Z'),
    );
    const s = await reader.inventory();
    expect(s.collectedAt).toBe('2026-12-22T01:02:03.000Z');
    expect(s.total).toBe(8);
    expect(s.byRegion).toEqual({ 'eu-west-1': 6, 'eu-central-1': 2 });
    expect(s.byClass).toEqual({ A: 2, B: 2, C: 1, other: 6 - 4 + 2 - 1 });
    expect(s.byEnv).toEqual({ prod: 4, staging: 1 });
  });

  it('follows pagination markers', async () => {
    let calls = 0;
    const client = {
      listKeys: async () => {
        calls += 1;
        return calls === 1
          ? { Keys: [{ KeyId: 'a' }], Truncated: true, NextMarker: 'm' }
          : { Keys: [{ KeyId: 'b' }], Truncated: false };
      },
      listAliases: async () => ({ Aliases: [], Truncated: false }),
    };
    const s = await new AwsKmsInventoryReader(new Map([['r', client]]) as never).inventory();
    expect(s.total).toBe(2);
    expect(s.byClass.other).toBe(2);
  });
});
