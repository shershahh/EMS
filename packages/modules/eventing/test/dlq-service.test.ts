// API-067/068 core (R0 LLD §7.1, TEST-066): DlqService over a fake DlqStore and a fake enqueue. No Docker.
import type { EnqueueRequest } from '@ems/kernel';
import { describe, expect, it, vi } from 'vitest';

import {
  DLQ_FORCE_AFTER_MS,
  DlqService,
  MAX_DLQ_REPLAYS,
  replayJobId,
} from '../application/dlq-service.js';
import type { DlqRecord, DlqStore } from '../ports/index.js';

const NOW = Date.parse('2026-06-01T00:00:00Z');
const TENANT = '00000000-0000-7000-8000-0000000000aa';

function rec(over: Partial<DlqRecord> & { jobId: string }): DlqRecord {
  return {
    jobName: 'notify.send',
    tenantId: TENANT,
    permanent: false,
    createdAtMs: NOW - 10_000,
    replays: [],
    payload: { secret: 'PII-PAYLOAD', n: 1 },
    ...over,
  };
}

function setup(data: Record<string, DlqRecord[]>) {
  const state: Record<string, DlqRecord[]> = Object.fromEntries(
    Object.entries(data).map(([k, v]) => [k, [...v]]),
  );
  const store: DlqStore = {
    list: (q, offset, limit) => Promise.resolve((state[q] ?? []).slice(offset, offset + limit)),
    find: (q, id) => Promise.resolve((state[q] ?? []).find((r) => r.jobId === id) ?? null),
    appendReplay: (q, id, key) => {
      const i = (state[q] ?? []).findIndex((r) => r.jobId === id);
      const r = state[q]![i]!;
      state[q]![i] = { ...r, replays: [...r.replays, key] };
      return Promise.resolve();
    },
  };
  const enqueue = vi.fn<(r: EnqueueRequest) => Promise<void>>().mockResolvedValue(undefined);
  const svc = new DlqService({
    store,
    enqueue: { enqueue },
    queues: Object.keys(data),
    now: () => NOW,
  });
  return { svc, enqueue, state };
}

const code = (p: Promise<unknown>) => expect(p).rejects;

