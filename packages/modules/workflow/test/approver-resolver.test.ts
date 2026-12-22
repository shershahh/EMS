// ApproverResolver — R0 LLD §11.1 fallback chain, TEST-033 (unit half; the SQL half is in workflow-runtime.int.test.ts).
// deactivated -> active delegation -> manager's manager (stub) -> HR queue, with the resolution trace.
import { describe, expect, it, vi } from 'vitest';
import {
  ApproverResolver,
  type ApproverDirectory,
  type AvailabilityPort,
  type UserState,
  type WorkflowNode,
  type WorkflowTx,
} from '../public/index.js';

type ApprovalNode = Extract<WorkflowNode, { type: 'approval' }>;
const U = (n: number): string => `0193e0a0-0000-7000-8000-${n.toString().padStart(12, '0')}`;
const REQ = U(99);
const T = U(1000);

const node = (approver: ApprovalNode['approver']): ApprovalNode => ({
  id: 'a1',
  type: 'approval',
  approver,
  onTimeout: 'ESCALATE',
  requiresStepUp: false,
  distinctFromPrevious: false,
});

interface World {
  holders?: string[];
  managers?: string[];
  states?: Record<string, UserState>;
  delegations?: Record<string, string[]>; // delegator -> delegates
  unavailable?: string[];
}

function setup(w: World) {
  const managersCalls: number[] = [];
  const directory: ApproverDirectory = {
    roleHolders: async () => w.holders ?? [],
    managers: async (_tx, i) => {
      managersCalls.push(i.levels);
      return (w.managers ?? []).slice(0, i.levels);
    },
    userStates: async (_tx, ids) => {
      const m = new Map<string, UserState>();
      for (const id of ids) if (w.states?.[id]) m.set(id, w.states[id]!);
      return m;
    },
    queueMembers: async () => [],
  };
  const availability: AvailabilityPort = {
    isAvailable: async (_tx, u) => !(w.unavailable ?? []).includes(u),
  };
  const tx = {
    $queryRaw: vi.fn(async (_q: TemplateStringsArray, ...v: unknown[]) =>
      (w.delegations?.[v[1] as string] ?? []).map((d) => ({ delegate_user_id: d })),
    ),
  } as unknown as WorkflowTx;
  const resolver = new ApproverResolver(
    directory,
    availability,
    () => new Date('2026-12-18T00:00:00Z'),
  );
  const resolve = (n: ApprovalNode, excludeUserIds?: ReadonlySet<string>) =>
    resolver.resolve(tx, T, {
      definitionKey: 'leave.request',
      subjectType: 'leave_request',
      subjectId: U(500),
      requesterUserId: REQ,
      context: {},
      node: n,
      ...(excludeUserIds ? { excludeUserIds } : {}),
    });
  return { resolve, managersCalls, tx };
}

const roleRule = node({ rule: 'ROLE_IN_SCOPE', roleCode: 'HR_ADMIN', scopeFrom: 'TENANT' });

