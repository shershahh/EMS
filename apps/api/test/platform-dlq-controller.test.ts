// API-067 / API-068 (R0 LLD §7.1): auth, role matrix, Idempotency-Key, body validation, 202, audit + metric.
// Nest on Fastify with fake deps (no Docker); errors go through the production ProblemExceptionFilter.
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DlqReplayRequest, DlqReplayResult } from '@ems/eventing';
import type { PlatformOperator, PlatformRole } from '@ems/identity';
import { ProblemError } from '@ems/kernel';

import {
  PLATFORM_DLQ_DEPS,
  PlatformDlqController,
  type PlatformDlqDeps,
} from '../src/platform-ops/dlq/dlq.controller.js';
import { buildControllerApp } from './support/controller-app.js';

const op = (id: string, roles: PlatformRole[]): PlatformOperator => ({
  id,
  displayName: id,
  roles,
});
const OPERATORS = new Map<string, PlatformOperator>([
  ['sub-super', op('op-super', ['SUPER_ADMIN'])],
  ['sub-sre', op('op-sre', ['PLATFORM_SRE'])],
  ['sub-ro', op('op-ro', ['PLATFORM_READONLY'])],
]);

const RESULT: DlqReplayResult = {
  queue: 'notifications',
  jobId: 'job-1',
  tenantId: 'tenant-1',
  replayJobId: 'job-1__replay1',
  replayCount: 1,
  duplicate: false,
};

let app: NestFastifyApplication;
const list = vi.fn();
const replay = vi.fn<(r: DlqReplayRequest) => Promise<DlqReplayResult>>();
const auditReplay = vi.fn().mockResolvedValue(undefined);
const onReplay = vi.fn();

const deps: PlatformDlqDeps = {
  verifier: {
    verifyPlatform: (t) => {
      if (t === 'ghost') return Promise.resolve({ sub: 'sub-ghost' } as never);
      if (!OPERATORS.has(`sub-${t}`)) throw new ProblemError('AUTH_TOKEN_INVALID');
      return Promise.resolve({ sub: `sub-${t}` } as never);
    },
  },
  directory: { bySubject: (s) => Promise.resolve(OPERATORS.get(s) ?? null) },
  dlq: { list, replay },
  auditReplay,
  onReplay,
  newCorrelationId: () => 'corr-fixed',
};