describe('DlqService.list (API-067)', () => {
  it('never exposes payloads or the replay idempotency keys', async () => {
    const { svc } = setup({
      notifications: [rec({ jobId: 'a', replays: ['key-aaaa-1'], permanent: true })],
    });
    const page = await svc.list({});
    expect(JSON.stringify(page)).not.toContain('PII-PAYLOAD');
    expect(JSON.stringify(page)).not.toContain('key-aaaa-1');
    expect(Object.keys(page.items[0]!).sort()).toEqual(
      ['ageSeconds', 'errorClass', 'jobId', 'jobName', 'queue', 'replayCount', 'tenantId'].sort(),
    );
    expect(page.items[0]).toMatchObject({
      queue: 'notifications',
      jobId: 'a',
      errorClass: 'PERMANENT',
      replayCount: 1,
      ageSeconds: 10,
    });
  });

  it('classifies non-permanent as RETRIES_EXHAUSTED and clamps negative age to 0', async () => {
    const { svc } = setup({ q1: [rec({ jobId: 'a', createdAtMs: NOW + 5000 })] });
    expect((await svc.list({})).items[0]).toMatchObject({
      errorClass: 'RETRIES_EXHAUSTED',
      ageSeconds: 0,
    });
  });

  it('keeps store order (oldest first) and queue order', async () => {
    const { svc } = setup({
      q1: [rec({ jobId: 'old' }), rec({ jobId: 'new' })],
      q2: [rec({ jobId: 'x' })],
    });
    expect((await svc.list({})).items.map((i) => `${i.queue}/${i.jobId}`)).toEqual([
      'q1/old',
      'q1/new',
      'q2/x',
    ]);
  });

  it('pages with an opaque cursor across queues and ends with null', async () => {
    const { svc } = setup({
      q1: [rec({ jobId: 'a' }), rec({ jobId: 'b' }), rec({ jobId: 'c' })],
      q2: [rec({ jobId: 'd' }), rec({ jobId: 'e' })],
    });
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const p = await svc.list({ limit: 2, ...(cursor ? { cursor } : {}) });
      seen.push(...p.items.map((i) => i.jobId));
      cursor = p.nextCursor ?? undefined;
      pages++;
    } while (cursor && pages < 10);
    expect(seen).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(pages).toBe(3);
  });

  it('filters by queue and rejects an unknown queue with 404 NOT_FOUND_RESOURCE', async () => {
    const { svc } = setup({ q1: [rec({ jobId: 'a' })], q2: [rec({ jobId: 'b' })] });
    expect((await svc.list({ queue: 'q2' })).items.map((i) => i.jobId)).toEqual(['b']);
    await code(svc.list({ queue: 'nope' })).toMatchObject({
      code: 'NOT_FOUND_RESOURCE',
      status: 404,
    });
  });

  it('rejects a malformed cursor with 422 VALIDATION_FAILED', async () => {
    const { svc } = setup({ q1: [rec({ jobId: 'a' })] });
    await code(svc.list({ cursor: 'garbage!!' })).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('caps the limit at 200', async () => {
    const many = Array.from({ length: 250 }, (_, i) => rec({ jobId: `j${String(i)}` }));
    const { svc } = setup({ q1: many });
    const p = await svc.list({ limit: 9999 });
    expect(p.items).toHaveLength(200);
    expect(p.nextCursor).not.toBeNull();
  });
});

describe('DlqService.replay (API-068)', () => {
  const req = {
    queue: 'q1',
    jobId: 'job-1',
    idempotencyKey: 'idem-key-0001',
    operatorId: 'op-9',
  };

  it('404 for an unknown queue and for a missing job', async () => {
    const { svc, enqueue } = setup({ q1: [rec({ jobId: 'other' })] });
    await code(svc.replay({ ...req, queue: 'zzz' })).toMatchObject({ code: 'NOT_FOUND_RESOURCE' });
    await code(svc.replay(req)).toMatchObject({ code: 'NOT_FOUND_RESOURCE', status: 404 });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('re-mints the envelope via EnqueueService for the job tenant with id {jobId}__replay{n}', async () => {
    const payload = { a: 1 };
    const { svc, enqueue } = setup({ q1: [rec({ jobId: 'job-1', jobName: 'x.y', payload })] });
    const r = await svc.replay(req);
    expect(r).toEqual({
      queue: 'q1',
      jobId: 'job-1',
      tenantId: TENANT,
      replayJobId: 'job-1__replay1',
      replayCount: 1,
      duplicate: false,
    });
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledWith({
      queue: 'q1',
      jobName: 'x.y',
      tenantId: TENANT,
      jobId: 'job-1__replay1',
      payload,
      actorId: 'op-9',
    });
    expect(replayJobId('job-1', 2)).toBe('job-1__replay2');
  });

  it('the same Idempotency-Key returns the same result and enqueues once', async () => {
    const { svc, enqueue } = setup({ q1: [rec({ jobId: 'job-1' })] });
    const a = await svc.replay(req);
    const b = await svc.replay(req);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(b).toMatchObject({
      replayJobId: a.replayJobId,
      replayCount: 1,
      tenantId: TENANT,
      duplicate: true,
    });
  });

  it('a duplicate key still answers after the replay limit or age limit (no new work)', async () => {
    const { svc, enqueue, state } = setup({ q1: [rec({ jobId: 'job-1' })] });
    await svc.replay(req);
    state['q1']![0] = {
      ...state['q1']![0]!,
      createdAtMs: NOW - DLQ_FORCE_AFTER_MS - 1,
      replays: [req.idempotencyKey, 'k2-aaaaaa', 'k3-aaaaaa'],
    };
    const r = await svc.replay(req);
    expect(r.duplicate).toBe(true);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('distinct keys count as distinct replays with increasing job ids', async () => {
    const { svc, enqueue } = setup({ q1: [rec({ jobId: 'job-1' })] });
    const r1 = await svc.replay({ ...req, idempotencyKey: 'key-00000001' });
    const r2 = await svc.replay({ ...req, idempotencyKey: 'key-00000002' });
    expect([r1.replayJobId, r2.replayJobId]).toEqual(['job-1__replay1', 'job-1__replay2']);
    expect([r1.replayCount, r2.replayCount]).toEqual([1, 2]);
    expect(enqueue).toHaveBeenCalledTimes(2);
  });

  it('the 4th replay (count > 3) is 409 CONFLICT_STATE and enqueues nothing', async () => {
    const { svc, enqueue } = setup({ q1: [rec({ jobId: 'job-1' })] });
    for (let i = 1; i <= MAX_DLQ_REPLAYS; i++)
      await svc.replay({ ...req, idempotencyKey: `key-0000000${String(i)}` });
    expect(enqueue).toHaveBeenCalledTimes(3);
    await code(svc.replay({ ...req, idempotencyKey: 'key-00000099' })).toMatchObject({
      code: 'CONFLICT_STATE',
      status: 409,
    });
    expect(enqueue).toHaveBeenCalledTimes(3);
  });

  it('older than 25 days without force is 422 VALIDATION_FAILED; with force it succeeds', async () => {
    const old = rec({ jobId: 'job-1', createdAtMs: NOW - DLQ_FORCE_AFTER_MS - 1 });
    const { svc, enqueue } = setup({ q1: [old] });
    await code(svc.replay(req)).toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
    await code(svc.replay({ ...req, force: false })).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(enqueue).not.toHaveBeenCalled();
    const ok = await svc.replay({ ...req, force: true });
    expect(ok.duplicate).toBe(false);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('exactly 25 days old needs no force', async () => {
    const { svc } = setup({ q1: [rec({ jobId: 'job-1', createdAtMs: NOW - DLQ_FORCE_AFTER_MS })] });
    expect((await svc.replay(req)).duplicate).toBe(false);
  });

  it('a dead letter with no tenant or no payload is not replayable (409), nothing enqueued', async () => {
    const a = setup({ q1: [rec({ jobId: 'job-1', tenantId: null })] });
    await code(a.svc.replay(req)).toMatchObject({ code: 'CONFLICT_STATE' });
    const b = setup({ q1: [rec({ jobId: 'job-1', payload: null })] });
    await code(b.svc.replay(req)).toMatchObject({ code: 'CONFLICT_STATE' });
    expect(a.enqueue).not.toHaveBeenCalled();
    expect(b.enqueue).not.toHaveBeenCalled();
  });

  it('does not record the replay when the enqueue fails (a retry may re-issue the same job id)', async () => {
    const { svc, enqueue, state } = setup({ q1: [rec({ jobId: 'job-1' })] });
    enqueue.mockRejectedValueOnce(new Error('redis down'));
    await expect(svc.replay(req)).rejects.toThrow('redis down');
    expect(state['q1']![0]!.replays).toEqual([]);
    const r = await svc.replay(req);
    expect(r.replayJobId).toBe('job-1__replay1');
  });
});
