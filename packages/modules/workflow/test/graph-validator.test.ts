// S12-C2a: publish-time workflow graph validator (R0 LLD §11.1 rules 1-10).
// LLD-R0-TEST-031 (unit/property): random graphs, with cycles, depth > 10, unreachable nodes, no
// terminal and split/join mismatch injected, are rejected; their unmutated originals are accepted.
// fast-check drives the runs (R0 LLD §15.1 tooling: unit/property via fast-check) with a fixed seed so a
// failure reproduces; each run builds its graph from a mulberry32 stream seeded by fast-check.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_DEPTH,
  validateStructure,
  validateWorkflowGraph,
  WorkflowGraph,
  type GraphValidatorDeps,
  type ValidationCode,
} from '../public/index.js';

const SEED = 20261210;
const RUNS = 300;

type RawNode = Record<string, unknown> & { id: string; type: string };
type RawEdge = { from: string; to: string; when?: string };
interface Raw {
  schemaVersion: 1;
  start: string;
  nodes: RawNode[];
  edges: RawEdge[];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const forAllGraphs = (seed: number, body: (r: () => number) => void): void =>
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 0x7fffffff }), (s) => body(mulberry32(s))),
    { seed, numRuns: RUNS },
  );

const deps: GraphValidatorDeps = {
  conditions: { compile: () => ({ ok: true }) },
  actions: { has: () => true },
  templates: { exists: () => Promise.resolve(true) },
};

const simple = (id: string, r: () => number): RawNode => {
  const k = Math.floor(r() * 3);
  if (k === 0) return { id, type: 'action', handler: 'hr.do_thing' };
  if (k === 1) return { id, type: 'notify', templateKey: 'wf.notice', to: 'REQUESTER' };
  return { id, type: 'wait_timer', durationHours: 1 };
};

interface Generated {
  raw: Raw;
  chain: string[]; // nodes on the main line, in order (for cycle injection)
  splits: { split: string; branches: string[]; join: string }[];
}

/** A random valid graph: a main line of segments (simple, condition, parallel, approval) with depth <= 10. */
function generate(r: () => number): Generated {
  const nodes: RawNode[] = [];
  const edges: RawEdge[] = [];
  const chain: string[] = [];
  const splits: Generated['splits'] = [];
  let n = 0;
  const id = (p: string) => `${p}${n++}`;
  const endOk = id('end_ok');
  const endRej = id('end_rej');
  let budget = MAX_DEPTH - 1; // hops left before the final edge into endOk
  let prev: { id: string; when?: string }[] = [];
  const link = (to: string) => {
    for (const p of prev) edges.push({ from: p.id, to, ...(p.when ? { when: p.when } : {}) });
  };
  const first = id('a');
  nodes.push(simple(first, r));
  chain.push(first);
  prev = [{ id: first }];
  let usedRejectEnd = false;
  while (budget > 0) {
    const k = Math.floor(r() * 5);
    if (k === 0 && budget >= 1) {
      const a = id('a');
      nodes.push(simple(a, r));
      link(a);
      chain.push(a);
      prev = [{ id: a }];
      budget -= 1;
    } else if (k === 1 && budget >= 1) {
      const a = id('ap');
      nodes.push({ id: a, type: 'approval', approver: { rule: 'QUEUE', queue: 'HR' } });
      link(a);
      chain.push(a);
      edges.push({ from: a, to: endRej, when: 'REJECT' });
      usedRejectEnd = true;
      prev = [{ id: a, when: 'APPROVE' }];
      budget -= 1;
    } else if (k === 2 && budget >= 2) {
      const c = id('c');
      const t = id('t');
      const f = id('f');
      nodes.push(
        { id: c, type: 'condition', language: 'CEL', expression: 'true' },
        simple(t, r),
        simple(f, r),
      );
      link(c);
      chain.push(c);
      edges.push({ from: c, to: t, when: 'TRUE' }, { from: c, to: f, when: 'FALSE' });
      prev = [{ id: t }, { id: f }];
      budget -= 2;
    } else if (k >= 3 && budget >= 3) {
      const s = id('s');
      const j = id('j');
      const branches = Array.from({ length: 2 + Math.floor(r() * 2) }, () => id('b'));
      nodes.push({ id: s, type: 'parallel_split' }, ...branches.map((b) => simple(b, r)), {
        id: j,
        type: 'join',
        mode: r() < 0.5 ? 'ALL' : 'ANY',
      });
      link(s);
      chain.push(s);
      for (const b of branches) edges.push({ from: s, to: b }, { from: b, to: j });
      chain.push(j);
      splits.push({ split: s, branches, join: j });
      prev = [{ id: j }];
      budget -= 3; // prev -> split -> branch -> join
    } else break;
  }
  nodes.push({ id: endOk, type: 'end', outcome: 'APPROVED' });
  link(endOk);
  if (usedRejectEnd) nodes.push({ id: endRej, type: 'end', outcome: 'REJECTED' });
  return { raw: { schemaVersion: 1, start: first, nodes, edges }, chain, splits };
}

