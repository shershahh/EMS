// Integration test (needs Docker): JOB-019 / API-066 KMS telemetry on the REAL stack — LocalStack KMS
// (inventory through AwsKmsInventoryReader) and redis:7.4.7 (RedisKmsTelemetryStore). Covers key counts by
// class/env/region, atomic accumulation of request counters under concurrency, month rollover, TTLs,
// KmsTelemetryQuery cost/quota maths on stored data. LocalStack is not proof of real AWS KMS behaviour.
import { CreateKeyCommand, KMS } from '@aws-sdk/client-kms';
import { connect, type Socket } from 'node:net';

import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { KmsTelemetryQuery, collectKmsTelemetry, utcMonth } from '../application/kms-telemetry.js';
import { KmsRequestTally } from '../infrastructure/kms-aws.js';
import {
  AwsKmsInventoryReader,
  KMS_TELEMETRY_TTL_SECONDS,
  RedisKmsTelemetryStore,
} from '../infrastructure/kms-telemetry.js';

const LOCALSTACK_IMAGE =
  'localstack/localstack:4.9.2@sha256:59373b4a27dba3ec15c4db0b7455f0cb68c8a42300e2cbbe362b440f9a131697';
const REDIS_IMAGE =
  'redis:7.4.7-alpine@sha256:02f2cc4882f8bf87c79a220ac958f58c700bdec0dfb9b9ea61b62fb0e8f1bfcf';
const REGION = 'ap-south-1';
const DR_REGION = 'ap-south-2';
const CREDENTIALS = { accessKeyId: 'test', secretAccessKey: 'test' }; // LocalStack only

type Resp = string | number | null | Resp[];

/**
 * Minimal RESP2 client over a real TCP connection to the Redis container. @ems/crypto has no ioredis
 * dependency (the adapter's `TelemetryRedis` port is structural), so the test speaks the wire protocol
 * itself; commands are pipelined and answered in order.
 */
class Redis {
  private buf = Buffer.alloc(0);
  private readonly waiting: { ok: (v: Resp) => void; fail: (e: Error) => void }[] = [];
  private readonly sock: Socket;
  constructor(opts: { host: string; port: number }) {
    this.sock = connect(opts.port, opts.host);
    this.sock.on('data', (d) => {
      this.buf = Buffer.concat([this.buf, d as Buffer]);
      for (;;) {
        const r = this.parse(0);
        if (!r) return;
        this.buf = this.buf.subarray(r.end);
        const w = this.waiting.shift();
        if (r.err) w?.fail(new Error(String(r.value)));
        else w?.ok(r.value);
      }
    });
  }
  private parse(o: number): { value: Resp; end: number; err?: boolean } | null {
    const nl = this.buf.indexOf('\r\n', o);
    if (nl < 0) return null;
    const type = String.fromCharCode(this.buf[o]!);
    const line = this.buf.subarray(o + 1, nl).toString('utf8');
    const next = nl + 2;
    if (type === '+') return { value: line, end: next };
    if (type === '-') return { value: line, end: next, err: true };
    if (type === ':') return { value: Number(line), end: next };
    if (type === '$') {
      const n = Number(line);
      if (n < 0) return { value: null, end: next };
      if (this.buf.length < next + n + 2) return null;
      return { value: this.buf.subarray(next, next + n).toString('utf8'), end: next + n + 2 };
    }
    const n = Number(line);
    const items: Resp[] = [];
    let end = next;
    for (let i = 0; i < n; i++) {
      const r = this.parse(end);
      if (!r) return null;
      items.push(r.value);
      end = r.end;
    }
    return { value: items, end };
  }
  private cmd(...args: (string | number)[]): Promise<Resp> {
    return new Promise((ok, fail) => {
      this.waiting.push({ ok, fail });
      const parts = args.map((a) => {
        const s = String(a);
        return `$${String(Buffer.byteLength(s))}\r\n${s}\r\n`;
      });
      this.sock.write(`*${String(args.length)}\r\n${parts.join('')}`);
    });
  }
  async get(key: string): Promise<string | null> {
    return (await this.cmd('GET', key)) as string | null;
  }
  async set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown> {
    return this.cmd('SET', key, value, mode, seconds);
  }
  async hincrby(key: string, field: string, by: number): Promise<number> {
    return (await this.cmd('HINCRBY', key, field, by)) as number;
  }
  async hgetall(key: string): Promise<Record<string, string>> {
    const a = (await this.cmd('HGETALL', key)) as string[];
    const o: Record<string, string> = {};
    for (let i = 0; i < a.length; i += 2) o[a[i]!] = a[i + 1]!;
    return o;
  }
  async expire(key: string, seconds: number): Promise<number> {
    return (await this.cmd('EXPIRE', key, seconds)) as number;
  }
  async ttl(key: string): Promise<number> {
    return (await this.cmd('TTL', key)) as number;
  }
  async keys(pattern: string): Promise<string[]> {
    return (await this.cmd('KEYS', pattern)) as string[];
  }
  quit(): Promise<void> {
    this.sock.destroy();
    return Promise.resolve();
  }
}

