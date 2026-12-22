// Integration test (needs Docker): JOB-017 `control.killswitch.probe` + KillSwitchProbe against a REAL redis-control
// (redis:7.4.7): the production publisher (RedisControlStatusStore: monotonic Lua SET + PUBLISH on `ctl:tenant-status`)
// and an independent subscriber connection (RedisControlStatusSubscriber), exactly as compose.ts wires them.
// Measures the real publish -> delivery latency, the rolling p99 / SLO breach path, timeout (fail-closed) and
// the monotonic-version guard. LLD §14.1, TEST-044 mechanism.
import {
  KILLSWITCH_SLO_MS,
  RedisControlStatusStore,
  RedisControlStatusSubscriber,
  statusKey,
  type KillSwitchProbeSample,
} from '@ems/control-plane';
import { Redis } from 'ioredis';
import type { StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createKillSwitchProbeJob } from '../src/jobs/killswitch/killswitch-job.js';
import { startRedis } from './support/infra.js';

const PROBE = '0193e0a0-0000-7000-8000-00000000beef';
const OTHER = '0193e0a0-0000-7000-8000-000000000001';
const CHANNEL = 'ctl:tenant-status';

describe('JOB-017 kill-switch probe on a real redis-control', () => {
  let redisC: StartedTestContainer;
  let redis: Redis;
  const opened: Redis[] = [];
  const conn = () => {
    const r = new Redis({ host: redisC.getHost(), port: redisC.getMappedPort(6379) });
    r.on('error', () => undefined);
    opened.push(r);
    return r;
  };
  const numsub = async (): Promise<number> => Number((await redis.pubsub('NUMSUB', CHANNEL))[1]);

  function job(over: { timeoutMs?: number } = {}) {
    const samples: KillSwitchProbeSample[] = [];
    const breaches: { p99Ms: number; samples: number; lastOk: boolean }[] = [];
    const j = createKillSwitchProbeJob({
      publisher: new RedisControlStatusStore(conn()),
      subscriber: new RedisControlStatusSubscriber(conn()),
      probeTenantId: PROBE,
      onSample: (s) => samples.push(s),
      onSloBreach: (i) => breaches.push(i),
      ...over,
    });
    return { j, samples, breaches };
  }

  beforeAll(async () => {
    redisC = await startRedis();
    redis = conn();
  }, 120_000);
  afterAll(async () => {
    await Promise.all(opened.map((r) => r.quit().catch(() => undefined)));
    await redisC?.stop();
  });

  it('propagates through real pub/sub: ok samples alternating RESTRICTED/ACTIVE, latency far below the 5 s SLO, no breach', async () => {
    const { j, samples, breaches } = job();
    const got: KillSwitchProbeSample[] = [];
    for (let i = 0; i < 6; i++) got.push(await j.tick());
    expect(got.map((s) => s.status)).toEqual([
      'RESTRICTED',
      'ACTIVE',
      'RESTRICTED',
      'ACTIVE',
      'RESTRICTED',
      'ACTIVE',
    ]);
    expect(got.every((s) => s.ok)).toBe(true);
    for (const s of got) {
      expect(s.latencyMs).toBeGreaterThanOrEqual(0);
      expect(s.latencyMs).toBeLessThan(KILLSWITCH_SLO_MS);
    }
    for (let i = 1; i < got.length; i++)
      expect(got[i]!.statusVersion > got[i - 1]!.statusVersion).toBe(true);
    expect(samples).toEqual(got);
    expect(breaches).toEqual([]);
    // the probe tenant's status key holds the last published value
    expect(await redis.get(statusKey(PROBE))).toBe(`ACTIVE:${got[5]!.statusVersion.toString()}`);
    // it touches nothing but the probe tenant's key
    expect(await redis.keys('t:*')).toEqual([statusKey(PROBE)]);
    await j.close();
  });

  it('holds exactly one subscription on the control channel and releases it on close()', async () => {
    const before = await numsub();
    const { j } = job();
    await j.tick();
    await j.tick();
    expect(await numsub()).toBe(before + 1);
    await j.close();
    await expect.poll(numsub).toBe(before);
  });

  it('p99 measurement: 30 real samples keep the rolling p99 within the SLO (no breach callback)', async () => {
    const { j, samples, breaches } = job();
    for (let i = 0; i < 30; i++) await j.tick();
    const lat = samples.map((s) => s.latencyMs).sort((a, b) => a - b);
    const p99 = lat[Math.ceil(0.99 * lat.length) - 1]!;
    expect(p99).toBeLessThanOrEqual(KILLSWITCH_SLO_MS);
    expect(samples.every((s) => s.ok)).toBe(true);
    expect(breaches).toEqual([]);
    await j.close();
  });

  it('fail-closed: a publish the monotonic guard rejects is never delivered -> failed sample at the timeout value + SLO breach', async () => {
    // a newer status version is already stored for the probe tenant, so the probe's (lower) version is dropped
    const blocker = new RedisControlStatusStore(conn());
    await blocker.publish(PROBE, { status: 'ACTIVE', statusVersion: 2n ** 62n });
    const { j, samples, breaches } = job({ timeoutMs: 400 });
    // meanwhile other tenants' changes must not satisfy the probe
    const noise = setInterval(() => {
      void new RedisControlStatusStore(redis).publish(OTHER, {
        status: 'RESTRICTED',
        statusVersion: BigInt(Date.now()),
      });
    }, 50);
    try {
      const s = await j.tick();
      expect(s).toMatchObject({ ok: false, latencyMs: 400, status: 'RESTRICTED' });
    } finally {
      clearInterval(noise);
    }
    expect(samples).toHaveLength(1);
    expect(breaches).toEqual([{ p99Ms: 400, samples: 1, lastOk: false }]);
    // the stored (newer) value was not overwritten
    expect(await redis.get(statusKey(PROBE))).toBe(`ACTIVE:${(2n ** 62n).toString()}`);
    await j.close();
  });

  it('a tenant-status message for another tenant or with the wrong status is ignored by the probe', async () => {
    const { j, samples } = job({ timeoutMs: 400 });
    const store = new RedisControlStatusStore(conn());
    await j.tick(); // subscribes, first sample ok; state: next = ACTIVE
    // block the probe tenant again, then publish "RESTRICTED" for it (wrong status: probe waits for ACTIVE)
    await store.publish(PROBE, { status: 'RESTRICTED', statusVersion: 2n ** 63n });
    const s = await j.tick(); // publishes ACTIVE (dropped by the guard) -> never delivered
    expect(s.ok).toBe(false);
    expect(samples).toHaveLength(2);
    await j.close();
  });
});
