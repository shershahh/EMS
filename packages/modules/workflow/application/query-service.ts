// Read queries — R0 LLD API-039 (instance + timeline) and API-040 (task lists). Runs in the caller's TenantTx.
// Authorization (instance read via subject facade / `workflow.instance.read`; queue tasks need
// `workflow.queue.read`) is the API layer's.
//
// [DERIVED, CONF-IMPL candidates]
//  - paging: keyset cursors (opaque base64url JSON); default 50 tasks / 100 events, max 200 / 500;
//  - `assignee=me` = tasks whose `assignee_user_id` is the caller (tasks reachable only through an active
//    delegation are not listed; they remain decidable by id, WF-03);
//  - task status filter default OPEN; sort `due_at asc` (NULL last), ties by id.
import { WorkflowError } from './errors.js';
import type { WorkflowTx } from '../ports/runtime.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CURSOR_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
export const TASK_STATUSES = ['OPEN', 'DECIDED', 'ESCALATED', 'CANCELLED'] as const;
export const QUEUES = ['HR', 'TENANT_ADMIN'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type QueueCode = (typeof QUEUES)[number];

export interface WorkflowEventDto {
  id: string;
  kind: string;
  nodeId: string | null;
  actorId: string | null;
  detail: unknown;
  at: string;
}

export interface WorkflowInstanceDto {
  id: string;
  versionId: string;
  definitionKey: string;
  subjectType: string;
  subjectId: string;
  requesterUserId: string;
  status: string;
  outcome: string | null;
  activeNodes: string[];
  retryNo: number;
  createdAt: string;
  completedAt: string | null;
  version: number;
  events: WorkflowEventDto[];
  nextEventsCursor: string | null;
}

export interface WorkflowTaskDto {
  id: string;
  instanceId: string;
  definitionKey: string;
  subjectType: string;
  subjectId: string;
  nodeId: string;
  activationNo: number;
  kind: string;
  assigneeUserId: string | null;
  assigneeQueue: string | null;
  status: string;
  decision: string | null;
  decidedBy: string | null;
  decidedOnBehalfOf: string | null;
  comment: string | null;
  dueAt: string | null;
  decidedAt: string | null;
  createdAt: string;
  version: number;
}

export interface TaskPage {
  items: WorkflowTaskDto[];
  nextCursor: string | null;
}

interface InstRow {
  id: string;
  version_id: string;
  definition_key: string;
  subject_type: string;
  subject_id: string;
  requester_user_id: string;
  status: string;
  outcome: string | null;
  active_nodes: string[];
  retry_no: number;
  created_at: Date;
  completed_at: Date | null;
  version: number;
}
interface EvRow {
  id: string;
  kind: string;
  node_id: string | null;
  actor_id: string | null;
  detail: unknown;
  at: Date;
  at_cursor: string;
}
interface TaskRow {
  id: string;
  instance_id: string;
  definition_key: string;
  subject_type: string;
  subject_id: string;
  node_id: string;
  activation_no: number;
  kind: string;
  assignee_user_id: string | null;
  assignee_queue: string | null;
  status: string;
  decision: string | null;
  decided_by: string | null;
  decided_on_behalf_of: string | null;
  comment: string | null;
  due_at: Date | null;
  decided_at: Date | null;
  created_at: Date;
  version: number;
  due_cursor: string;
}

const bad = (m: string): WorkflowError => new WorkflowError('INVALID_REQUEST', m);
const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

function decodeCursor(cursor: string | undefined, tsKey: 't'): { t: string; id: string } | null {
  if (cursor === undefined) return null;
  try {
    const c = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    const t = c[tsKey];
    const id = c['id'];
    if (
      typeof t !== 'string' ||
      !(CURSOR_TS.test(t) || t === 'inf') ||
      typeof id !== 'string' ||
      !UUID.test(id)
    )
      throw new Error('shape');
    return { t, id };
  } catch {
    throw bad('invalid cursor');
  }
}
const encodeCursor = (t: string, id: string): string =>
  Buffer.from(JSON.stringify({ t, id })).toString('base64url');

const taskDto = (r: TaskRow): WorkflowTaskDto => ({
  id: r.id,
  instanceId: r.instance_id,
  definitionKey: r.definition_key,
  subjectType: r.subject_type,
  subjectId: r.subject_id,
  nodeId: r.node_id,
  activationNo: r.activation_no,
  kind: r.kind,
  assigneeUserId: r.assignee_user_id,
  assigneeQueue: r.assignee_queue,
  status: r.status,
  decision: r.decision,
  decidedBy: r.decided_by,
  decidedOnBehalfOf: r.decided_on_behalf_of,
  comment: r.comment,
  dueAt: iso(r.due_at),
  decidedAt: iso(r.decided_at),
  createdAt: r.created_at.toISOString(),
  version: r.version,
});

export class WorkflowQueryService {
  /** API-039 GET: instance row + timeline page (oldest first). */
  async getInstance(
    tx: WorkflowTx,
    tenantId: string,
    id: string,
    opts: { cursor?: string; limit?: number } = {},
  ): Promise<WorkflowInstanceDto> {
    if (!UUID.test(id)) throw new WorkflowError('NOT_FOUND', 'workflow instance not found');
    const limit = opts.limit ?? 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw bad('limit must be 1..500');
    const cur = decodeCursor(opts.cursor, 't');
    if (cur?.t === 'inf') throw bad('invalid cursor');
    const inst = (
      await tx.$queryRaw<InstRow[]>`
        SELECT id, version_id, definition_key, subject_type, subject_id, requester_user_id, status, outcome,
               active_nodes, retry_no, created_at, completed_at, version
          FROM app.workflow_instances WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid`
    )[0];
    if (!inst) throw new WorkflowError('NOT_FOUND', 'workflow instance not found');
    const evs = await tx.$queryRaw<EvRow[]>`
      SELECT id, kind, node_id, actor_id, detail, at,
             to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_cursor
        FROM app.workflow_instance_events
       WHERE tenant_id = ${tenantId}::uuid AND instance_id = ${id}::uuid
         AND (${cur?.t ?? null}::text IS NULL OR (at, id) > (${cur?.t ?? null}::timestamptz, ${cur?.id ?? null}::uuid))
       ORDER BY at, id LIMIT ${limit + 1}`;
    const page = evs.slice(0, limit);
    const last = evs.length > limit ? page[page.length - 1] : undefined;
    return {
      id: inst.id,
      versionId: inst.version_id,
      definitionKey: inst.definition_key,
      subjectType: inst.subject_type,
      subjectId: inst.subject_id,
      requesterUserId: inst.requester_user_id,
      status: inst.status,
      outcome: inst.outcome,
      activeNodes: inst.active_nodes,
      retryNo: inst.retry_no,
      createdAt: inst.created_at.toISOString(),
      completedAt: iso(inst.completed_at),
      version: inst.version,
      events: page.map((e) => ({
        id: e.id,
        kind: e.kind,
        nodeId: e.node_id,
        actorId: e.actor_id,
        detail: e.detail,
        at: e.at.toISOString(),
      })),
      nextEventsCursor: last ? encodeCursor(last.at_cursor, last.id) : null,
    };
  }

  /** Subject identity of an instance, for the owning-module read check (API-039). */
  async instanceSubject(
    tx: WorkflowTx,
    tenantId: string,
    id: string,
  ): Promise<{ subjectType: string; subjectId: string; requesterUserId: string } | undefined> {
    if (!UUID.test(id)) return undefined;
    const r = (
      await tx.$queryRaw<{ subject_type: string; subject_id: string; requester_user_id: string }[]>`
        SELECT subject_type, subject_id, requester_user_id FROM app.workflow_instances
         WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid`
    )[0];
    return r
      ? {
          subjectType: r.subject_type,
          subjectId: r.subject_id,
          requesterUserId: r.requester_user_id,
        }
      : undefined;
  }

  async getTask(
    tx: WorkflowTx,
    tenantId: string,
    id: string,
  ): Promise<WorkflowTaskDto | undefined> {
    if (!UUID.test(id)) return undefined;
    const rows = await tx.$queryRaw<TaskRow[]>`
      SELECT t.id, t.instance_id, i.definition_key, i.subject_type, i.subject_id, t.node_id, t.activation_no,
             t.kind, t.assignee_user_id, t.assignee_queue, t.status, t.decision, t.decided_by,
             t.decided_on_behalf_of, t.comment, t.due_at, t.decided_at, t.created_at, t.version,
             'inf' AS due_cursor
        FROM app.workflow_tasks t
        JOIN app.workflow_instances i ON i.tenant_id = t.tenant_id AND i.id = t.instance_id
       WHERE t.tenant_id = ${tenantId}::uuid AND t.id = ${id}::uuid`;
    return rows[0] ? taskDto(rows[0]) : undefined;
  }

  /** API-040: `assignee` is `{me: userId}` or `{queue}`; `due_at` ascending keyset page. */
  async listTasks(
    tx: WorkflowTx,
    tenantId: string,
    f: {
      assignee: { kind: 'ME'; userId: string } | { kind: 'QUEUE'; queue: QueueCode };
      status?: string;
      cursor?: string;
      limit?: number;
    },
  ): Promise<TaskPage> {
    const status = f.status ?? 'OPEN';
    if (!(TASK_STATUSES as readonly string[]).includes(status)) throw bad('unknown status');
    const limit = f.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw bad('limit must be 1..200');
    const cur = decodeCursor(f.cursor, 't');
    const me = f.assignee.kind === 'ME' ? f.assignee.userId : null;
    const queue = f.assignee.kind === 'QUEUE' ? f.assignee.queue : null;
    if (me !== null && !UUID.test(me)) throw bad('an authenticated user is required');
    const rows = await tx.$queryRaw<TaskRow[]>`
      SELECT t.id, t.instance_id, i.definition_key, i.subject_type, i.subject_id, t.node_id, t.activation_no,
             t.kind, t.assignee_user_id, t.assignee_queue, t.status, t.decision, t.decided_by,
             t.decided_on_behalf_of, t.comment, t.due_at, t.decided_at, t.created_at, t.version,
             CASE WHEN t.due_at IS NULL THEN 'inf'
                  ELSE to_char(t.due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') END AS due_cursor
        FROM app.workflow_tasks t
        JOIN app.workflow_instances i ON i.tenant_id = t.tenant_id AND i.id = t.instance_id
       WHERE t.tenant_id = ${tenantId}::uuid AND t.status = ${status}
         AND (${me}::uuid IS NULL OR t.assignee_user_id = ${me}::uuid)
         AND (${queue}::text IS NULL OR t.assignee_queue = ${queue})
         AND (${cur?.t ?? null}::text IS NULL
              OR (coalesce(t.due_at, 'infinity'::timestamptz), t.id)
                 > (CASE WHEN ${cur?.t ?? null}::text = 'inf' THEN 'infinity'::timestamptz
                         ELSE ${cur?.t ?? null}::timestamptz END, ${cur?.id ?? null}::uuid))
       ORDER BY coalesce(t.due_at, 'infinity'::timestamptz), t.id LIMIT ${limit + 1}`;
    const page = rows.slice(0, limit);
    const last = rows.length > limit ? page[page.length - 1] : undefined;
    return {
      items: page.map(taskDto),
      nextCursor: last ? encodeCursor(last.due_cursor, last.id) : null,
    };
  }
}