describe('KMS telemetry on LocalStack KMS + real Redis', () => {
  let localstack: StartedTestContainer;
  let redisC: StartedTestContainer;
  let redis: Redis;
  let kms: Map<string, KMS>;
  let store: RedisKmsTelemetryStore;

  async function makeKey(client: KMS, alias?: string): Promise<void> {
    const out = await client.send(new CreateKeyCommand({ KeySpec: 'SYMMETRIC_DEFAULT' }));
    if (alias) await client.createAlias({ AliasName: alias, TargetKeyId: out.KeyMetadata!.KeyId! });
  }

  beforeAll(async () => {
    [localstack, redisC] = await Promise.all([
      new GenericContainer(LOCALSTACK_IMAGE)
        .withEnvironment({ SERVICES: 'kms' })
        .withExposedPorts(4566)
        .withWaitStrategy(Wait.forLogMessage('Ready.'))
        .start(),
      new GenericContainer(REDIS_IMAGE)
        .withExposedPorts(6379)
        .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
        .start(),
    ]);
    const endpoint = `http://${localstack.getHost()}:${localstack.getMappedPort(4566)}`;
    kms = new Map(
      [REGION, DR_REGION].map((r) => [
        r,
        new KMS({ region: r, endpoint, credentials: CREDENTIALS }),
      ]),
    );
    redis = new Redis({ host: redisC.getHost(), port: redisC.getMappedPort(6379) });
    store = new RedisKmsTelemetryStore(redis);

    const primary = kms.get(REGION)!;
    await makeKey(primary, 'alias/ems/test/t/tenant-1/kek-a');
    await makeKey(primary, 'alias/ems/test/t/tenant-1/kek-b');
    await makeKey(primary, 'alias/ems/test/t/tenant-2/kek-a');
    await makeKey(primary, 'alias/ems/test/platform/class-c');
    await makeKey(primary); // un-aliased -> class "other"
    await makeKey(kms.get(DR_REGION)!, 'alias/ems/test/t/tenant-1/kek-a');
  }, 240_000);

  afterAll(async () => {
    await redis?.quit().catch(() => undefined);
    await localstack?.stop();
    await redisC?.stop();
  });

  it('inventory counts keys by region, class and env from the alias convention', async () => {
    const reader = new AwsKmsInventoryReader(kms, () => new Date('2026-12-22T10:00:00Z'));
    const snap = await reader.inventory();
    expect(snap.collectedAt).toBe('2026-12-22T10:00:00.000Z');
    expect(snap.byRegion).toEqual({ [REGION]: 5, [DR_REGION]: 1 });
    expect(snap.total).toBe(6);
    expect(snap.byClass).toEqual({ A: 3, B: 1, C: 1, other: 1 });
    expect(snap.byEnv).toEqual({ test: 5 });
  });

  it('collectKmsTelemetry saves the snapshot and drains the tally into the monthly counters (idempotent snapshot)', async () => {
    const now = () => new Date('2026-11-15T12:00:00Z');
    const tally = new KmsRequestTally();
    for (let i = 0; i < 7; i++) tally.record('ok');
    tally.record('throttled');
    tally.record('error');
    const deps = {
      inventory: new AwsKmsInventoryReader(kms, now),
      store,
      drainTally: () => tally.drain(),
      now,
    };
    const s1 = await collectKmsTelemetry(deps);
    expect(await store.loadSnapshot('2026-11')).toEqual(s1);
    expect(await store.loadRequests('2026-11')).toEqual({ requests: 9, throttled: 1 });

    // re-run: snapshot is replaced (not duplicated), an empty drain adds nothing
    await collectKmsTelemetry(deps);
    expect(await store.loadRequests('2026-11')).toEqual({ requests: 9, throttled: 1 });
    expect(await redis.keys('crypto:kms:telemetry:snapshot:2026-11')).toHaveLength(1);

    tally.record('ok');
    await collectKmsTelemetry(deps);
    expect(await store.loadRequests('2026-11')).toEqual({ requests: 10, throttled: 1 });
  });

  it('addRequests accumulates atomically across concurrent callers (and separate store instances)', async () => {
    const other = new RedisKmsTelemetryStore(
      new Redis({ host: redisC.getHost(), port: redisC.getMappedPort(6379) }),
    );
    const m = '2026-10';
    await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        (i % 2 ? store : other).addRequests(m, { requests: 3, throttled: i % 10 === 0 ? 1 : 0 }),
      ),
    );
    expect(await store.loadRequests(m)).toEqual({ requests: 300, throttled: 10 });
  });

  it('month rollover keeps months independent; a missing month loads zero / null', async () => {
    const dec = () => new Date('2026-12-31T23:59:59Z');
    const jan = () => new Date('2027-01-01T00:00:00Z');
    expect([utcMonth(dec()), utcMonth(jan())]).toEqual(['2026-12', '2027-01']);
    const tally = new KmsRequestTally();
    tally.record('ok');
    tally.record('ok');
    const mk = (now: () => Date) => ({
      inventory: new AwsKmsInventoryReader(kms, now),
      store,
      drainTally: () => tally.drain(),
      now,
    });
    await collectKmsTelemetry(mk(dec));
    tally.record('ok');
    await collectKmsTelemetry(mk(jan));
    expect(await store.loadRequests('2026-12')).toEqual({ requests: 2, throttled: 0 });
    expect(await store.loadRequests('2027-01')).toEqual({ requests: 1, throttled: 0 });
    expect(await store.loadSnapshot('2027-01')).not.toBeNull();
    expect(await store.loadSnapshot('2030-05')).toBeNull();
    expect(await store.loadRequests('2030-05')).toEqual({ requests: 0, throttled: 0 });
  });

  it('keys carry the 100-day TTL', async () => {
    const ttl = await redis.ttl('crypto:kms:telemetry:requests:2026-10');
    expect(ttl).toBeGreaterThan(KMS_TELEMETRY_TTL_SECONDS - 120);
    expect(ttl).toBeLessThanOrEqual(KMS_TELEMETRY_TTL_SECONDS);
    expect(await redis.ttl('crypto:kms:telemetry:snapshot:2026-11')).toBeGreaterThan(
      KMS_TELEMETRY_TTL_SECONDS - 120,
    );
  });

  it('KmsTelemetryQuery builds the DTO from the stored data: quota ratio and configured-price cost', async () => {
    const now = () => new Date('2026-11-20T00:00:00Z');
    const q = new KmsTelemetryQuery(
      store,
      { keyMonthlyPrice: 1, requestPrice: 0.01, currency: 'USD' },
      12,
      now,
    );
    const dto = await q.get(); // defaults to the current UTC month = 2026-11
    expect(dto).toMatchObject({
      month: '2026-11',
      keys: { total: 6, byRegion: { [REGION]: 5, [DR_REGION]: 1 } },
      quota: { keyLimit: 12, keyUsed: 6, keyUseRatio: 0.5 },
      requests: { total: 10, throttled: 1 },
      cost: { status: 'ESTIMATED', currency: 'USD', estimate: 6.1 },
    });
    expect(await q.get('2030-05')).toBeNull();
    await expect(q.get('2026-13')).rejects.toThrow(TypeError);
    // no prices / no limit configured: nothing invented
    const bare = await new KmsTelemetryQuery(store, {}, null, now).get('2026-11');
    expect(bare?.cost).toMatchObject({ status: 'PRICE_NOT_CONFIGURED', estimate: null });
    expect(bare?.quota).toEqual({ keyLimit: null, keyUsed: 6, keyUseRatio: null });
  });
});
