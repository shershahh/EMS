// Input-validation paths of DelegationService (API-053), WorkflowDefinitionService (API-033..038) and
// WorkflowQueryService (API-039/040), and WorkflowError status mapping. These reject BEFORE any SQL: the tx
// fake throws if touched. The SQL paths are in the *.int.test.ts files.
import { describe, expect, it } from 'vitest';
import {
  DelegationService,
  InProcessWorkflowActionRegistry,
  MAX_DELEGATION_DAYS,
  SandboxedConditionEvaluator,
  stableStringify,
  WorkflowDefinitionService,
  WorkflowError,
  WorkflowQueryService,
  type UserState,
  type WorkflowErrorCode,
  type WorkflowTx,
} from '../public/index.js';

const U = (n: number): string => `0193e0a0-0000-7000-8000-${n.toString().padStart(12, '0')}`;
const T = U(1000);
const NOW = new Date('2026-12-18T00:00:00Z');
const day = 86_400_000;
const untouchedTx = new Proxy(
  {},
  {
    get: () => () => {
      throw new Error('tx must not be touched');
    },
  },
) as unknown as WorkflowTx;

async function codeOf(p: Promise<unknown>): Promise<WorkflowErrorCode | 'NO_THROW' | 'OTHER'> {
  try {
    await p;
  } catch (e) {
    return e instanceof WorkflowError ? e.code : 'OTHER';
  }
  return 'NO_THROW';
}

describe('WorkflowError', () => {
  it.each<[WorkflowErrorCode, number]>([
    ['NO_PUBLISHED_VERSION', 422],
    ['ALREADY_OPEN', 409],
    ['NOT_FOUND', 404],
    ['STALE_VERSION', 409],
    ['INVALID_STATE', 409],
    ['FORBIDDEN_ACTOR', 403],
    ['SOD_VIOLATION', 403],
    ['STEP_UP_REQUIRED', 403],
    ['INVALID_REQUEST', 422],
    ['DUPLICATE', 409],
    ['VERSION_MISMATCH', 412],
    ['PUBLISH_VALIDATION_FAILED', 422],
  ])('%s maps to HTTP %i', (code, status) => {
    expect(new WorkflowError(code, 'm').status).toBe(status);
  });
});

describe('DelegationService.create validation (API-053)', () => {
  const states = (s: UserState | undefined) => ({
    userStates: async (_tx: WorkflowTx, ids: readonly string[]) =>
      new Map(s ? [[ids[0]!, s] as const] : []),
  });
  const svc = (...a: [] | [UserState | undefined]) =>
    new DelegationService(
      states(a.length === 0 ? 'ACTIVE' : a[0]),
      () => NOW,
      () => U(1),
    );
  const base = {
    delegatorUserId: U(1),
    delegateUserId: U(2),
    startsAt: NOW,
    endsAt: new Date(NOW.getTime() + day),
  };
  it('delegator must differ from delegate', async () => {
    expect(await codeOf(svc().create(untouchedTx, T, { ...base, delegateUserId: U(1) }))).toBe(
      'INVALID_REQUEST',
    );
  });
  it('endsAt must be after startsAt', async () => {
    expect(await codeOf(svc().create(untouchedTx, T, { ...base, endsAt: base.startsAt }))).toBe(
      'INVALID_REQUEST',
    );
    expect(
      await codeOf(svc().create(untouchedTx, T, { ...base, endsAt: new Date(NOW.getTime() - 1) })),
    ).toBe('INVALID_REQUEST');
  });
  it(`window may not exceed ${String(MAX_DELEGATION_DAYS)} days (boundary: 90 ok, 90d+1ms rejected)`, async () => {
    const over = new Date(NOW.getTime() + MAX_DELEGATION_DAYS * day + 1);
    expect(await codeOf(svc().create(untouchedTx, T, { ...base, endsAt: over }))).toBe(
      'INVALID_REQUEST',
    );
  });
  it('a window already over is rejected', async () => {
    const past = {
      ...base,
      startsAt: new Date(NOW.getTime() - 2 * day),
      endsAt: new Date(NOW.getTime() - day),
    };
    expect(await codeOf(svc().create(untouchedTx, T, past))).toBe('INVALID_REQUEST');
  });
  it('definitionKeys must be omitted or non-empty', async () => {
    expect(await codeOf(svc().create(untouchedTx, T, { ...base, definitionKeys: [] }))).toBe(
      'INVALID_REQUEST',
    );
  });
  it.each<UserState | undefined>(['INVITED', 'SUSPENDED', 'DEACTIVATED', undefined])(
    'delegate in state %s is rejected',
    async (s) => {
      expect(await codeOf(svc(s).create(untouchedTx, T, base))).toBe('INVALID_REQUEST');
    },
  );
});