const codes = (raw: unknown) => {
  const g = WorkflowGraph.parse(raw);
  return validateStructure(g).map((i) => i.code);
};
const clone = (g: Raw): Raw => structuredClone(g);
const pick = <T>(r: () => number, xs: T[]): T => xs[Math.floor(r() * xs.length)]!;

describe('LLD-R0-TEST-031 workflow validator: random graphs', () => {
  it(`accepts every unmutated generated graph (seed ${SEED}, ${RUNS} runs)`, () => {
    forAllGraphs(SEED, (r) => {
      const { raw } = generate(r);
      expect(codes(raw), JSON.stringify(raw)).toEqual([]);
    });
  });

  it('rejects an injected cycle (Tarjan SCC) and an injected self-loop', () => {
    forAllGraphs(SEED + 1, (r) => {
      const gen = generate(r);
      const g = clone(gen.raw);
      if (gen.chain.length >= 2) {
        const a = Math.floor(r() * (gen.chain.length - 1));
        const b = a + 1 + Math.floor(r() * (gen.chain.length - 1 - a));
        g.edges.push({ from: gen.chain[b]!, to: gen.chain[a]! });
      } else g.edges.push({ from: gen.chain[0]!, to: gen.chain[0]! });
      expect(codes(g)).toContain('CYCLE');
    });
  });

  it(`rejects depth > ${MAX_DEPTH}`, () => {
    forAllGraphs(SEED + 2, (r) => {
      const g = clone(generate(r).raw);
      // Lengthen every path into the APPROVED end by MAX_DEPTH + 1 extra hops.
      const endOk = g.nodes.find((n) => n.type === 'end' && n.outcome === 'APPROVED')!.id;
      const extra = Array.from({ length: MAX_DEPTH + 1 }, (_, k) => `x_${k}`);
      for (const e of g.edges) if (e.to === endOk) e.to = extra[0]!;
      extra.forEach((x, k) => {
        g.nodes.push({ id: x, type: 'wait_timer', durationHours: 1 });
        g.edges.push({ from: x, to: extra[k + 1] ?? endOk });
      });
      expect(codes(g)).toContain('DEPTH_EXCEEDED');
    });
  });

  it('rejects an unreachable node', () => {
    forAllGraphs(SEED + 3, (r) => {
      const g = clone(generate(r).raw);
      const end = g.nodes.find((n) => n.type === 'end')!.id;
      g.nodes.push({ id: 'orphan', type: 'notify', templateKey: 'wf.notice', to: 'REQUESTER' });
      g.edges.push({ from: 'orphan', to: end });
      expect(codes(g)).toContain('UNREACHABLE');
    });
  });

  it('rejects a node that cannot reach an end, and a graph with no end', () => {
    forAllGraphs(SEED + 4, (r) => {
      const gen = generate(r);
      const g = clone(gen.raw);
      g.nodes.push({ id: 'dead_end', type: 'action', handler: 'hr.do_thing' });
      g.edges.push({ from: pick(r, gen.chain), to: 'dead_end' });
      expect(codes(g)).toContain('CANNOT_REACH_END');

      const h = clone(gen.raw);
      for (const n of h.nodes)
        if (n.type === 'end') {
          n.type = 'wait_timer';
          delete n.outcome;
          n.durationHours = 1;
        }
      expect(codes(h)).toContain('NO_END');
    });
  });

  it('rejects a split/join mismatch (a branch that bypasses the join)', () => {
    let checked = 0;
    forAllGraphs(SEED + 5, (r) => {
      const gen = generate(r);
      if (gen.splits.length === 0) return;
      const g = clone(gen.raw);
      const s = pick(r, gen.splits);
      const b = pick(r, s.branches);
      const endOk = g.nodes.find((n) => n.type === 'end' && n.outcome === 'APPROVED')!.id;
      g.edges.find((e) => e.from === b && e.to === s.join)!.to = endOk;
      expect(codes(g)).toContain('SPLIT_JOIN_MISMATCH');
      checked += 1;
    });
    expect(checked).toBeGreaterThan(RUNS / 4);
  });
});