describe('ApproverResolver', () => {
  it('QUEUE rule assigns the queue directly with a QUEUE trace', async () => {
    const r = await setup({}).resolve(node({ rule: 'QUEUE', queue: 'TENANT_ADMIN' }));
    expect(r).toEqual({
      assigneeQueue: 'TENANT_ADMIN',
      trace: [{ rule: 'QUEUE', result: 'SELECTED' }],
    });
  });

  it('USER rule selects an ACTIVE user (PRIMARY)', async () => {
    const r = await setup({ states: { [U(1)]: 'ACTIVE' } }).resolve(
      node({ rule: 'USER', userId: U(1) }),
    );
    expect(r.assigneeUserId).toBe(U(1));
    expect(r.trace).toEqual([{ rule: 'PRIMARY', candidate: U(1), result: 'SELECTED' }]);
  });

  it('role holders: first eligible in directory order wins, earlier ineligible ones are traced', async () => {
    const r = await setup({
      holders: [U(1), U(2), U(3)],
      states: { [U(1)]: 'SUSPENDED', [U(2)]: 'ACTIVE', [U(3)]: 'ACTIVE' },
    }).resolve(roleRule);
    expect(r.assigneeUserId).toBe(U(2));
    expect(r.trace).toEqual([
      { rule: 'PRIMARY', candidate: U(1), result: 'INACTIVE' },
      { rule: 'PRIMARY', candidate: U(2), result: 'SELECTED' },
    ]);
  });

  it('a user absent from the directory is treated as unavailable (INACTIVE)', async () => {
    const r = await setup({ holders: [U(1)], states: {} }).resolve(roleRule);
    expect(r.trace[0]).toEqual({ rule: 'PRIMARY', candidate: U(1), result: 'INACTIVE' });
    expect(r.assigneeQueue).toBe('HR');
  });

  it.each(['INVITED', 'SUSPENDED', 'DEACTIVATED'] as const)('skips a %s candidate', async (s) => {
    const r = await setup({ holders: [U(1)], states: { [U(1)]: s } }).resolve(roleRule);
    expect(r.trace[0]!.result).toBe('INACTIVE');
    expect(r.assigneeUserId).toBeUndefined();
  });

  it('SoD: the requester is never selected as approver', async () => {
    const r = await setup({ holders: [REQ], states: { [REQ]: 'ACTIVE' } }).resolve(roleRule);
    expect(r.trace[0]).toEqual({ rule: 'PRIMARY', candidate: REQ, result: 'REQUESTER' });
    expect(r.assigneeUserId).toBeUndefined();
    expect(r.assigneeQueue).toBe('HR');
  });

  it('skips a candidate on leave (AvailabilityPort)', async () => {
    const r = await setup({
      holders: [U(1), U(2)],
      states: { [U(1)]: 'ACTIVE', [U(2)]: 'ACTIVE' },
      unavailable: [U(1)],
    }).resolve(roleRule);
    expect(r.assigneeUserId).toBe(U(2));
    expect(r.trace[0]!.result).toBe('ON_LEAVE');
  });

  it('excludeUserIds (escalation / JOB-023 re-resolution) skips that user', async () => {
    const r = await setup({
      holders: [U(1), U(2)],
      states: { [U(1)]: 'ACTIVE', [U(2)]: 'ACTIVE' },
    }).resolve(roleRule, new Set([U(1)]));
    expect(r.assigneeUserId).toBe(U(2));
    expect(r.trace[0]!.result).toBe('EXCLUDED');
  });

  describe('fallback chain (TEST-033)', () => {
    it('inactive primary -> active delegation of that (active) delegator', async () => {
      // The delegator must itself be ACTIVE to delegate; an on-leave primary delegates to U(5).
      const r = await setup({
        holders: [U(1)],
        states: { [U(1)]: 'ACTIVE', [U(5)]: 'ACTIVE' },
        unavailable: [U(1)],
        delegations: { [U(1)]: [U(5)] },
      }).resolve(roleRule);
      expect(r.assigneeUserId).toBe(U(5));
      expect(r.trace).toEqual([
        { rule: 'PRIMARY', candidate: U(1), result: 'ON_LEAVE' },
        { rule: 'DELEGATE', candidate: U(1), delegate: U(5), result: 'SELECTED' },
      ]);
    });

    it('a deactivated delegator cannot delegate (delegation ignored)', async () => {
      const s = setup({
        holders: [U(1)],
        states: { [U(1)]: 'DEACTIVATED', [U(5)]: 'ACTIVE' },
        delegations: { [U(1)]: [U(5)] },
      });
      const r = await s.resolve(roleRule);
      expect(r.assigneeUserId).toBeUndefined();
      expect(r.trace.some((t) => t.rule === 'DELEGATE')).toBe(false);
      expect(r.assigneeQueue).toBe('HR');
    });

    it("the requester's delegation cannot be used to approve their own request", async () => {
      const r = await setup({
        holders: [REQ],
        states: { [REQ]: 'ACTIVE', [U(5)]: 'ACTIVE' },
        delegations: { [REQ]: [U(5)] },
      }).resolve(roleRule);
      expect(r.trace.some((t) => t.rule === 'DELEGATE')).toBe(false);
      expect(r.assigneeUserId).toBeUndefined();
    });

    it('a delegate that is inactive / the requester is rejected in the trace and the chain continues', async () => {
      const r = await setup({
        holders: [U(1)],
        states: { [U(1)]: 'ACTIVE', [U(5)]: 'DEACTIVATED', [REQ]: 'ACTIVE' },
        unavailable: [U(1)],
        delegations: { [U(1)]: [U(5), REQ] },
      }).resolve(roleRule);
      expect(r.trace.filter((t) => t.rule === 'DELEGATE').map((t) => t.result)).toEqual([
        'INACTIVE',
        'REQUESTER',
      ]);
      expect(r.assigneeQueue).toBe('HR');
    });

    it("no delegation -> manager's manager stub (R0 directory returns []) -> HR queue with trace", async () => {
      const s = setup({ holders: [U(1)], states: { [U(1)]: 'DEACTIVATED' }, managers: [] });
      const r = await s.resolve(roleRule);
      expect(r.assigneeQueue).toBe('HR');
      expect(r.assigneeUserId).toBeUndefined();
      expect(r.trace).toEqual([
        { rule: 'PRIMARY', candidate: U(1), result: 'INACTIVE' },
        { rule: 'MANAGERS_MANAGER', result: 'NONE' },
        { rule: 'HR_QUEUE', result: 'SELECTED' },
      ]);
      expect(s.managersCalls).toEqual([2]); // non-MANAGER rules: the requester's 2nd manager
    });

    it("manager's manager is selected when the directory provides a chain", async () => {
      const s = setup({
        holders: [U(1)],
        states: { [U(1)]: 'DEACTIVATED', [U(7)]: 'ACTIVE', [U(8)]: 'ACTIVE' },
        managers: [U(7), U(8)],
      });
      const r = await s.resolve(roleRule);
      expect(r.assigneeUserId).toBe(U(8));
      expect(r.trace.at(-1)).toEqual({
        rule: 'MANAGERS_MANAGER',
        candidate: U(8),
        result: 'SELECTED',
      });
    });

    it('MANAGER rule asks for levels+1 managers in the fallback', async () => {
      const s = setup({ managers: [] });
      const r = await s.resolve(node({ rule: 'MANAGER', levels: 2 }));
      expect(r.assigneeQueue).toBe('HR');
      // once for the primary chain (levels), once for manager's manager (levels + 1)
      expect(s.managersCalls).toEqual([2, 3]);
    });
  });

  describe('activeDelegates (SQL contract)', () => {
    it('binds tenant, delegator, now and definition key into the query', async () => {
      const s = setup({ delegations: { [U(1)]: [U(5)] } });
      const resolver = new ApproverResolver(
        {
          roleHolders: async () => [],
          managers: async () => [],
          userStates: async () => new Map(),
          queueMembers: async () => [],
        },
        { isAvailable: async () => true },
        () => new Date('2026-12-18T00:00:00Z'),
      );
      const out = await resolver.activeDelegates(s.tx, T, U(1), 'leave.request');
      expect(out).toEqual([U(5)]);
      const calls = (s.tx.$queryRaw as unknown as ReturnType<typeof vi.fn>).mock.calls;
      expect(calls[0]!.slice(1)).toEqual([
        T,
        U(1),
        '2026-12-18T00:00:00.000Z',
        '2026-12-18T00:00:00.000Z',
        'leave.request',
      ]);
      const sql = (calls[0]![0] as string[]).join('?');
      expect(sql).toContain("status = 'ACTIVE'");
      expect(sql).toContain('starts_at <=');
      expect(sql).toContain('ends_at >');
    });
  });
});
