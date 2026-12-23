// API-046 request/get contract (LLD-R0-API-046): bounds, tenant isolation of results, enqueue-failure handling.
import { describe, expect, it } from 'vitest';

import { tenantContext } from '@ems/kernel';

import { VERIFY_MAX_SPAN, VerificationService } from '../application/verification-service.js';
import type {
  VerificationEnqueuer,
  VerificationRecord,
  VerificationStore,
} from '../ports/verification.js';

const T1 = '0190aaaa-0001-7000-8000-000000000001';
const T2 = '0190aaaa-0002-7000-8000-000000000002';
const ID = '0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee';

const ctx = (tenantId: string) =>
  tenantContext({
    tenantId,
    actor: { type: 'USER', id: 'user-1' },
    source: 'JWT',
    correlationId: 'corr-1',
    requestId: 'req-1',
  } as never);

function setup(opts: { failEnqueue?: boolean } = {}) {
  const rows = new Map<string, VerificationRecord>();
  const store: VerificationStore = {
    put: (t, id, r) => {
      rows.set(`${t}:${id}`, r);
      return Promise.resolve();
    },
    get: (t, id) => Promise.resolve(rows.get(`${t}:${id}`) ?? null),
  };
  const enqueued: string[] = [];
  const enqueuer: VerificationEnqueuer = {
    enqueue: (t, id) => {
      if (opts.failEnqueue) return Promise.reject(new Error('queue down'));
      enqueued.push(`${t}:${id}`);
      return Promise.resolve();
    },
  };
  const audited: unknown[] = [];
  const audit = {
    recordSensitiveRead: (_c: unknown, e: unknown) => {
      audited.push(e);
      return Promise.resolve();
    },
  };
  const svc = new VerificationService({
    store,
    enqueuer,
    audit: audit as never,
    newId: () => ID,
    now: () => new Date('2026-12-22T00:00:00Z'),
  });
  return { svc, rows, enqueued, audited };
}

describe('VerificationService.request', () => {
  it('stores PENDING, enqueues the tenant job and audits the request', async () => {
    const { svc, rows, enqueued, audited } = setup();
    expect(await svc.request(ctx(T1), { fromSeq: 1, toSeq: 50 })).toEqual({ id: ID });
    expect(rows.get(`${T1}:${ID}`)?.status).toBe('PENDING');
    expect(enqueued).toEqual([`${T1}:${ID}`]);
    expect(audited).toHaveLength(1);
  });

  it.each([
    [{ fromSeq: 0, toSeq: 5 }],
    [{ fromSeq: 1.5, toSeq: 5 }],
    [{ fromSeq: '1', toSeq: 5 }],
    [{ fromSeq: 10, toSeq: 5 }],
    [{ fromSeq: 1, toSeq: 1 + VERIFY_MAX_SPAN + 1 }],
    [{}],
  ])('rejects invalid bounds %j with VALIDATION_FAILED', async (body) => {
    const { svc, enqueued } = setup();
    await expect(svc.request(ctx(T1), body)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(enqueued).toHaveLength(0);
  });

  it('accepts the maximum span exactly', async () => {
    const { svc } = setup();
    await expect(svc.request(ctx(T1), { fromSeq: 1, toSeq: 1 + VERIFY_MAX_SPAN })).resolves.toEqual(
      { id: ID },
    );
  });

  it('marks the record FAILED(ENQUEUE_FAILED) and rethrows when the queue is down', async () => {
    const { svc, rows } = setup({ failEnqueue: true });
    await expect(svc.request(ctx(T1), { fromSeq: 1, toSeq: 5 })).rejects.toThrow('queue down');
    expect(rows.get(`${T1}:${ID}`)).toMatchObject({ status: 'FAILED', error: 'ENQUEUE_FAILED' });
  });
});

describe('VerificationService.get', () => {
  it('returns the result without requestedBy', async () => {
    const { svc } = setup();
    await svc.request(ctx(T1), { fromSeq: 1, toSeq: 5 });
    const r = await svc.get(ctx(T1), ID);
    expect(r).toMatchObject({ id: ID, status: 'PENDING', fromSeq: 1, toSeq: 5, rowsChecked: 0 });
    expect(r).not.toHaveProperty('requestedBy');
  });

  it("another tenant's id and unknown or malformed ids are 404 NOT_FOUND_RESOURCE", async () => {
    const { svc } = setup();
    await svc.request(ctx(T1), { fromSeq: 1, toSeq: 5 });
    await expect(svc.get(ctx(T2), ID)).rejects.toMatchObject({ code: 'NOT_FOUND_RESOURCE' });
    await expect(svc.get(ctx(T1), '0190aaaa-bbbb-7ccc-8ddd-ffffffffffff')).rejects.toMatchObject({
      code: 'NOT_FOUND_RESOURCE',
    });
    await expect(svc.get(ctx(T1), 'not-a-uuid')).rejects.toMatchObject({
      code: 'NOT_FOUND_RESOURCE',
    });
  });
});