const base = (): Raw => ({
  schemaVersion: 1,
  start: 'ap',
  nodes: [
    { id: 'ap', type: 'approval', approver: { rule: 'QUEUE', queue: 'HR' } },
    { id: 'c', type: 'condition', language: 'CEL', expression: 'x > 1' },
    { id: 'act', type: 'action', handler: 'hr.apply' },
    { id: 'nt', type: 'notify', templateKey: 'wf.done', to: 'REQUESTER' },
    { id: 'ok', type: 'end', outcome: 'APPROVED' },
    { id: 'rej', type: 'end', outcome: 'REJECTED' },
  ],
  edges: [
    { from: 'ap', to: 'c', when: 'APPROVE' },
    { from: 'ap', to: 'rej', when: 'REJECT' },
    { from: 'c', to: 'act', when: 'TRUE' },
    { from: 'c', to: 'nt', when: 'FALSE' },
    { from: 'act', to: 'nt' },
    { from: 'nt', to: 'ok' },
  ],
});

describe('S12-C2a publish-time validation rules (R0 LLD §11.1)', () => {
  const run = (g: unknown, d: Partial<GraphValidatorDeps> = {}) =>
    validateWorkflowGraph(g, 'leave.request', { ...deps, ...d });
  const only = async (g: unknown, d?: Partial<GraphValidatorDeps>): Promise<ValidationCode[]> =>
    (await run(g, d)).issues.map((i) => i.code);

  it('accepts a well-formed graph and returns the parsed graph with defaults applied', async () => {
    const rep = await run(base());
    expect(rep).toMatchObject({ valid: true, issues: [] });
    const ap = rep.graph!.nodes[0]!;
    expect(ap).toMatchObject({
      onTimeout: 'ESCALATE',
      requiresStepUp: false,
      distinctFromPrevious: false,
    });
    expect(rep.graph!.edges[4]!.when).toBe('ALWAYS');
  });

  it('rule 1: rejects schema violations and evaluates nothing else', async () => {
    const g = base();
    g.nodes[0]!.id = 'Bad-Id';
    (g as { schemaVersion: number }).schemaVersion = 2;
    const rep = await run(g);
    expect(rep.valid).toBe(false);
    expect(new Set(rep.issues.map((i) => i.rule))).toEqual(new Set([1]));
    expect(await only({ ...base(), nodes: [base().nodes[0]] })).toEqual(['SCHEMA']); // nodes.min(2)
  });

  it('rule 2: unknown start, unknown edge endpoints and duplicate ids stop validation', async () => {
    expect(await only({ ...base(), start: 'nope' })).toEqual(['UNKNOWN_START']);
    const g = base();
    g.edges.push({ from: 'nt', to: 'ghost' });
    expect(await only(g)).toEqual(['UNKNOWN_EDGE_ENDPOINT']);
    const d = base();
    d.nodes.push({ id: 'ok', type: 'end', outcome: 'COMPLETED' });
    expect(await only(d)).toEqual(['DUPLICATE_NODE_ID']);
  });

  it('rule 7: condition needs exactly one TRUE and one FALSE edge', async () => {
    const g = base();
    g.edges.find((e) => e.when === 'FALSE')!.when = 'TRUE';
    expect(await only(g)).toContain('CONDITION_EDGES');
    const h = base();
    h.edges.push({ from: 'c', to: 'ok', when: 'TRUE' });
    expect(await only(h)).toContain('CONDITION_EDGES');
  });

  it('rule 7: approval needs APPROVE and REJECT edges', async () => {
    const g = base();
    g.edges = g.edges.filter((e) => e.when !== 'REJECT');
    g.nodes = g.nodes.filter((n) => n.id !== 'rej');
    expect(await only(g)).toEqual(['APPROVAL_EDGES']);
  });

  it('rule 7: parallel_split needs >= 2 outgoing edges and a join every branch passes through', async () => {
    const par = (branches: string[], viaJoin: boolean[]): Raw => ({
      schemaVersion: 1,
      start: 's',
      nodes: [
        { id: 's', type: 'parallel_split' },
        ...branches.map((b) => ({ id: b, type: 'action', handler: 'hr.apply' })),
        { id: 'j', type: 'join', mode: 'ALL' },
        { id: 'ok', type: 'end', outcome: 'COMPLETED' },
      ],
      edges: [
        ...branches.flatMap((b, i) => [
          { from: 's', to: b },
          { from: b, to: viaJoin[i] ? 'j' : 'ok' },
        ]),
        { from: 'j', to: 'ok' },
      ],
    });
    expect(await only(par(['b1', 'b2'], [true, true]))).toEqual([]);
    expect(await only(par(['b1'], [true]))).toEqual(['SPLIT_FANOUT']);
    expect(await only(par(['b1', 'b2'], [true, false]))).toEqual(['SPLIT_JOIN_MISMATCH']);
    // Branches converge on a non-join node: no matching join.
    const g = par(['b1', 'b2'], [true, true]);
    const j = g.nodes.find((n) => n.id === 'j')!;
    j.type = 'action';
    delete j.mode;
    j.handler = 'hr.apply';
    expect(await only(g)).toEqual(['SPLIT_JOIN_MISMATCH']);
  });

  it('rule 8: a condition expression that does not compile is rejected, with the subject type passed through', async () => {
    const seen: unknown[] = [];
    const rep = await run(base(), {
      conditions: {
        compile: (i) => {
          seen.push(i);
          return { ok: false, message: 'undeclared identifier x' };
        },
      },
    });
    expect(seen).toEqual([{ language: 'CEL', expression: 'x > 1', subjectType: 'leave.request' }]);
    expect(rep.issues).toEqual([
      { rule: 8, code: 'CONDITION_COMPILE', nodeId: 'c', message: 'undeclared identifier x' },
    ]);
  });

  it('rule 9 and rule 10: unregistered action handlers and unknown template keys are rejected', async () => {
    expect(
      await only(base(), {
        actions: { has: (h) => h !== 'hr.apply' },
        templates: { exists: (k) => Promise.resolve(k !== 'wf.done') },
      }),
    ).toEqual(['UNKNOWN_ACTION_HANDLER', 'UNKNOWN_TEMPLATE']);
  });

  it('reports a self-loop and skips the depth rule on a cyclic graph', async () => {
    const g = base();
    g.edges.push({ from: 'act', to: 'act' });
    const rep = await run(g);
    expect(rep.issues.map((i) => i.code)).toEqual(['CYCLE']);
    expect(rep.issues[0]!.message).toBe('self-loop on act');
  });
});
