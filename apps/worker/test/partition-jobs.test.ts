import { describe, expect, it } from 'vitest';

import {
  MIN_FUTURE_PARTITIONS,
  partitionCheckTick,
  partitionName,
  type PartitionAlertCode,
} from '../src/jobs/partition/partition-jobs.js';

const NOW = new Date('2026-12-15T10:00:00Z');

function monthAdd(ym: string, n: number): string {
  const idx = Number(ym.slice(0, 4)) * 12 + (Number(ym.slice(5, 7)) - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

/** Partition row as pg_get_expr renders it (UTC session). */
function row(ym: string) {
  const name = partitionName(ym);
  return {
    name,
    bound: `FOR VALUES FROM ('${ym}-01 00:00:00+00') TO ('${monthAdd(ym, 1)}-01 00:00:00+00')`,
  };
}

function range(from: string, count: number) {
  return Array.from({ length: count }, (_, i) => row(monthAdd(from, i)));
}

function fakePool(parts: { name: string; bound: string }[], defaultRows: number | null) {
  const sqls: string[] = [];
  return {
    sqls,
    pool: {
      query: async (sql: string) => {
        sqls.push(sql);
        if (sql.includes('pg_inherits')) return { rows: parts };
        return { rows: defaultRows === null ? [] : [{ rows: String(defaultRows) }] };
      },
    } as never,
  };
}

async function run(parts: { name: string; bound: string }[], defaultRows: number | null = 0) {
  const alerts: PartitionAlertCode[] = [];
  const f = fakePool(parts, defaultRows);
  const result = await partitionCheckTick({
    pool: f.pool,
    now: () => NOW,
    onAlert: (c) => alerts.push(c),
  });
  return { result, alerts, sqls: f.sqls };
}

describe('partitionName', () => {
  it('formats app.audit_events_yYYYYmMM names', () => {
    expect(partitionName('2026-12')).toBe('audit_events_y2026m12');
    expect(partitionName('2027-01')).toBe('audit_events_y2027m01');
  });
});

describe('partitionCheckTick', () => {
  it('healthy: current + 12 ahead -> no alerts, nothing missing, no mismatches', async () => {
    const { result, alerts } = await run([
      ...range('2026-12', 13),
      { name: 'audit_events_default', bound: 'DEFAULT' },
    ]);
    expect(result.month).toBe('2026-12');
    expect(result.futureCount).toBe(12);
    expect(result.missing).toEqual([]);
    expect(result.boundMismatches).toEqual([]);
    expect(result.defaultRows).toBe(0);
    expect(result.alerts).toEqual([]);
    expect(alerts).toEqual([]);
    expect(result.partitions[0]).toBe('2026-12');
    expect(result.partitions.at(-1)).toBe('2027-12');
  });

  it('FUTURE_PARTITIONS_LOW when fewer than 3 future partitions (boundary 2 vs 3)', async () => {
    expect(MIN_FUTURE_PARTITIONS).toBe(3);
    const two = await run(range('2026-12', 3)); // current + 2 future
    expect(two.result.futureCount).toBe(2);
    expect(two.alerts).toEqual(['FUTURE_PARTITIONS_LOW']);
    const three = await run(range('2026-12', 4)); // current + 3 future
    expect(three.result.futureCount).toBe(3);
    expect(three.alerts).toEqual([]);
  });

  it('past partitions and the current month do not count as future', async () => {
    const { result, alerts } = await run(range('2026-01', 12)); // 2026-01..2026-12
    expect(result.futureCount).toBe(0);
    expect(alerts).toEqual(['FUTURE_PARTITIONS_LOW']);
  });

  it('DEFAULT_PARTITION_NOT_EMPTY when the default partition has rows', async () => {
    const { result, alerts } = await run(range('2026-12', 13), 5);
    expect(result.defaultRows).toBe(5);
    expect(alerts).toEqual(['DEFAULT_PARTITION_NOT_EMPTY']);
  });

  it('both alerts fire together and onAlert receives the full result', async () => {
    const seen: unknown[] = [];
    const f = fakePool([], 1);
    const r = await partitionCheckTick({
      pool: f.pool,
      now: () => NOW,
      onAlert: (_c, res) => seen.push(res),
    });
    expect(r.alerts).toEqual(['FUTURE_PARTITIONS_LOW', 'DEFAULT_PARTITION_NOT_EMPTY']);
    expect(seen).toEqual([r, r]);
  });

  it('reports missing months in [current, current+12], including across the year boundary', async () => {
    const parts = range('2026-12', 13).filter(
      (p) => p.name !== partitionName('2027-03') && p.name !== partitionName('2026-12'),
    );
    const { result } = await run(parts);
    expect(result.missing).toEqual(['2026-12', '2027-03']);
    expect(result.futureCount).toBe(11);
  });

  it('no partitions at all: all 13 months missing', async () => {
    const { result } = await run([]);
    expect(result.missing).toHaveLength(13);
    expect(result.missing[0]).toBe('2026-12');
    expect(result.missing[12]).toBe('2027-12');
  });

  it('flags a partition whose bounds disagree with its name, or are not UTC month starts', async () => {
    const wrongTo = {
      name: partitionName('2027-01'),
      bound: `FOR VALUES FROM ('2027-01-01 00:00:00+00') TO ('2027-03-01 00:00:00+00')`,
    };
    const offset = {
      name: partitionName('2027-02'),
      bound: `FOR VALUES FROM ('2027-02-01 00:00:00+02') TO ('2027-03-01 00:00:00+02')`,
    };
    const unparseable = { name: partitionName('2027-03'), bound: 'DEFAULT' };
    const good = range('2027-04', 4);
    const { result } = await run([wrongTo, offset, unparseable, ...good]);
    expect([...result.boundMismatches].sort()).toEqual(
      [wrongTo.name, offset.name, unparseable.name].sort(),
    );
  });

  it('ignores non-matching relation names (default, stray tables)', async () => {
    const { result } = await run([
      { name: 'audit_events_default', bound: 'DEFAULT' },
      { name: 'audit_events_y2026m13', bound: 'x' },
      { name: 'audit_events_y26m1', bound: 'x' },
      ...range('2026-12', 5),
    ]);
    expect(result.partitions).toHaveLength(5);
    expect(result.boundMismatches).toEqual([]);
  });

  it('missing default-partition stat row counts as 0 rows; queries are read-only catalog SELECTs', async () => {
    const { result, sqls } = await run(range('2026-12', 13), null);
    expect(result.defaultRows).toBe(0);
    expect(sqls).toHaveLength(2);
    for (const s of sqls) expect(s.trim().toUpperCase().startsWith('SELECT')).toBe(true);
  });

  it('a query failure propagates (no silent success)', async () => {
    await expect(
      partitionCheckTick({
        pool: {
          query: async () => {
            throw new Error('pg down');
          },
        } as never,
        now: () => NOW,
        onAlert: () => undefined,
      }),
    ).rejects.toThrow('pg down');
  });

  it('uses the UTC month at a month boundary', async () => {
    const f = fakePool(range('2027-01', 13), 0);
    const r = await partitionCheckTick({
      pool: f.pool,
      now: () => new Date('2026-12-31T23:59:59Z'),
      onAlert: () => undefined,
    });
    expect(r.month).toBe('2026-12');
    expect(r.missing).toEqual(['2026-12']);
  });
});
