// Publish-time workflow graph validation — R0 LLD §11.1 (API-036/037), [BP] §3.3. Rules:
//  (1) Zod schema; (2) every edge endpoint exists, `start` exists; (3) cycle detection: Tarjan SCC,
//  any SCC of size > 1 or a self-loop is an error; (4) depth: longest path from `start` in hops <= 10;
//  (5) reachability: every node reachable from `start`; (6) terminal: >= 1 `end` exists and every
//  node can reach one; (7) condition nodes have exactly one TRUE and one FALSE edge, approval nodes
//  have APPROVE and REJECT edges, `parallel_split` has >= 2 outgoing edges and a matching `join`
//  dominating all branches; (8) condition expressions compile; (9) action handlers are registered;
//  (10) notify template keys exist. The report is what API-036 stores in `validation_report`.
//
// [DERIVED] CONF-IMPL-R0-09 (for owner ratification), where §11.1 is silent:
//  - duplicate node ids are reported under rule 2 (edge endpoints are ambiguous otherwise);
//  - after a rule 1 or rule 2 failure the remaining rules are not evaluated (no well-defined graph);
//    with a cycle, rule 4 and the rule 7 split/join check are skipped (both need a DAG);
//  - "matching join dominating all branches" = the split's immediate post-dominator (with every
//    `end` node joined to a virtual exit) is a `join` node, so every path out of every branch
//    passes through that join before any `end`;
//  - rule 7 is applied literally: it does not reject extra edges of other `when` kinds.
import { WorkflowGraph, type WorkflowNode } from './graph-schema.js';
import type {
  ConditionCompiler,
  TemplateKeyCatalog,
  WorkflowActionRegistry,
} from '../ports/index.js';

export const MAX_DEPTH = 10;

export type ValidationCode =
  | 'SCHEMA'
  | 'DUPLICATE_NODE_ID'
  | 'UNKNOWN_START'
  | 'UNKNOWN_EDGE_ENDPOINT'
  | 'CYCLE'
  | 'DEPTH_EXCEEDED'
  | 'UNREACHABLE'
  | 'NO_END'
  | 'CANNOT_REACH_END'
  | 'CONDITION_EDGES'
  | 'APPROVAL_EDGES'
  | 'SPLIT_FANOUT'
  | 'SPLIT_JOIN_MISMATCH'
  | 'CONDITION_COMPILE'
  | 'UNKNOWN_ACTION_HANDLER'
  | 'UNKNOWN_TEMPLATE';

export interface ValidationIssue {
  rule: number;
  code: ValidationCode;
  nodeId?: string;
  nodeIds?: string[];
  message: string;
}

export interface ValidationReport {
  valid: boolean;
  issues: ValidationIssue[];
}

export interface GraphValidatorDeps {
  conditions: ConditionCompiler;
  actions: WorkflowActionRegistry;
  templates: TemplateKeyCatalog;
}

