// simulateWorkflow — R0 LLD §11.1 / API-038 dry run (TEST-035 "simulator performs zero writes").
import { describe, expect, it, vi } from 'vitest';
import {
  MAX_SIMULATION_STEPS,
  SandboxedConditionEvaluator,
  simulateWorkflow,
  type ConditionEvaluator,
} from '../public/index.js';

const real = new SandboxedConditionEvaluator({ now: () => 0 }); // deterministic clock (PERF-R0-02)
const approval = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'approval',
  approver: { rule: 'QUEUE', queue: 'HR' },
  ...extra,
});
const end = (id: string, outcome: string) => ({ id, type: 'end', outcome });
const g = (start: string, nodes: unknown[], edges: unknown[]) => ({
  schemaVersion: 1,
  start,
  nodes,
  edges,
});

const simpleApproval = g(
  'a1',
  [approval('a1'), end('ok', 'APPROVED'), end('no', 'REJECTED')],
  [
    { from: 'a1', to: 'ok', when: 'APPROVE' },
    { from: 'a1', to: 'no', when: 'REJECT' },
  ],
);

const conditional = g(
  'c1',
  [
    {
      id: 'c1',
      type: 'condition',
      language: 'JSONLOGIC',
      expression: JSON.stringify({ '>': [{ var: 'days' }, 3] }),
    },
    approval('a1'),
    end('ok', 'APPROVED'),
    end('no', 'REJECTED'),
    end('done', 'COMPLETED'),
  ],
  [
    { from: 'c1', to: 'a1', when: 'TRUE' },
    { from: 'c1', to: 'done', when: 'FALSE' },
    { from: 'a1', to: 'ok', when: 'APPROVE' },
    { from: 'a1', to: 'no', when: 'REJECT' },
  ],
);

const parallel = (mode: 'ALL' | 'ANY') =>
  g(
    'sp',
    [
      { id: 'sp', type: 'parallel_split' },
      { id: 'n1', type: 'notify', templateKey: 'wf.x', to: 'REQUESTER' },
      { id: 'w1', type: 'wait_timer', durationHours: 2 },
      { id: 'j', type: 'join', mode },
      end('done', 'COMPLETED'),
    ],
    [
      { from: 'sp', to: 'n1' },
      { from: 'sp', to: 'w1' },
      { from: 'n1', to: 'j' },
      { from: 'w1', to: 'j' },
      { from: 'j', to: 'done' },
    ],
  );

