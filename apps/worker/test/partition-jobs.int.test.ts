// Integration test (needs Docker): JOB-022 `db.partition.check` (R0 LLD §9.2, §6.4 line 2067) against REAL
// PostgreSQL 16 with the real migrations (0005 creates app.audit_events + the current month + 12 partitions + the
// default partition) and the REAL runtime role `platform_ro` (catalog reads only). The job is read-only: it
// DETECTS missing / mismatched partitions and a non-empty default partition; creating partitions is the
// partition-maintenance CI pipeline's job (migrator), not this job's.
import { randomUUID } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  MIN_FUTURE_PARTITIONS,
  partitionCheckTick,
  partitionName,
  type PartitionAlertCode,
} from '../src/jobs/partition/partition-jobs.js';
import { startPg, until, type PgInfra } from './support/infra.js';

function addMonths(ym: string, n: number): string {
  const idx = Number(ym.slice(0, 4)) * 12 + (Number(ym.slice(5, 7)) - 1) + n;
  return `${String(Math.floor(idx / 12))}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

describe('JOB-022 db.partition.check on real PostgreSQL (platform_ro)', () => {
  let pgi: PgInfra;
  let platformRo: pg.Pool;
  const NOW = new Date(); // the migrations were applied "now": the window is current month + 12
  const month = NOW.toISOString().slice(0, 7);
  const dropPartition = (ym: string) => pgi.admin.query(`DROP TABLE app.${partitionName(ym)}`);
  const run = async (now: () => Date = () => NOW) => {
    const alerts: PartitionAlertCode[] = [];
    const result = await partitionCheckTick({
      pool: platformRo,
      now,
      onAlert: (c) => alerts.push(c),
    });
    return { result, alerts };
  };

  beforeAll(async () => {
    pgi = await startPg();
    platformRo = pgi.pool('platform_ro');
  }, 240_000);
  afterAll(async () => {
    await pgi?.stop();
  });

  it('healthy cluster right after migration: 13 monthly partitions, 12 future, no alerts, default empty', async () => {
    const { result, alerts } = await run();
    expect(result.month).toBe(month);
    expect(result.partitions).toEqual(Array.from({ length: 13 }, (_, i) => addMonths(month, i)));
    expect(result.futureCount).toBe(12);
    expect(result.missing).toEqual([]);
    expect(result.boundMismatches).toEqual([]);
    expect(result.defaultRows).toBe(0);
    expect(alerts).toEqual([]);
  });

  it('platform_ro really has no table grant on the default partition (the job must use catalog stats)', async () => {
    await expect(platformRo.query('SELECT 1 FROM app.audit_events_default')).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('a missing month inside the window is reported in `missing`; still >= 3 future, so no alert', async () => {
    await dropPartition(addMonths(month, 1));
    await dropPartition(addMonths(month, 5));
    const { result, alerts } = await run();
    expect(result.missing).toEqual([addMonths(month, 1), addMonths(month, 5)]);
    expect(result.futureCount).toBe(10);
    expect(result.partitions).not.toContain(addMonths(month, 1));
    expect(alerts).toEqual([]);
  });

  it('a future clock (a month later) makes the window miss the not-yet-created month', async () => {
    const later = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() + 1, 15));
    const { result } = await run(() => later);
    expect(result.month).toBe(addMonths(month, 1));
    expect(result.missing).toContain(addMonths(month, 1)); // dropped above
    expect(result.missing).toContain(addMonths(month, 13)); // beyond the migration window
    expect(result.missing).not.toContain(addMonths(month, 12));
  });

  it('a partition whose name disagrees with its bound is a bound mismatch', async () => {
    await pgi.admin.query(
      `CREATE TABLE app.audit_events_y2099m03 PARTITION OF app.audit_events
         FOR VALUES FROM ('2099-04-01 00:00:00+00') TO ('2099-05-01 00:00:00+00')`,
    );
    // and one whose bound is not on a UTC month start
    await pgi.admin.query(
      `CREATE TABLE app.audit_events_y2099m06 PARTITION OF app.audit_events
         FOR VALUES FROM ('2099-06-02 00:00:00+00') TO ('2099-07-01 00:00:00+00')`,
    );
    const { result } = await run();
    expect([...result.boundMismatches].sort()).toEqual([
      'audit_events_y2099m03',
      'audit_events_y2099m06',
    ]);
    await dropPartitionByName('audit_events_y2099m03');
    await dropPartitionByName('audit_events_y2099m06');
    expect((await run()).result.boundMismatches).toEqual([]);
  });

  async function dropPartitionByName(name: string) {
    await pgi.admin.query(`DROP TABLE app.${name}`);
  }

  it('a session time zone other than UTC does not create false mismatches', async () => {
    await pgi.admin.query(`ALTER ROLE platform_ro SET timezone = 'Asia/Kolkata'`);
    const fresh = pgi.pool('platform_ro', 1);
    try {
      const tz = await fresh.query<{ tz: string }>("SELECT current_setting('timezone') AS tz");
      expect(tz.rows[0]?.tz).toBe('Asia/Kolkata');
      const result = await partitionCheckTick({
        pool: fresh,
        now: () => NOW,
        onAlert: () => undefined,
      });
      expect(result.boundMismatches).toEqual([]);
    } finally {
      await pgi.admin.query(`ALTER ROLE platform_ro RESET timezone`);
    }
  });

  it(`fewer than ${String(MIN_FUTURE_PARTITIONS)} future partitions raises FUTURE_PARTITIONS_LOW`, async () => {
    // keep only +2 and +3 (two future partitions)
    for (let i = 2; i <= 12; i++) {
      if (i === 5 || i === 1) continue; // already dropped
      if (i === 2 || i === 3) continue;
      await dropPartition(addMonths(month, i));
    }
    const { result, alerts } = await run();
    expect(result.futureCount).toBe(2);
    expect(alerts).toEqual(['FUTURE_PARTITIONS_LOW']);
    expect(result.missing).toHaveLength(13 - 3); // everything except current, +2, +3
  });

  it('exactly 3 future partitions is the boundary: no alert', async () => {
    // re-create +4 as the maintenance pipeline would (migrator role)
    const ym = addMonths(month, 4);
    await pgi.admin.query(
      `CREATE TABLE app.${partitionName(ym)} PARTITION OF app.audit_events
         FOR VALUES FROM ('${ym}-01 00:00:00+00') TO ('${addMonths(ym, 1)}-01 00:00:00+00')`,
    );
    const { result, alerts } = await run();
    expect(result.futureCount).toBe(3);
    expect(alerts).toEqual([]);
    expect(result.missing).not.toContain(ym);
  });

  it('a row that lands in audit_events_default raises DEFAULT_PARTITION_NOT_EMPTY (alongside any other alert)', async () => {
    const T = randomUUID();
    const c = await pgi.pool('app_rw', 1).connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_tenant', $1, true)", [T]);
      // 2001-01-01: no monthly partition covers it -> routed to the default partition
      await c.query(
        `INSERT INTO app.audit_events (tenant_id, seq, actor_type, actor_id, action, resource_type, resource_id,
            sensitive_read, correlation_id, source_channel, prev_hash, hash, at)
         VALUES ($1, 1, 'SYSTEM', 'x', 'a.b.c', 'r', '1', false, 'c', 'WORKER',
                 decode(repeat('00',32),'hex'), decode(repeat('11',32),'hex'), '2001-01-01T00:00:00Z')`,
        [T],
      );
      await c.query('COMMIT');
    } finally {
      c.release();
    }
    const inDefault = await pgi.admin.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM app.audit_events_default',
    );
    expect(inDefault.rows[0]?.n).toBe(1);
    // the job reads pg_stat n_live_tup; make sure the statistics have caught up (autovacuum would do it)
    const seen = await until(async () => {
      await pgi.admin.query('ANALYZE app.audit_events_default');
      const r = await run();
      return r.result.defaultRows > 0 ? r : undefined;
    });
    expect(seen.result.defaultRows).toBe(1);
    expect(seen.alerts).toContain('DEFAULT_PARTITION_NOT_EMPTY');
    expect(seen.alerts).not.toContain('FUTURE_PARTITIONS_LOW'); // 3 future partitions remain
  });
});