/** Structural rules 2-7 on a schema-valid graph. Pure and synchronous. */
export function validateStructure(graph: WorkflowGraph): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const byId = new Map<string, WorkflowNode>();
  for (const n of graph.nodes) {
    if (byId.has(n.id))
      issues.push({
        rule: 2,
        code: 'DUPLICATE_NODE_ID',
        nodeId: n.id,
        message: `duplicate node id ${n.id}`,
      });
    else byId.set(n.id, n);
  }
  if (!byId.has(graph.start))
    issues.push({
      rule: 2,
      code: 'UNKNOWN_START',
      nodeId: graph.start,
      message: `start ${graph.start} is not a node`,
    });
  graph.edges.forEach((e, i) => {
    for (const end of [e.from, e.to])
      if (!byId.has(end))
        issues.push({
          rule: 2,
          code: 'UNKNOWN_EDGE_ENDPOINT',
          nodeId: end,
          message: `edge ${i} (${e.from} -> ${e.to}) references unknown node ${end}`,
        });
  });
  if (issues.length > 0) return issues;

  const ids = [...byId.keys()];
  const succ = new Map<string, string[]>(ids.map((id) => [id, []]));
  const pred = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const e of graph.edges) {
    succ.get(e.from)!.push(e.to);
    pred.get(e.to)!.push(e.from);
  }

  // (3) Tarjan SCC.
  const cyclic = tarjanScc(ids, succ).filter(
    (c) => c.length > 1 || succ.get(c[0]!)!.includes(c[0]!),
  );
  for (const c of cyclic)
    issues.push({
      rule: 3,
      code: 'CYCLE',
      nodeIds: [...c].sort(),
      message: c.length > 1 ? `cycle through ${[...c].sort().join(', ')}` : `self-loop on ${c[0]}`,
    });
  const acyclic = cyclic.length === 0;

  // (5) reachability from start.
  const reached = closure([graph.start], succ);
  for (const id of ids)
    if (!reached.has(id))
      issues.push({
        rule: 5,
        code: 'UNREACHABLE',
        nodeId: id,
        message: `${id} is not reachable from start`,
      });

  // (6) terminal.
  const ends = graph.nodes.filter((n) => n.type === 'end').map((n) => n.id);
  if (ends.length === 0) issues.push({ rule: 6, code: 'NO_END', message: 'graph has no end node' });
  else {
    const reachesEnd = closure(ends, pred);
    for (const id of ids)
      if (!reachesEnd.has(id))
        issues.push({
          rule: 6,
          code: 'CANNOT_REACH_END',
          nodeId: id,
          message: `${id} cannot reach an end node`,
        });
  }

  // (4) depth: longest path in hops from start (DAG only).
  if (acyclic) {
    const order = topoOrder(ids, succ);
    const dist = new Map<string, number>([[graph.start, 0]]);
    let deepest = 0;
    for (const id of order) {
      const d = dist.get(id);
      if (d === undefined) continue;
      deepest = Math.max(deepest, d);
      for (const s of succ.get(id)!) dist.set(s, Math.max(dist.get(s) ?? 0, d + 1));
    }
    if (deepest > MAX_DEPTH)
      issues.push({
        rule: 4,
        code: 'DEPTH_EXCEEDED',
        message: `longest path from start is ${deepest} hops (max ${MAX_DEPTH})`,
      });
  }

  // (7) node-type edge rules.
  const out = (id: string) => graph.edges.filter((e) => e.from === id);
  const ipdom = acyclic ? immediatePostDominators(ids, succ, new Set(ends)) : undefined;
  for (const n of byId.values()) {
    const o = out(n.id);
    const count = (w: string) => o.filter((e) => e.when === w).length;
    if (n.type === 'condition' && (count('TRUE') !== 1 || count('FALSE') !== 1))
      issues.push({
        rule: 7,
        code: 'CONDITION_EDGES',
        nodeId: n.id,
        message: `condition ${n.id} needs exactly one TRUE and one FALSE edge`,
      });
    if (n.type === 'approval' && (count('APPROVE') === 0 || count('REJECT') === 0))
      issues.push({
        rule: 7,
        code: 'APPROVAL_EDGES',
        nodeId: n.id,
        message: `approval ${n.id} needs APPROVE and REJECT edges`,
      });
    if (n.type === 'parallel_split') {
      if (o.length < 2)
        issues.push({
          rule: 7,
          code: 'SPLIT_FANOUT',
          nodeId: n.id,
          message: `parallel_split ${n.id} needs at least 2 outgoing edges`,
        });
      else if (ipdom) {
        const j = ipdom.get(n.id);
        if (j === undefined || byId.get(j)?.type !== 'join')
          issues.push({
            rule: 7,
            code: 'SPLIT_JOIN_MISMATCH',
            nodeId: n.id,
            message: `parallel_split ${n.id} has no join that all of its branches pass through`,
          });
      }
    }
  }
  return issues;
}

