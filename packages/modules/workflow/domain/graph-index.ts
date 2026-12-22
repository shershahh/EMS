// Read-only index over a validated WorkflowGraph used by the runtime and the simulator (R0 LLD §11.1).
//
// [DERIVED, CONF-IMPL candidate] join semantics where §11.1 is silent:
//  - the number of arrivals an `ALL` join waits for is 1 + sum over the splits whose immediate
//    post-dominator is that join of (outgoing edges - 1); for the usual single split this is its fan-out
//    and nested splits sharing one join compose correctly;
//  - an `ANY` join fires on its first arrival; later arrivals are recorded and ignored.
import { immediatePostDominators } from './graph-validator.js';
import type { WorkflowEdge, WorkflowGraph, WorkflowNode } from './graph-schema.js';

export interface GraphIndex {
  readonly graph: WorkflowGraph;
  node(id: string): WorkflowNode;
  out(id: string): readonly WorkflowEdge[];
  /** Arrivals an `ALL` join waits for. */
  joinExpected(joinId: string): number;
}

export function indexGraph(graph: WorkflowGraph): GraphIndex {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const outs = new Map<string, WorkflowEdge[]>(graph.nodes.map((n) => [n.id, []]));
  for (const e of graph.edges) outs.get(e.from)?.push(e);

  const succ = new Map([...outs].map(([k, v]) => [k, v.map((e) => e.to)]));
  const ends = new Set(graph.nodes.filter((n) => n.type === 'end').map((n) => n.id));
  const ipdom = immediatePostDominators(
    graph.nodes.map((n) => n.id),
    succ,
    ends,
  );
  const expected = new Map<string, number>();
  for (const n of graph.nodes) {
    if (n.type !== 'parallel_split') continue;
    const j = ipdom.get(n.id);
    if (j === undefined) continue;
    expected.set(j, (expected.get(j) ?? 1) + (outs.get(n.id)!.length - 1));
  }
  return {
    graph,
    node(id) {
      const n = byId.get(id);
      if (!n) throw new Error(`unknown workflow node ${id}`);
      return n;
    },
    out: (id) => outs.get(id) ?? [],
    joinExpected: (joinId) => expected.get(joinId) ?? 1,
  };
}

/** Targets of the edges leaving `nodeId` whose `when` equals `when` (or is ALWAYS). */
export function nextTargets(ix: GraphIndex, nodeId: string, when: WorkflowEdge['when']): string[] {
  return ix
    .out(nodeId)
    .filter((e) => e.when === when || e.when === 'ALWAYS')
    .map((e) => e.to);
}

/** Largest SLA / wait duration (hours) on the graph, undefined when the graph has none (JOB-012). */
export function largestSlaHours(graph: WorkflowGraph): number | undefined {
  let max: number | undefined;
  for (const n of graph.nodes) {
    const h =
      n.type === 'approval' ? n.slaHours : n.type === 'wait_timer' ? n.durationHours : undefined;
    if (h !== undefined && (max === undefined || h > max)) max = h;
  }
  return max;
}