describe('simulateWorkflow', () => {
  it('approves along the APPROVE edge with a scripted decision', () => {
    const t = simulateWorkflow(
      simpleApproval,
      { context: {}, decisions: [{ decision: 'APPROVE' }] },
      real,
    );
    expect(t.outcome).toBe('APPROVED');
    expect(t.issues).toEqual([]);
    expect(t.steps.map((s) => s.nodeId)).toEqual(['a1', 'ok']);
    expect(t.steps.map((s) => s.step)).toEqual([1, 2]);
  });

  it('rejects along the REJECT edge', () => {
    const t = simulateWorkflow(
      simpleApproval,
      { context: {}, decisions: [{ decision: 'REJECT' }] },
      real,
    );
    expect(t.outcome).toBe('REJECTED');
  });

  it('parks at an approval with no scripted decision (INCOMPLETE / WAITING_FOR_DECISION)', () => {
    const t = simulateWorkflow(simpleApproval, { context: {}, decisions: [] }, real);
    expect(t.outcome).toBe('INCOMPLETE');
    expect(t.steps).toHaveLength(1);
    expect(t.steps[0]!.detail).toEqual({ result: 'WAITING_FOR_DECISION' });
  });

  it('matches decisions by nodeId and does not consume a decision aimed at another node', () => {
    const t = simulateWorkflow(
      simpleApproval,
      {
        context: {},
        decisions: [
          { nodeId: 'other', decision: 'REJECT' },
          { nodeId: 'a1', decision: 'APPROVE' },
        ],
      },
      real,
    );
    expect(t.outcome).toBe('APPROVED');
  });

  it('uses the real condition engine on the synthetic context (TRUE / FALSE branches)', () => {
    const hi = simulateWorkflow(
      conditional,
      { context: { days: 5 }, decisions: [{ decision: 'APPROVE' }] },
      real,
    );
    expect(hi.outcome).toBe('APPROVED');
    expect(hi.steps[0]).toMatchObject({
      nodeId: 'c1',
      type: 'condition',
      detail: { result: true },
    });
    const lo = simulateWorkflow(conditional, { context: { days: 1 }, decisions: [] }, real);
    expect(lo.outcome).toBe('COMPLETED');
    expect(lo.steps[0]!.detail).toEqual({ result: false });
  });

  it('a throwing condition yields outcome ERROR with the error traced', () => {
    const t = simulateWorkflow(
      conditional,
      { context: { days: 1n as unknown as number }, decisions: [] },
      real,
    );
    expect(t.outcome).toBe('ERROR');
    expect(t.steps[0]!.detail).toHaveProperty('error');
  });

  it('ALL join fires on the last arrival only; passes through notify / wait without side effects', () => {
    const t = simulateWorkflow(parallel('ALL'), { context: {}, decisions: [] }, real);
    expect(t.outcome).toBe('COMPLETED');
    const joins = t.steps.filter((s) => s.nodeId === 'j');
    expect(joins.map((s) => s.detail)).toEqual([
      { arrival: 1, fired: false },
      { arrival: 2, fired: true },
    ]);
    expect(t.steps.find((s) => s.nodeId === 'n1')!.detail).toMatchObject({ skipped: true });
    expect(t.steps.find((s) => s.nodeId === 'w1')!.detail).toMatchObject({ skipped: true });
  });

  it('ANY join fires on first arrival', () => {
    const t = simulateWorkflow(parallel('ANY'), { context: {}, decisions: [] }, real);
    expect(t.outcome).toBe('COMPLETED');
    expect(t.steps.filter((s) => s.nodeId === 'j')[0]!.detail).toEqual({ arrival: 1, fired: true });
  });

  it('reports INVALID_GRAPH for a schema failure and does not simulate', () => {
    const t = simulateWorkflow({ schemaVersion: 2 }, { context: {}, decisions: [] }, real);
    expect(t.outcome).toBe('INVALID_GRAPH');
    expect(t.steps).toEqual([]);
    expect(t.issues.length).toBeGreaterThan(0);
    expect(t.issues[0]!.code).toBe('SCHEMA');
  });

  it('reports INVALID_GRAPH for a structural failure (approval without REJECT edge / unreachable node)', () => {
    const bad = g(
      'a1',
      [approval('a1'), end('ok', 'APPROVED'), end('orphan', 'REJECTED')],
      [{ from: 'a1', to: 'ok', when: 'APPROVE' }],
    );
    const t = simulateWorkflow(bad, { context: {}, decisions: [{ decision: 'APPROVE' }] }, real);
    expect(t.outcome).toBe('INVALID_GRAPH');
    expect(t.issues.length).toBeGreaterThan(0);
    expect(t.steps).toEqual([]);
  });

  it('performs no side effects: only the condition engine is touched, and never with a mutated context', () => {
    const evaluate = vi.fn<ConditionEvaluator['evaluate']>(() => true);
    const ctx = { days: 5 };
    const t = simulateWorkflow(
      conditional,
      { context: ctx, decisions: [{ decision: 'APPROVE' }] },
      { evaluate },
    );
    expect(t.outcome).toBe('APPROVED');
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(evaluate.mock.calls[0]![0].context).toBe(ctx);
    expect(ctx).toEqual({ days: 5 });
  });

  it('exposes the 200-step cap', () => {
    expect(MAX_SIMULATION_STEPS).toBe(200);
  });
});