/** Full publish-time validation (rules 1-10). */
export async function validateWorkflowGraph(
  input: unknown,
  subjectType: string,
  deps: GraphValidatorDeps,
): Promise<ValidationReport & { graph?: WorkflowGraph }> {
  const parsed = WorkflowGraph.safeParse(input);
  if (!parsed.success)
    return {
      valid: false,
      issues: parsed.error.issues.map((i) => ({
        rule: 1,
        code: 'SCHEMA' as const,
        message: `${i.path.join('.') || '(root)'}: ${i.message}`,
      })),
    };
  const graph = parsed.data;
  const issues = validateStructure(graph);
  if (issues.some((i) => i.rule === 2)) return { valid: false, issues, graph };

  for (const n of graph.nodes) {
    if (n.type === 'condition') {
      const r = deps.conditions.compile({
        language: n.language,
        expression: n.expression,
        subjectType,
      });
      if (!r.ok)
        issues.push({ rule: 8, code: 'CONDITION_COMPILE', nodeId: n.id, message: r.message });
    } else if (n.type === 'action' && !deps.actions.has(n.handler)) {
      issues.push({
        rule: 9,
        code: 'UNKNOWN_ACTION_HANDLER',
        nodeId: n.id,
        message: `action handler ${n.handler} is not registered`,
      });
    } else if (n.type === 'notify' && !(await deps.templates.exists(n.templateKey))) {
      issues.push({
        rule: 10,
        code: 'UNKNOWN_TEMPLATE',
        nodeId: n.id,
        message: `notification template ${n.templateKey} does not exist`,
      });
    }
  }
  issues.sort((a, b) => a.rule - b.rule);
  return { valid: issues.length === 0, issues, graph };
}

function closure(seeds: string[], adj: Map<string, string[]>): Set<string> {
  const seen = new Set(seeds);
  const stack = [...seeds];
  while (stack.length > 0)
    for (const n of adj.get(stack.pop()!) ?? [])
      if (!seen.has(n)) {
        seen.add(n);
        stack.push(n);
      }
  return seen;
}

/** Tarjan's strongly connected components (recursive; graphs have <= 100 nodes). */
function tarjanScc(ids: string[], succ: Map<string, string[]>): string[][] {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  const visit = (v: string): void => {
    idx.set(v, index);
    low.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of succ.get(v)!) {
      if (!idx.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
    }
    if (low.get(v) === idx.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      out.push(comp);
    }
  };
  for (const id of ids) if (!idx.has(id)) visit(id);
  return out;
}

/** Kahn topological order (caller guarantees a DAG). */
function topoOrder(ids: string[], succ: Map<string, string[]>): string[] {
  const indeg = new Map(ids.map((id) => [id, 0]));
  for (const id of ids) for (const s of succ.get(id)!) indeg.set(s, indeg.get(s)! + 1);
  const queue = ids.filter((id) => indeg.get(id) === 0);
  const order: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    order.push(id);
    for (const s of succ.get(id)!) {
      indeg.set(s, indeg.get(s)! - 1);
      if (indeg.get(s) === 0) queue.push(s);
    }
  }
  return order;
}

const EXIT = '\u0000exit';

/** Immediate post-dominators on a DAG; every `end` node flows into a virtual EXIT. */
export function immediatePostDominators(
  ids: string[],
  succ: Map<string, string[]>,
  ends: Set<string>,
): Map<string, string | undefined> {
  const pdom = new Map<string, Set<string>>();
  for (const id of topoOrder(ids, succ).reverse()) {
    const next = [...succ.get(id)!, ...(ends.has(id) ? [EXIT] : [])];
    let acc: Set<string> | undefined;
    for (const s of next) {
      const ps = s === EXIT ? new Set([EXIT]) : pdom.get(s)!;
      acc = acc === undefined ? new Set(ps) : new Set([...acc].filter((x) => ps.has(x)));
    }
    pdom.set(id, new Set([id, ...(acc ?? [])]));
  }
  const ipdom = new Map<string, string | undefined>();
  for (const [id, set] of pdom) {
    // Post-dominators form a chain; the immediate one has the largest post-dominator set.
    let best: string | undefined;
    for (const c of set)
      if (
        c !== id &&
        c !== EXIT &&
        (best === undefined || pdom.get(c)!.size > pdom.get(best)!.size)
      )
        best = c;
    ipdom.set(id, best);
  }
  return ipdom;
}
