// Integration test (needs Docker): BullMqDlqStore + DlqService (R0 LLD API-067/068, TEST-066) against a real
// Redis. Dead letters are produced by the real `createEventWorker` failure path (not hand-built), the replay
// is minted by the real EnqueueService and lands in the real source queue.
import { randomBytes, randomUUID } from 'node:crypto';

import { EnqueueService, StaticEnvelopeKeyring, uuidv7 } from '@ems/kernel';
import { Queue } from 'bullmq';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  BullMqDlqStore,
  BullMqPublisher,
  DlqService,
  PermanentJobError,
  createEventWorker,
  replayJobId,
  type DeadLetter,
} from '../public/index.js';

const REDIS_IMAGE =
  'redis:7.4.7-alpine@sha256:02f2cc4882f8bf87c79a220ac958f58c700bdec0dfb9b9ea61b62fb0e8f1bfcf';
const keyring = new StaticEnvelopeKeyring('k1', { k1: randomBytes(32) });
const SECRET = 'PII-SECRET-PAYLOAD';

async function until<T>(fn: () => Promise<T | undefined | false>, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe('BullMqDlqStore + DlqService on real Redis', () => {
  let redisC: StartedTestContainer;
  let publisher: BullMqPublisher;
  let store: BullMqDlqStore;
  let enqueue: EnqueueService;
  const conn = () => ({
    host: redisC.getHost(),
    port: redisC.getMappedPort(6379),
    maxRetriesPerRequest: null,
  });
  const extraQueues: Queue[] = [];

  /** Runs jobs through a real worker that fails permanently, so they land in `{queue}.dlq`. */
  async function seedDeadLetters(
    queue: string,
    jobs: { id: string; tenantId: string; name?: string }[],
  ): Promise<void> {
    const letters: DeadLetter[] = [];
    const w = createEventWorker({
      queue,
      connection: conn(),
      onDeadLetter: (d) => letters.push(d),
      processor: () => Promise.reject(new PermanentJobError('boom')),
    });
    for (const j of jobs) {
      await enqueue.enqueue({
        queue,
        jobName: j.name ?? 'notify.send',
        tenantId: j.tenantId,
        jobId: j.id,
        payload: { secret: SECRET, id: j.id },
        actorId: 'sys',
        attempts: 1,
      });
      await until(async () => letters.length >= jobs.indexOf(j) + 1 && true);
      await new Promise((r) => setTimeout(r, 5)); // distinct createdAt ordering
    }
    await w.close();
  }

  const service = (queues: string[], now?: () => number) =>
    new DlqService({ store, enqueue, queues, ...(now ? { now } : {}) });

  beforeAll(async () => {
    redisC = await new GenericContainer(REDIS_IMAGE)
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
      .start();
    publisher = new BullMqPublisher(conn());
    store = new BullMqDlqStore(conn());
    enqueue = new EnqueueService({ port: publisher, keyring });
  });
  afterAll(async () => {
    for (const q of extraQueues) await q.close().catch(() => undefined);
    await store?.close();
    await publisher?.close();
    await redisC?.stop();
  });

  it('empty queue: list = [], find = null, size = 0', async () => {
    expect(await store.list('q-empty', 0, 10)).toEqual([]);
    expect(await store.find('q-empty', 'nope')).toBeNull();
    expect(await store.size('q-empty')).toBe(0);
  });

  it('list pages oldest-first with stable offsets; find/size reflect dead letters from the real worker', async () => {
    const q = 'q-list';
    const T = uuidv7();
    const ids = ['j1', 'j2', 'j3', 'j4', 'j5'];
    await seedDeadLetters(
      q,
      ids.map((id) => ({ id, tenantId: T })),
    );

    expect(await store.size(q)).toBe(5);
    const all = await store.list(q, 0, 100);
    expect(all.map((r) => r.jobId)).toEqual(ids);
    expect(all[0]).toMatchObject({
      jobName: 'notify.send',
      tenantId: T,
      permanent: true,
      replays: [],
      payload: { secret: SECRET, id: 'j1' },
    });
    expect(all[0]!.createdAtMs).toBeLessThanOrEqual(all[4]!.createdAtMs);

    const p1 = await store.list(q, 0, 2);
    const p2 = await store.list(q, 2, 2);
    const p3 = await store.list(q, 4, 2);
    expect([...p1, ...p2, ...p3].map((r) => r.jobId)).toEqual(ids);
    expect(p3).toHaveLength(1);
    expect(await store.list(q, 5, 2)).toEqual([]);

    expect((await store.find(q, 'j3'))?.jobId).toBe('j3');
    expect(await store.find(q, 'missing')).toBeNull();
    // the id convention is dlq__{queue}__{jobId}
    const raw = new Queue(`${q}.dlq`, { connection: conn() });
    extraQueues.push(raw);
    expect(await raw.getJob('dlq__q-list__j3')).toBeTruthy();
  });

  it('size counts every state (waiting, delayed, completed, failed)', async () => {
    const q = 'q-size';
    const raw = new Queue(`${q}.dlq`, { connection: conn() });
    extraQueues.push(raw);
    const entry = (id: string) => ({
      jobId: id,
      jobName: 'x',
      permanent: false,
      data: { payload: {}, envelope: { tenantId: uuidv7() } },
    });
    await raw.add('dlq.entry', entry('w'), { jobId: `dlq__${q}__w` });
    await raw.add('dlq.entry', entry('d'), { jobId: `dlq__${q}__d`, delay: 60_000 });
    expect(await store.size(q)).toBe(2);
    // a completed DLQ entry (taken by a consumer) still counts
    const { Worker } = await import('bullmq');
    const done = new Worker(`${q}.dlq`, () => Promise.resolve(), { connection: conn() });
    await until(async () => (await raw.getJobCounts('completed')).completed === 1 && true);
    await done.close();
    expect(await store.size(q)).toBe(2);
    expect((await raw.getJobCounts('delayed')).delayed).toBe(1);
  });

  it('records without jobId/jobName are skipped, tenant-less ones map to tenantId null', async () => {
    const q = 'q-odd';
    const raw = new Queue(`${q}.dlq`, { connection: conn() });
    extraQueues.push(raw);
    await raw.add('dlq.entry', { garbage: true }, { jobId: `dlq__${q}__g` });
    await raw.add(
      'dlq.entry',
      { jobId: 'ok', jobName: 'n', data: null },
      { jobId: `dlq__${q}__ok` },
    );
    const rows = await store.list(q, 0, 10);
    expect(rows.map((r) => r.jobId)).toEqual(['ok']);
    expect(rows[0]).toMatchObject({ tenantId: null, payload: null, permanent: false });
  });

  it('appendReplay persists keys on the DLQ job; a missing job is a no-op', async () => {
    const q = 'q-append';
    await seedDeadLetters(q, [{ id: 'a1', tenantId: uuidv7() }]);
    await store.appendReplay(q, 'a1', 'key-1');
    await store.appendReplay(q, 'a1', 'key-2');
    expect((await store.find(q, 'a1'))?.replays).toEqual(['key-1', 'key-2']);
    await expect(store.appendReplay(q, 'ghost', 'k')).resolves.toBeUndefined();
    expect(await store.size(q)).toBe(1);
  });

  it('DlqService.list never exposes payloads or idempotency keys and pages across queues', async () => {
    const qa = 'q-svc-a';
    const qb = 'q-svc-b';
    const T = uuidv7();
    await seedDeadLetters(qa, [
      { id: 'a1', tenantId: T },
      { id: 'a2', tenantId: T },
    ]);
    await seedDeadLetters(qb, [{ id: 'b1', tenantId: T }]);
    await store.appendReplay(qa, 'a1', 'idem-secret-key-1');
    const svc = service([qa, qb]);

    const page = await svc.list({ limit: 2 });
    expect(page.items.map((i) => `${i.queue}/${i.jobId}`)).toEqual([`${qa}/a1`, `${qa}/a2`]);
    expect(page.nextCursor).not.toBeNull();
    const page2 = await svc.list({ limit: 2, cursor: page.nextCursor! });
    expect(page2.items.map((i) => `${i.queue}/${i.jobId}`)).toEqual([`${qb}/b1`]);
    expect(page2.nextCursor).toBeNull();

    const json = JSON.stringify([page, page2]);
    expect(json).not.toContain(SECRET);
    expect(json).not.toContain('idem-secret-key-1');
    expect(page.items[0]).toMatchObject({
      errorClass: 'PERMANENT',
      replayCount: 1,
      tenantId: T,
    });
    expect(Object.keys(page.items[0]!).sort()).toEqual(
      ['ageSeconds', 'errorClass', 'jobId', 'jobName', 'queue', 'replayCount', 'tenantId'].sort(),
    );
    await expect(svc.list({ queue: 'unknown' })).rejects.toMatchObject({
      code: 'NOT_FOUND_RESOURCE',
    });
  });

  it('replay end to end: re-enqueues a signed job in the source queue, idempotent per key, capped at 3', async () => {
    const q = 'q-replay';
    const T = uuidv7();
    await seedDeadLetters(q, [{ id: 'r1', tenantId: T }]);
    const svc = service([q]);
    const raw = new Queue(q, { connection: conn() });
    extraQueues.push(raw);
    const base = { queue: q, jobId: 'r1', operatorId: randomUUID() };

    const r1 = await svc.replay({ ...base, idempotencyKey: 'key-replay-0001' });
    expect(r1).toMatchObject({
      replayJobId: replayJobId('r1', 1),
      replayCount: 1,
      duplicate: false,
      tenantId: T,
    });
    const job = await raw.getJob(replayJobId('r1', 1));
    expect(job).toBeTruthy();
    const data = job!.data as {
      payload: { secret: string };
      envelope: { tenantId: string; actorId: string };
    };
    expect(data.payload.secret).toBe(SECRET);
    expect(data.envelope.tenantId).toBe(T);
    expect(data.envelope.actorId).toBe(base.operatorId);
    expect(job!.name).toBe('notify.send');
    expect((await store.find(q, 'r1'))?.replays).toEqual(['key-replay-0001']);

    // same key again: duplicate, nothing new enqueued
    const dup = await svc.replay({ ...base, idempotencyKey: 'key-replay-0001' });
    expect(dup).toMatchObject({ duplicate: true, replayJobId: r1.replayJobId, replayCount: 1 });
    expect(await raw.getJob(replayJobId('r1', 2))).toBeFalsy();

    await svc.replay({ ...base, idempotencyKey: 'key-replay-0002' });
    await svc.replay({ ...base, idempotencyKey: 'key-replay-0003' });
    await expect(svc.replay({ ...base, idempotencyKey: 'key-replay-0004' })).rejects.toMatchObject({
      code: 'CONFLICT_STATE',
    });
    expect(await raw.getJob(replayJobId('r1', 4))).toBeFalsy();
    // a duplicate key still answers after the cap
    expect((await svc.replay({ ...base, idempotencyKey: 'key-replay-0002' })).duplicate).toBe(true);
    // unknown job
    await expect(
      svc.replay({ ...base, jobId: 'nope', idempotencyKey: 'key-replay-0009' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND_RESOURCE' });
  });

  it('replay of a dead letter older than 25 days needs force (clock injected)', async () => {
    const q = 'q-replay-old';
    await seedDeadLetters(q, [{ id: 'o1', tenantId: uuidv7() }]);
    const future = () => Date.now() + 26 * 86_400_000;
    const svc = service([q], future);
    const base = { queue: q, jobId: 'o1', operatorId: randomUUID() };
    await expect(svc.replay({ ...base, idempotencyKey: 'key-old-00001' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    const ok = await svc.replay({ ...base, idempotencyKey: 'key-old-00001', force: true });
    expect(ok.duplicate).toBe(false);
  });
});
