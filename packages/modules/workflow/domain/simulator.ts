// Dry-run simulator — R0 LLD §11.1 / API-038: "executes the graph in memory against synthetic `context` and
// scripted `decisions[]`, using the real validator and condition engine, no DB writes, no notifications;
// returns a step trace"; max 200 steps.
//
// [DERIVED, CONF-IMPL candidate]: each decision entry is `{nodeId?, decision}`; an approval node consumes
// the first unused entry whose `nodeId` equals it (or that has no `nodeId`, in order). With no entry the
// path parks there (`WAITING_FOR_DECISION`) and the simulation stops with outcome `INCOMPLETE`. `action`,
// `notify` and `wait_timer` nodes are traced and passed through without side effects. Joins use the same
// arrival rules as the runtime (domain/graph-index.ts). The structural validator runs first; an invalid
// graph is reported, not simulated.
import { WorkflowGraph } from './graph-schema.js';
import { indexGraph, nextTargets } from './graph-index.js';
import { validateStructure, type ValidationIssue } from './graph-validator.js';
import type { ConditionEvaluator } from '../ports/runtime.js';

export const MAX_SIMULATION_STEPS = 200;

export interface SimulationDecision {
  nodeId?: string;
  decision: 'APPROVE' | 'REJECT';
}

export interface SimulationStep {
  step: number;
  nodeId: string;
  type: string;
  detail: Record<string, unknown>;
}

export type SimulationOutcome =
  'APPROVED' | 'REJECTED' | 'COMPLETED' | 'INCOMPLETE' | 'STEP_LIMIT' | 'ERROR' | 'INVALID_GRAPH';

export interface SimulationTrace {
  outcome: SimulationOutcome;
  steps: SimulationStep[];
  issues: ValidationIssue[];
}

export function simulateWorkflow(
  graphInput: unknown,
  input: { context: Record<string, unknown>; decisions: readonly SimulationDecision[] },
  conditions: ConditionEvaluator,
): SimulationTrace {
  const parsed = WorkflowGraph.safeParse(graphInput);
  if (!parsed.success)
    return {
      outcome: 'INVALID_GRAPH',
      steps: [],
      issues: parsed.error.issues.map((i) => ({
        rule: 1,
        code: 'SCHEMA' as const,
        message: `${i.path.join('.') || '(root)'}: ${i.message}`,
      })),
    };
  const issues = validateStructure(parsed.data);
  if (issues.length > 0) return { outcome: 'INVALID_GRAPH', steps: [], issues };

  const ix = indexGraph(parsed.data);
  const steps: SimulationStep[] = [];
  const used = new Set<number>();
  const arrivals = new Map<string, number>();
  const queue: string[] = [parsed.data.start];
  let outcome: SimulationOutcome | undefined;
  let incomplete = false;
  const trace = (nodeId: string, type: string, detail: Record<string, unknown> = {}): void => {
    steps.push({ step: steps.length + 1, nodeId, type, detail });
  };

  while (queue.length > 0 && outcome === undefined) {
    if (steps.length >= MAX_SIMULATION_STEPS) {
      outcome = 'STEP_LIMIT';
      break;
    }
    const node = ix.node(queue.shift()!);
    switch (node.type) {
      case 'approval': {
        const idx = input.decisions.findIndex(
          (d, i) => !used.has(i) && (d.nodeId === undefined || d.nodeId === node.id),
        );
        if (idx < 0) {
          trace(node.id, node.type, { result: 'WAITING_FOR_DECISION' });
          incomplete = true;
          break;
        }
        used.add(idx);
        const decision = input.decisions[idx]!.decision;
        trace(node.id, node.type, { decision, approver: node.approver.rule });
        queue.push(...nextTargets(ix, node.id, decision));
        break;
      }
      case 'condition': {
        let result: boolean;
        try {
          result = conditions.evaluate({
            language: node.language,
            expression: node.expression,
            context: input.context,
          });
        } catch (e) {
          trace(node.id, node.type, {
            error: e instanceof Error ? e.message : 'evaluation failed',
          });
          outcome = 'ERROR';
          break;
        }
        trace(node.id, node.type, { result });
        queue.push(...nextTargets(ix, node.id, result ? 'TRUE' : 'FALSE'));
        break;
      }
      case 'join': {
        const n = (arrivals.get(node.id) ?? 0) + 1;
        arrivals.set(node.id, n);
        const fires = node.mode === 'ANY' ? n === 1 : n === ix.joinExpected(node.id);
        trace(node.id, node.type, { arrival: n, fired: fires });
        if (fires) queue.push(...nextTargets(ix, node.id, 'ALWAYS'));
        break;
      }
      case 'end':
        trace(node.id, node.type, { outcome: node.outcome });
        outcome = node.outcome;
        break;
      case 'action':
        trace(node.id, node.type, { handler: node.handler, skipped: true });
        queue.push(...nextTargets(ix, node.id, 'ALWAYS'));
        break;
      case 'notify':
        trace(node.id, node.type, { templateKey: node.templateKey, skipped: true });
        queue.push(...nextTargets(ix, node.id, 'ALWAYS'));
        break;
      case 'wait_timer':
        trace(node.id, node.type, { durationHours: node.durationHours, skipped: true });
        queue.push(...nextTargets(ix, node.id, 'ALWAYS'));
        break;
      case 'parallel_split':
        trace(node.id, node.type, { branches: ix.out(node.id).length });
        queue.push(...nextTargets(ix, node.id, 'ALWAYS'));
        break;
    }
  }
  if (outcome === undefined) outcome = incomplete ? 'INCOMPLETE' : 'ERROR';
  return { outcome, steps, issues: [] };
}