const auth = (t: string, extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${t}`,
  ...extra,
});
const IK = 'idem-key-12345';
const URL = '/api/v1/platform/dlq/notifications/job-1/replay';

const post = (headers: Record<string, string>, payload: unknown = { reason: 'fixed upstream' }) =>
  app.inject({ method: 'POST', url: URL, headers, payload: payload as never });

beforeAll(async () => {
  app = await buildControllerApp(
    [PlatformDlqController],
    [{ provide: PLATFORM_DLQ_DEPS, useValue: deps }],
  );
});
afterAll(async () => {
  await app.close();
});
beforeEach(() => {
  list.mockReset().mockResolvedValue({ items: [], nextCursor: null });
  replay.mockReset().mockResolvedValue(RESULT);
  auditReplay.mockClear();
  onReplay.mockClear();
});

describe('GET /api/v1/platform/dlq (API-067)', () => {
  it('401 envelope for a missing platform JWT', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/platform/dlq' });
    expect(r.statusCode).toBe(401);
    expect(r.json()).toMatchObject({ code: 'AUTH_TOKEN_MISSING', status: 401 });
    expect(list).not.toHaveBeenCalled();
  });

  it('401 for an invalid JWT and for a malformed Authorization header', async () => {
    const bad = await app.inject({
      method: 'GET',
      url: '/api/v1/platform/dlq',
      headers: auth('nope'),
    });
    expect(bad.statusCode).toBe(401);
    expect(bad.json()).toMatchObject({ code: 'AUTH_TOKEN_INVALID' });
    const mal = await app.inject({
      method: 'GET',
      url: '/api/v1/platform/dlq',
      headers: { authorization: 'Basic abc' },
    });
    expect(mal.statusCode).toBe(401);
  });

  // Unknown operator: the controller (like PlatformController) answers 401 AUTH_TOKEN_INVALID, not 403.
  it('a valid token with no ACTIVE operator row is rejected (401 AUTH_TOKEN_INVALID)', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/v1/platform/dlq',
      headers: auth('ghost'),
    });
    expect(r.statusCode).toBe(401);
    expect(r.json()).toMatchObject({ code: 'AUTH_TOKEN_INVALID' });
    expect(list).not.toHaveBeenCalled();
  });

  it.each([
    ['super', 200],
    ['sre', 200],
    ['ro', 403],
  ])('role matrix: %s -> %i', async (who, status) => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/platform/dlq', headers: auth(who) });
    expect(r.statusCode).toBe(status);
    if (status === 403) expect(r.json()).toMatchObject({ code: 'AUTHZ_FORBIDDEN' });
  });

  it('passes queue, cursor and numeric limit through and returns the page shape', async () => {
    list.mockResolvedValue({
      items: [{ queue: 'notifications', jobId: 'j' }],
      nextCursor: 'c2',
    });
    const r = await app.inject({
      method: 'GET',
      url: '/api/v1/platform/dlq?queue=notifications&cursor=abc&limit=25',
      headers: auth('sre'),
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ items: [{ queue: 'notifications', jobId: 'j' }], nextCursor: 'c2' });
    expect(list).toHaveBeenCalledWith({ queue: 'notifications', cursor: 'abc', limit: 25 });
  });

  it('422 for an invalid queue name or a non-integer limit', async () => {
    const q = await app.inject({
      method: 'GET',
      url: '/api/v1/platform/dlq?queue=BAD%20Q',
      headers: auth('sre'),
    });
    expect(q.statusCode).toBe(422);
    const l = await app.inject({
      method: 'GET',
      url: '/api/v1/platform/dlq?limit=1.5',
      headers: auth('sre'),
    });
    expect(l.statusCode).toBe(422);
    expect(list).not.toHaveBeenCalled();
  });

  it('propagates a 404 from an unknown queue as the problem envelope', async () => {
    list.mockRejectedValue(new ProblemError('NOT_FOUND_RESOURCE'));
    const r = await app.inject({
      method: 'GET',
      url: '/api/v1/platform/dlq?queue=nope',
      headers: auth('sre'),
    });
    expect(r.statusCode).toBe(404);
    expect(r.json()).toMatchObject({ code: 'NOT_FOUND_RESOURCE' });
  });
});

describe('POST /api/v1/platform/dlq/{queue}/{jobId}/replay (API-068)', () => {
  it('401 without a token / invalid token; 401 for an unknown operator', async () => {
    expect((await post({})).statusCode).toBe(401);
    expect((await post(auth('nope', { 'idempotency-key': IK }))).statusCode).toBe(401);
    expect((await post(auth('ghost', { 'idempotency-key': IK }))).statusCode).toBe(401);
    expect(replay).not.toHaveBeenCalled();
  });

  it.each([
    ['super', 403],
    ['ro', 403],
    ['sre', 202],
  ])('replay is PLATFORM_SRE only: %s -> %i', async (who, status) => {
    const r = await post(auth(who, { 'idempotency-key': IK }));
    expect(r.statusCode).toBe(status);
    if (status === 403) expect(replay).not.toHaveBeenCalled();
  });

  it('authorization is checked before the Idempotency-Key (forbidden role, no key -> 403)', async () => {
    expect((await post(auth('ro'))).statusCode).toBe(403);
  });

  it.each([
    ['missing', undefined],
    ['too short (7)', 'abcdefg'],
    ['too long (129)', 'a'.repeat(129)],
    ['illegal characters', 'bad key with spaces'],
  ])('Idempotency-Key %s -> 422 VALIDATION_FAILED', async (_n, key) => {
    const r = await post(auth('sre', key === undefined ? {} : { 'idempotency-key': key }));
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(replay).not.toHaveBeenCalled();
  });

  it('accepts Idempotency-Key at the 8 and 128 character bounds', async () => {
    expect((await post(auth('sre', { 'idempotency-key': 'a'.repeat(8) }))).statusCode).toBe(202);
    expect((await post(auth('sre', { 'idempotency-key': 'a'.repeat(128) }))).statusCode).toBe(202);
  });

  it.each([
    ['missing reason', {}],
    ['empty reason', { reason: '' }],
    ['blank reason', { reason: '   ' }],
    ['reason > 500', { reason: 'x'.repeat(501) }],
    ['non-boolean force', { reason: 'ok', force: 'yes' }],
  ])('body validation: %s -> 422 VALIDATION_FAILED', async (_n, body) => {
    const r = await post(auth('sre', { 'idempotency-key': IK }), body);
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(replay).not.toHaveBeenCalled();
  });

  it('unknown body field -> 422 VALIDATION_UNKNOWN_FIELD', async () => {
    const r = await post(auth('sre', { 'idempotency-key': IK }), { reason: 'ok', extra: 1 });
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ code: 'VALIDATION_UNKNOWN_FIELD' });
  });

  it('reason of exactly 500 chars is accepted', async () => {
    const r = await post(auth('sre', { 'idempotency-key': IK }), { reason: 'x'.repeat(500) });
    expect(r.statusCode).toBe(202);
  });

  it('202 with the result shape; passes key, operator id and force; audits once and counts', async () => {
    const r = await post(auth('sre', { 'idempotency-key': IK }), {
      reason: '  retry after fix ',
      force: true,
    });
    expect(r.statusCode).toBe(202);
    expect(r.json()).toEqual({
      queue: 'notifications',
      jobId: 'job-1',
      replayJobId: 'job-1__replay1',
      replayCount: 1,
    });
    expect(replay).toHaveBeenCalledWith({
      queue: 'notifications',
      jobId: 'job-1',
      idempotencyKey: IK,
      operatorId: 'op-sre',
      force: true,
    });
    expect(onReplay).toHaveBeenCalledWith('notifications');
    expect(auditReplay).toHaveBeenCalledTimes(1);
    expect(auditReplay.mock.calls[0]![0]).toMatchObject({
      operatorId: 'op-sre',
      result: RESULT,
      reason: 'retry after fix',
      force: true,
      correlationId: 'corr-fixed',
    });
  });

  it('omits force when not requested', async () => {
    await post(auth('sre', { 'idempotency-key': IK }));
    expect('force' in replay.mock.calls[0]![0]).toBe(false);
    expect(auditReplay.mock.calls[0]![0]).toMatchObject({ force: false });
  });

  it('a duplicate (idempotent) replay returns 202 but writes no audit row and no metric', async () => {
    replay.mockResolvedValue({ ...RESULT, duplicate: true });
    const r = await post(auth('sre', { 'idempotency-key': IK }));
    expect(r.statusCode).toBe(202);
    expect(auditReplay).not.toHaveBeenCalled();
    expect(onReplay).not.toHaveBeenCalled();
  });

  it('service errors surface as the problem envelope and nothing is audited', async () => {
    replay.mockRejectedValue(new ProblemError('CONFLICT_STATE'));
    const r = await post(auth('sre', { 'idempotency-key': IK }));
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ code: 'CONFLICT_STATE' });
    expect(auditReplay).not.toHaveBeenCalled();
    expect(onReplay).not.toHaveBeenCalled();
  });

  it('404 for a malformed queue or job id without calling the service', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/v1/platform/dlq/Bad_Queue/job-1/replay',
      headers: auth('sre', { 'idempotency-key': IK }),
      payload: { reason: 'x' },
    });
    expect(r.statusCode).toBe(404);
    expect(replay).not.toHaveBeenCalled();
  });
});
