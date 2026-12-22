// JOB-009 scheduling (R0 LLD §9.2): the tick exports once per IST day and only from 02:00 IST.
// Uses the real exporter over a counting fake PlatformTxRunner (head row absent => NOTHING_PENDING), so the
// number of transactions opened equals the number of export attempts.
import { describe, expect, it } from 'vitest';

import type { PlatformTxRunner, WormObjectStore } from '@ems/audit';

import { platformChainExportTick } from '../src/jobs/audit/platform-chain-export.js';

// IST = UTC+05:30, so 02:00 IST == 20:30 UTC of the previous UTC day.
const utc = (s: string): number => Date.parse(s);

function setup(initial: number) {
  let now = initial;
  let txs = 0;
  const tx: PlatformTxRunner = (fn) => {
    txs++;
    return fn({ query: () => Promise.resolve({ rows: [] as never[] }) });
  };
  const store = {
    providerId: 'fake',
    put: () => Promise.reject(new Error('unexpected write')),
    get: () => Promise.reject(new Error('unexpected read')),
  } as WormObjectStore;
  const tick = platformChainExportTick({
    tx,
    store,
    wormMode: 'GOVERNANCE',
    now: () => now,
  });
  return {
    tick,
    txs: () => txs,
    set: (iso: string) => {
      now = utc(iso);
    },
  };
}

describe('platformChainExportTick', () => {
  it('does nothing before 02:00 IST', async () => {
    const h = setup(utc('2026-06-01T20:29:59Z')); // 01:59:59 IST on 2 Jun
    expect(await h.tick()).toEqual([]);
    expect(h.txs()).toBe(0);
  });

  it('runs at 02:00 IST', async () => {
    const h = setup(utc('2026-06-01T20:30:00Z'));
    await h.tick();
    expect(h.txs()).toBe(1);
  });

  it('exports at most once per IST day, however often it ticks', async () => {
    const h = setup(utc('2026-06-01T21:00:00Z'));
    await h.tick();
    await h.tick();
    h.set('2026-06-02T05:00:00Z'); // same IST day (2 Jun, 10:30)
    await h.tick();
    h.set('2026-06-02T18:00:00Z'); // 2 Jun 23:30 IST, still same IST day
    await h.tick();
    expect(h.txs()).toBe(1);
  });

  it('runs again on the next IST day after 02:00', async () => {
    const h = setup(utc('2026-06-01T21:00:00Z'));
    await h.tick();
    h.set('2026-06-02T19:00:00Z'); // 3 Jun 00:30 IST: new day but before 02:00
    await h.tick();
    expect(h.txs()).toBe(1);
    h.set('2026-06-02T20:30:00Z'); // 3 Jun 02:00 IST
    await h.tick();
    expect(h.txs()).toBe(2);
  });

  it('a failing export is not marked done for the day (retried on the next tick)', async () => {
    let fail = true;
    let txs = 0;
    const tick = platformChainExportTick({
      tx: (fn) => {
        txs++;
        if (fail) return Promise.reject(new Error('db down'));
        return fn({ query: () => Promise.resolve({ rows: [] as never[] }) });
      },
      store: {} as WormObjectStore,
      wormMode: 'COMPLIANCE',
      now: () => utc('2026-06-01T22:00:00Z'),
    });
    await expect(tick()).rejects.toThrow('db down');
    fail = false;
    await tick();
    expect(txs).toBe(2);
  });
});
