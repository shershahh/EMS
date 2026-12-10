// WorkflowGraph schema — R0 LLD §7.2 (API-035), copied from the "Workflow graph" Zod block (prettier-formatted)
// (the LLD marks it "abbreviated to the normative fields"). Uuid7 is LLD §7.2's shared definition.
// The only addition is `distinctFromPrevious` on approval nodes: §11.1 SoD declares it a graph
// flag, default false `[LLD-DECISION]`; the abbreviated block omits it.
import { z } from 'zod';

export const Uuid7 = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

const NodeBase = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  label: z.record(z.enum(['en', 'hi']), z.string()).optional(),
});
const Approval = NodeBase.extend({
  type: z.literal('approval'),
  approver: z.discriminatedUnion('rule', [
    z.object({
      rule: z.literal('ROLE_IN_SCOPE'),
      roleCode: z.string(),
      scopeFrom: z.enum(['SUBJECT_ORG_UNIT', 'SUBJECT_LEGAL_ENTITY', 'TENANT']),
    }),
    z.object({ rule: z.literal('MANAGER'), levels: z.number().int().min(1).max(3) }), // via ApproverResolverPort (R1)
    z.object({ rule: z.literal('USER'), userId: Uuid7 }),
    z.object({ rule: z.literal('QUEUE'), queue: z.enum(['HR', 'TENANT_ADMIN']) }),
  ]),
  slaHours: z.number().int().min(1).max(720).optional(),
  onTimeout: z.enum(['ESCALATE', 'AUTO_APPROVE', 'AUTO_REJECT', 'NONE']).default('ESCALATE'),
  requiresStepUp: z.boolean().default(false),
  distinctFromPrevious: z.boolean().default(false),
}); // §11.1 SoD graph flag [LLD-DECISION]
const Condition = NodeBase.extend({
  type: z.literal('condition'),
  language: z.enum(['CEL', 'JSONLOGIC']),
  expression: z.string().max(4000),
});
const ParallelSplit = NodeBase.extend({ type: z.literal('parallel_split') });
const Join = NodeBase.extend({ type: z.literal('join'), mode: z.enum(['ALL', 'ANY']) });
const Notify = NodeBase.extend({
  type: z.literal('notify'),
  templateKey: z.string(),
  to: z.enum(['REQUESTER', 'LAST_APPROVER', 'QUEUE_HR']),
});
const WaitTimer = NodeBase.extend({
  type: z.literal('wait_timer'),
  durationHours: z.number().int().min(1).max(720),
});
const Action = NodeBase.extend({
  type: z.literal('action'),
  handler: z.string().regex(/^[a-z_]+\.[a-z_]+$/),
  params: z.record(z.string(), z.string()).default({}),
});
const End = NodeBase.extend({
  type: z.literal('end'),
  outcome: z.enum(['APPROVED', 'REJECTED', 'COMPLETED']),
});
export const WorkflowGraph = z.object({
  schemaVersion: z.literal(1),
  start: z.string(),
  nodes: z
    .array(
      z.discriminatedUnion('type', [
        Approval,
        Condition,
        ParallelSplit,
        Join,
        Notify,
        WaitTimer,
        Action,
        End,
      ]),
    )
    .min(2)
    .max(100),
  edges: z
    .array(
      z.object({
        from: z.string(),
        to: z.string(),
        when: z.enum(['TRUE', 'FALSE', 'APPROVE', 'REJECT', 'ALWAYS']).default('ALWAYS'),
      }),
    )
    .max(200),
});

export type WorkflowGraph = z.output<typeof WorkflowGraph>;
export type WorkflowNode = WorkflowGraph['nodes'][number];
export type WorkflowEdge = WorkflowGraph['edges'][number];
export type NodeType = WorkflowNode['type'];