describe('WorkflowDefinitionService validation', () => {
  const svc = new WorkflowDefinitionService({
    conditions: new SandboxedConditionEvaluator({ now: () => 0 }), // deterministic clock (PERF-R0-02)
    actions: new InProcessWorkflowActionRegistry(),
  });

  it.each([
    ['non-string key', { key: 5, name: 'n', subjectType: 's' }],
    ['key without dot', { key: 'leave', name: 'n', subjectType: 's' }],
    ['key with uppercase', { key: 'Leave.request', name: 'n', subjectType: 's' }],
    ['key with digits', { key: 'leave.request2', name: 'n', subjectType: 's' }],
    ['key with two dots', { key: 'a.b.c', name: 'n', subjectType: 's' }],
    ['over-long key', { key: `${'a'.repeat(100)}.${'b'.repeat(30)}`, name: 'n', subjectType: 's' }],
    ['blank name', { key: 'custom.flow', name: '  ', subjectType: 's' }],
    ['over-long name', { key: 'custom.flow', name: 'n'.repeat(201), subjectType: 's' }],
    ['blank subjectType', { key: 'custom.flow', name: 'n', subjectType: ' ' }],
    ['over-long subjectType', { key: 'custom.flow', name: 'n', subjectType: 's'.repeat(101) }],
  ])('createDefinition rejects %s before touching the DB', async (_l, input) => {
    expect(await codeOf(svc.createDefinition(untouchedTx, T, input))).toBe('INVALID_REQUEST');
  });

  it.each([0, -1, 201, 1.5, Number.NaN])('listDefinitions rejects limit %s', async (limit) => {
    expect(await codeOf(svc.listDefinitions(untouchedTx, T, { limit }))).toBe('INVALID_REQUEST');
  });

  it.each([
    ['not base64 json', '!!!'],
    ['wrong shape', Buffer.from(JSON.stringify({ x: 1 })).toString('base64url')],
    [
      'key violating the key pattern',
      Buffer.from(JSON.stringify({ k: "x'; DROP" })).toString('base64url'),
    ],
  ])('listDefinitions rejects a cursor that is %s', async (_l, cursor) => {
    expect(await codeOf(svc.listDefinitions(untouchedTx, T, { cursor }))).toBe('INVALID_REQUEST');
  });

  it('isTenantAuthoredKey follows the "custom." prefix rule', () => {
    expect(WorkflowDefinitionService.isTenantAuthoredKey('custom.flow')).toBe(true);
    expect(WorkflowDefinitionService.isTenantAuthoredKey('leave.request')).toBe(false);
    expect(WorkflowDefinitionService.isTenantAuthoredKey('customer.flow')).toBe(false);
  });

  it('stableStringify is key-order independent and drops undefined', () => {
    expect(stableStringify({ b: 1, a: [{ d: 1, c: undefined }] })).toBe(
      stableStringify({ a: [{ d: 1 }], b: 1 }),
    );
    expect(stableStringify({ a: 1, b: 2 })).toBe('{"a":1,"b":2}');
  });
});

describe('WorkflowQueryService validation', () => {
  const q = new WorkflowQueryService();
  it('getInstance: a non-UUID id is NOT_FOUND (no SQL), bad limit / cursor are INVALID_REQUEST', async () => {
    expect(await codeOf(q.getInstance(untouchedTx, T, 'not-a-uuid'))).toBe('NOT_FOUND');
    for (const limit of [0, 501, 1.2])
      expect(await codeOf(q.getInstance(untouchedTx, T, U(1), { limit }))).toBe('INVALID_REQUEST');
    expect(await codeOf(q.getInstance(untouchedTx, T, U(1), { cursor: '%%%' }))).toBe(
      'INVALID_REQUEST',
    );
    // the task-list "inf" sentinel is not a valid event cursor
    const inf = Buffer.from(JSON.stringify({ t: 'inf', id: U(1) })).toString('base64url');
    expect(await codeOf(q.getInstance(untouchedTx, T, U(1), { cursor: inf }))).toBe(
      'INVALID_REQUEST',
    );
  });
  it('instanceSubject / getTask return undefined for a non-UUID id', async () => {
    expect(await q.instanceSubject(untouchedTx, T, 'x')).toBeUndefined();
    expect(await q.getTask(untouchedTx, T, 'x')).toBeUndefined();
  });
  it('listTasks validates status, limit, cursor and the caller id', async () => {
    const me = { kind: 'ME', userId: U(1) } as const;
    expect(await codeOf(q.listTasks(untouchedTx, T, { assignee: me, status: 'BOGUS' }))).toBe(
      'INVALID_REQUEST',
    );
    for (const limit of [0, 201])
      expect(await codeOf(q.listTasks(untouchedTx, T, { assignee: me, limit }))).toBe(
        'INVALID_REQUEST',
      );
    expect(await codeOf(q.listTasks(untouchedTx, T, { assignee: me, cursor: 'zzz' }))).toBe(
      'INVALID_REQUEST',
    );
    expect(
      await codeOf(q.listTasks(untouchedTx, T, { assignee: { kind: 'ME', userId: 'nope' } })),
    ).toBe('INVALID_REQUEST');
  });
});
