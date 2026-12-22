// Workflow definition and runtime API: API-033 GET|POST /workflow/definitions, 034 POST /definitions/{id}/versions,
// 035 PUT /versions/{id}, 036 POST /versions/{id}/validate, 037 POST /versions/{id}/publish|retire,
// 038 POST /versions/{id}/simulate, 039 GET|POST /instances/{id}[/cancel|/retry], 040 GET /tasks,
// 041 POST /tasks/{id}/decisions, 053 GET|POST|DELETE /delegations[/{id}] (R0 LLD §7.1).
// Permission gating is `@RequirePermission` + the module's `AuthorizationGuard`; routes whose rule is "self or
// permission" (instances read, tasks, decisions, delegations) opt out with `@AllowWithoutPermission` and
// authorize in the handler. Idempotency-Key (IK) and rate limiting belong to the shared pipeline (P10).
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Injectable,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';

import { AllowWithoutPermission, RequirePermission, STEP_UP_MAX_AGE_SECONDS } from '@ems/authz';
import { ProblemError, type TenantContext } from '@ems/kernel';
import {
  WorkflowDefinitionService,
  simulateWorkflow,
  type DelegationRow,
  type QueueCode,
  type WorkflowTx,
} from '@ems/workflow';

import { assertVersion, requireIfMatch, setEtag } from '../http/concurrency/etag.js';
import type { WorkflowApiDeps } from './workflow-deps.js';
import {
  intOf,
  mapWorkflowError,
  parseBody,
  uuidParam,
  validationFailed,
  isUuid,
} from './workflow-http.js';

export const WORKFLOW_DEPS = Symbol('WORKFLOW_DEPS');
const NOCODE = 'NOCODE_WORKFLOWS';
const TENANT_WIDE = { scopeAttributes: {} } as const;

@Injectable()
export class WorkflowNestGuard implements CanActivate {
  constructor(@Inject(WORKFLOW_DEPS) private readonly d: WorkflowApiDeps) {}
  canActivate(context: ExecutionContext): Promise<boolean> {
    return this.d.authz.guard.canActivate(context as never);
  }
}

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const createDefinitionBody = z.strictObject({
  key: z.string(),
  name: z.string(),
  subjectType: z.string(),
});
const createDraftBody = z.strictObject({ copyFromVersionId: uuid.optional() });
const emptyBody = z.strictObject({});
const simulateBody = z.strictObject({
  context: z.record(z.string(), z.unknown()),
  decisions: z
    .array(
      z.strictObject({
        nodeId: z.string().max(200).optional(),
        decision: z.enum(['APPROVE', 'REJECT']),
      }),
    )
    .max(200),
});
const cancelBody = z.strictObject({ reason: z.string().min(1).max(1000) });
const retryBody = z.strictObject({ reason: z.string().min(1).max(1000).optional() });
const decisionBody = z.strictObject({
  decision: z.enum(['APPROVE', 'REJECT']),
  comment: z.string().max(2000).optional(),
});
const isoDate = z
  .string()
  .refine((s) => !Number.isNaN(Date.parse(s)), { message: 'must be an ISO-8601 date-time' });
const delegationBody = z.strictObject({
  delegateUserId: uuid,
  startsAt: isoDate,
  endsAt: isoDate,
  definitionKeys: z
    .array(z.string().regex(/^[a-z_]+\.[a-z_]+$/))
    .min(1)
    .max(100)
    .optional(),
  /** Admin-only (`workflow.delegation.manage`): create the window on behalf of another user. */
  delegatorUserId: uuid.optional(),
});

const delegationDto = (r: DelegationRow) => ({
  id: r.id,
  delegatorUserId: r.delegatorUserId,
  delegateUserId: r.delegateUserId,
  definitionKeys: r.definitionKeys,
  startsAt: r.startsAt.toISOString(),
  endsAt: r.endsAt.toISOString(),
  status: r.status,
  version: r.version,
});

@Controller('api/v1/workflow')
@UseGuards(WorkflowNestGuard)
export class WorkflowController {
  constructor(@Inject(WORKFLOW_DEPS) private readonly d: WorkflowApiDeps) {}

  // ---- plumbing ---------------------------------------------------------------------------------

  private ctx(req: unknown): TenantContext {
    const ctx = this.d.principal.contextOf(req);
    if (!ctx) throw new ProblemError('AUTH_TOKEN_MISSING');
    return ctx;
  }

  private async tx<T>(ctx: TenantContext, fn: (tx: WorkflowTx) => Promise<T>): Promise<T> {
    try {
      return await this.d.tenantTx(ctx, fn);
    } catch (e) {
      throw mapWorkflowError(e);
    }
  }

  private async has(ctx: TenantContext, permission: string): Promise<boolean> {
    return (await this.d.authz.facade.check(ctx, permission, TENANT_WIDE)).allowed;
  }

  private userId(ctx: TenantContext): string {
    if (ctx.actor.type !== 'USER' || !isUuid(ctx.actor.id))
      throw new ProblemError('AUTHZ_FORBIDDEN');
    return ctx.actor.id;
  }

  /** `NOCODE_WORKFLOWS` is required for tenant-authored definitions (API-033/034/035/037 rows). */
  private async requireNoCode(ctx: TenantContext, tenantAuthored: boolean): Promise<void> {
    if (!tenantAuthored) return;
    const on = await this.d.entitlements.isEnabled(ctx.tenantId, NOCODE).catch(() => false); // fail closed
    if (!on) throw new ProblemError('ENTITLEMENT_MODULE_DISABLED');
  }

  private async audit(
    tx: WorkflowTx,
    ctx: TenantContext,
    req: unknown,
    e: {
      action: string;
      resourceType: string;
      resourceId: string;
      before?: unknown;
      after?: unknown;
      reason?: string;
    },
  ): Promise<void> {
    const r = req as { ip?: string; headers?: Record<string, unknown> };
    const ua = r.headers?.['user-agent'];
    await this.d.audit.record(tx, ctx, {
      ...e,
      sourceChannel: 'API',
      ...(typeof r.ip === 'string' ? { clientIp: r.ip } : {}),
      ...(typeof ua === 'string' && ua !== '' ? { userAgent: ua.slice(0, 512) } : {}),
    });
  }

  private stepUpFresh(req: unknown): boolean {
    const { authTime, amr } = this.d.principal.authenticationOf(req);
    const nowSeconds = Math.floor((this.d.now?.() ?? new Date()).getTime() / 1000);
    return (
      authTime !== undefined &&
      nowSeconds - authTime <= STEP_UP_MAX_AGE_SECONDS &&
      (amr?.includes('mfa') ?? false)
    );
  }

  // ---- API-033 ----------------------------------------------------------------------------------

  @Get('definitions')
  @RequirePermission('workflow.definition.read')
  async listDefinitions(@Req() req: unknown, @Query() q: Record<string, string | undefined>) {
    const ctx = this.ctx(req);
    const limit = intOf('limit', q['limit']);
    return this.tx(ctx, (tx) =>
      this.d.definitions.listDefinitions(tx, ctx.tenantId, {
        ...(q['ownerModule'] ? { ownerModule: q['ownerModule'] } : {}),
        ...(q['cursor'] ? { cursor: q['cursor'] } : {}),
        ...(limit === undefined ? {} : { limit }),
      }),
    );
  }

  @Post('definitions')
  @HttpCode(201)
  @RequirePermission('workflow.definition.write')
  async createDefinition(
    @Req() req: unknown,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const b = parseBody(createDefinitionBody, body);
    await this.requireNoCode(ctx, WorkflowDefinitionService.isTenantAuthoredKey(b.key));
    const dto = await this.tx(ctx, async (tx) => {
      const created = await this.d.definitions.createDefinition(tx, ctx.tenantId, b);
      await this.audit(tx, ctx, req, {
        action: 'workflow.definition.create',
        resourceType: 'workflow_definition',
        resourceId: created.id,
        after: {
          key: created.key,
          ownerModule: created.ownerModule,
          tenantAuthored: created.tenantAuthored,
        },
      });
      return created;
    });
    setEtag(reply, dto.version);
    void reply.header('location', `/api/v1/workflow/definitions/${dto.id}`);
    return dto;
  }

  // ---- API-034 ----------------------------------------------------------------------------------

  @Post('definitions/:id/versions')
  @HttpCode(201)
  @RequirePermission('workflow.definition.write')
  async createDraft(
    @Req() req: unknown,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const definitionId = uuidParam(id);
    const b = parseBody(createDraftBody, body);
    const def = await this.tx(ctx, (tx) =>
      this.d.definitions.getDefinition(tx, ctx.tenantId, definitionId),
    );
    if (!def) throw new ProblemError('NOT_FOUND_RESOURCE');
    await this.requireNoCode(ctx, def.tenantAuthored);
    const dto = await this.tx(ctx, async (tx) => {
      const v = await this.d.definitions.createDraft(
        tx,
        ctx.tenantId,
        definitionId,
        b.copyFromVersionId,
      );
      await this.audit(tx, ctx, req, {
        action: 'workflow.version.create_draft',
        resourceType: 'workflow_version',
        resourceId: v.id,
        after: { definitionId, versionNo: v.versionNo, copiedFrom: b.copyFromVersionId ?? null },
      });
      return v;
    });
    setEtag(reply, dto.version);
    void reply.header('location', `/api/v1/workflow/versions/${dto.id}`);
    return dto;
  }

  // ---- API-035 ----------------------------------------------------------------------------------

  @Put('versions/:id')
  @RequirePermission('workflow.definition.write')
  async replaceGraph(
    @Req() req: unknown,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const versionId = uuidParam(id);
    const pre = await this.tx(ctx, (tx) =>
      this.d.definitions.getVersion(tx, ctx.tenantId, versionId),
    );
    if (!pre) throw new ProblemError('NOT_FOUND_RESOURCE');
    await this.requireNoCode(ctx, pre.tenantAuthored);
    const dto = await this.tx(ctx, async (tx) => {
      const v = await this.d.definitions.replaceDraftGraph(tx, ctx.tenantId, versionId, body);
      await this.audit(tx, ctx, req, {
        action: 'workflow.version.replace_graph',
        resourceType: 'workflow_version',
        resourceId: v.id,
        after: { definitionKey: v.definitionKey, versionNo: v.versionNo },
      });
      return v;
    });
    setEtag(reply, dto.version);
    return dto;
  }

  // ---- API-036 ----------------------------------------------------------------------------------

  @Post('versions/:id/validate')
  @HttpCode(200)
  @RequirePermission('workflow.definition.write')
  async validate(@Req() req: unknown, @Param('id') id: string, @Body() body: unknown) {
    const ctx = this.ctx(req);
    parseBody(emptyBody, body);
    const versionId = uuidParam(id);
    const r = await this.tx(ctx, (tx) => this.d.definitions.validate(tx, ctx.tenantId, versionId));
    return { valid: r.valid, issues: r.issues };
  }

  // ---- API-037 ----------------------------------------------------------------------------------

  @Post('versions/:id/publish')
  @HttpCode(200)
  @RequirePermission('workflow.definition.publish')
  async publish(
    @Req() req: unknown,
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    parseBody(emptyBody, body);
    const versionId = uuidParam(id);
    const expected = requireIfMatch(h);
    const userId = this.userId(ctx);
    const pre = await this.tx(ctx, (tx) =>
      this.d.definitions.getVersion(tx, ctx.tenantId, versionId),
    );
    if (!pre) throw new ProblemError('NOT_FOUND_RESOURCE');
    await this.requireNoCode(ctx, pre.tenantAuthored);
    const dto = await this.tx(ctx, async (tx) => {
      const v = await this.d.definitions.publish(tx, ctx.tenantId, versionId, userId, expected);
      await this.audit(tx, ctx, req, {
        action: 'workflow.version.publish',
        resourceType: 'workflow_version',
        resourceId: v.id,
        after: {
          definitionKey: v.definitionKey,
          versionNo: v.versionNo,
          graphSha256: v.graphSha256,
        },
      });
      return v;
    });
    setEtag(reply, dto.version);
    return dto;
  }

  @Post('versions/:id/retire')
  @HttpCode(200)
  @RequirePermission('workflow.definition.publish')
  async retire(
    @Req() req: unknown,
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    parseBody(emptyBody, body);
    const versionId = uuidParam(id);
    const expected = requireIfMatch(h);
    const pre = await this.tx(ctx, (tx) =>
      this.d.definitions.getVersion(tx, ctx.tenantId, versionId),
    );
    if (!pre) throw new ProblemError('NOT_FOUND_RESOURCE');
    await this.requireNoCode(ctx, pre.tenantAuthored);
    const dto = await this.tx(ctx, async (tx) => {
      const v = await this.d.definitions.retire(tx, ctx.tenantId, versionId, expected);
      await this.audit(tx, ctx, req, {
        action: 'workflow.version.retire',
        resourceType: 'workflow_version',
        resourceId: v.id,
        after: { definitionKey: v.definitionKey, versionNo: v.versionNo },
      });
      return v;
    });
    setEtag(reply, dto.version);
    return dto;
  }

  // ---- API-038 ----------------------------------------------------------------------------------

  /** Dry run over the stored graph with the real validator and the sandboxed condition engine; no writes. */
  @Post('versions/:id/simulate')
  @HttpCode(200)
  @RequirePermission('workflow.definition.write')
  async simulate(@Req() req: unknown, @Param('id') id: string, @Body() body: unknown) {
    const ctx = this.ctx(req);
    const b = parseBody(simulateBody, body);
    const versionId = uuidParam(id);
    const v = await this.tx(ctx, (tx) =>
      this.d.definitions.getVersion(tx, ctx.tenantId, versionId),
    );
    if (!v) throw new ProblemError('NOT_FOUND_RESOURCE');
    return simulateWorkflow(
      v.graph,
      {
        context: b.context,
        decisions: b.decisions.map((x) => ({
          decision: x.decision,
          ...(x.nodeId === undefined ? {} : { nodeId: x.nodeId }),
        })),
      },
      this.d.conditions,
    );
  }

  // ---- API-039 ----------------------------------------------------------------------------------

  @Get('instances/:id')
  @AllowWithoutPermission()
  async getInstance(
    @Req() req: unknown,
    @Param('id') id: string,
    @Query() q: Record<string, string | undefined>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const instanceId = uuidParam(id);
    const limit = intOf('limit', q['limit']);
    let allowed = await this.has(ctx, 'workflow.instance.read');
    const dto = await this.tx(ctx, async (tx) => {
      if (!allowed && this.d.canReadSubject) {
        const s = await this.d.queries.instanceSubject(tx, ctx.tenantId, instanceId);
        if (s) allowed = await this.d.canReadSubject(ctx, s);
      }
      // Existence is not disclosed to a caller without any read right (same 403 as a denied read).
      if (!allowed) throw new ProblemError('AUTHZ_FORBIDDEN');
      return this.d.queries.getInstance(tx, ctx.tenantId, instanceId, {
        ...(q['cursor'] ? { cursor: q['cursor'] } : {}),
        ...(limit === undefined ? {} : { limit }),
      });
    });
    setEtag(reply, dto.version);
    return dto;
  }

  @Post('instances/:id/cancel')
  @HttpCode(200)
  @RequirePermission('workflow.instance.cancel')
  async cancel(@Req() req: unknown, @Param('id') id: string, @Body() body: unknown) {
    const ctx = this.ctx(req);
    const b = parseBody(cancelBody, body);
    const instanceId = uuidParam(id);
    return this.tx(ctx, async (tx) => {
      await this.d.runtime.cancel(
        tx,
        { tenantId: ctx.tenantId, correlationId: ctx.correlationId },
        { instanceId, actorId: ctx.actor.id, reason: b.reason },
      );
      await this.audit(tx, ctx, req, {
        action: 'workflow.instance.cancel',
        resourceType: 'workflow_instance',
        resourceId: instanceId,
        reason: b.reason,
      });
      return this.d.queries.getInstance(tx, ctx.tenantId, instanceId);
    });
  }

  @Post('instances/:id/retry')
  @HttpCode(200)
  @RequirePermission('workflow.instance.retry')
  async retry(@Req() req: unknown, @Param('id') id: string, @Body() body: unknown) {
    const ctx = this.ctx(req);
    const b = parseBody(retryBody, body);
    const instanceId = uuidParam(id);
    return this.tx(ctx, async (tx) => {
      await this.d.runtime.retry(
        tx,
        { tenantId: ctx.tenantId, correlationId: ctx.correlationId },
        { instanceId, actorId: ctx.actor.id },
      );
      await this.audit(tx, ctx, req, {
        action: 'workflow.instance.retry',
        resourceType: 'workflow_instance',
        resourceId: instanceId,
        ...(b.reason === undefined ? {} : { reason: b.reason }),
      });
      return this.d.queries.getInstance(tx, ctx.tenantId, instanceId);
    });
  }

  // ---- API-040 ----------------------------------------------------------------------------------

  @Get('tasks')
  @AllowWithoutPermission()
  async listTasks(@Req() req: unknown, @Query() q: Record<string, string | undefined>) {
    const ctx = this.ctx(req);
    const assignee = q['assignee'] ?? 'me';
    const limit = intOf('limit', q['limit']);
    let who: { kind: 'ME'; userId: string } | { kind: 'QUEUE'; queue: QueueCode };
    if (assignee === 'me') who = { kind: 'ME', userId: this.userId(ctx) };
    else if (assignee === 'queue:HR' || assignee === 'queue:TENANT_ADMIN') {
      if (!(await this.has(ctx, 'workflow.queue.read'))) throw new ProblemError('AUTHZ_FORBIDDEN');
      who = { kind: 'QUEUE', queue: assignee.slice('queue:'.length) as QueueCode };
    } else
      throw validationFailed('assignee', 'assignee must be me, queue:HR or queue:TENANT_ADMIN');
    return this.tx(ctx, (tx) =>
      this.d.queries.listTasks(tx, ctx.tenantId, {
        assignee: who,
        ...(q['status'] ? { status: q['status'] } : {}),
        ...(q['cursor'] ? { cursor: q['cursor'] } : {}),
        ...(limit === undefined ? {} : { limit }),
      }),
    );
  }

  // ---- API-041 ----------------------------------------------------------------------------------

  /** Assignee, active delegate or queue member (decided by the runtime), SoD, step-up when the node asks. */
  @Post('tasks/:id/decisions')
  @HttpCode(200)
  @AllowWithoutPermission()
  async decide(
    @Req() req: unknown,
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const userId = this.userId(ctx);
    const b = parseBody(decisionBody, body);
    const taskId = uuidParam(id);
    const expected = requireIfMatch(h);
    const stepUp = this.stepUpFresh(req);
    try {
      const dto = await this.tx(ctx, async (tx) => {
        const cur = await this.d.queries.getTask(tx, ctx.tenantId, taskId);
        if (!cur) throw new ProblemError('NOT_FOUND_RESOURCE');
        assertVersion(expected, cur.version);
        await this.d.runtime.decide(
          tx,
          { tenantId: ctx.tenantId, correlationId: ctx.correlationId },
          {
            taskId,
            actorUserId: userId,
            decision: b.decision,
            ...(b.comment === undefined ? {} : { comment: b.comment }),
            expectedVersion: cur.version,
            stepUpSatisfied: stepUp,
          },
        );
        await this.audit(tx, ctx, req, {
          action: 'workflow.task.decide',
          resourceType: 'workflow_task',
          resourceId: taskId,
          after: { decision: b.decision },
        });
        return (await this.d.queries.getTask(tx, ctx.tenantId, taskId))!;
      });
      setEtag(reply, dto.version);
      return dto;
    } catch (e) {
      // The step-up failure must carry the challenge header like the guard's own step-up denial.
      if (e instanceof ProblemError && e.code === 'AUTH_STEP_UP_REQUIRED')
        void reply.header(
          'www-authenticate',
          `Bearer error="insufficient_user_authentication", max_age=${String(STEP_UP_MAX_AGE_SECONDS)}`,
        );
      throw e;
    }
  }

  // ---- API-053 ----------------------------------------------------------------------------------

  @Get('delegations')
  @AllowWithoutPermission()
  async listDelegations(@Req() req: unknown, @Query() q: Record<string, string | undefined>) {
    const ctx = this.ctx(req);
    const me = this.userId(ctx);
    const delegator = q['delegatorUserId'] ?? me;
    if (!isUuid(delegator)) throw validationFailed('delegatorUserId', 'must be a user id');
    if (delegator !== me && !(await this.has(ctx, 'workflow.delegation.manage')))
      throw new ProblemError('AUTHZ_FORBIDDEN');
    const active = q['active'] === undefined ? true : q['active'] !== 'false';
    const rows = await this.tx(ctx, (tx) =>
      this.d.delegations.list(tx, ctx.tenantId, { delegatorUserId: delegator, activeOnly: active }),
    );
    return { items: rows.map(delegationDto), nextCursor: null };
  }

  @Post('delegations')
  @HttpCode(201)
  @AllowWithoutPermission()
  async createDelegation(
    @Req() req: unknown,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const me = this.userId(ctx);
    const b = parseBody(delegationBody, body);
    const delegator = b.delegatorUserId ?? me;
    if (delegator !== me && !(await this.has(ctx, 'workflow.delegation.manage')))
      throw new ProblemError('AUTHZ_FORBIDDEN');
    const row = await this.tx(ctx, async (tx) => {
      const created = await this.d.delegations.create(tx, ctx.tenantId, {
        delegatorUserId: delegator,
        delegateUserId: b.delegateUserId,
        startsAt: new Date(b.startsAt),
        endsAt: new Date(b.endsAt),
        ...(b.definitionKeys === undefined ? {} : { definitionKeys: b.definitionKeys }),
      });
      await this.audit(tx, ctx, req, {
        action: 'workflow.delegation.create',
        resourceType: 'delegation',
        resourceId: created.id,
        after: delegationDto(created),
      });
      return created;
    });
    setEtag(reply, row.version);
    void reply.header('location', `/api/v1/workflow/delegations/${row.id}`);
    return delegationDto(row);
  }

  @Delete('delegations/:id')
  @HttpCode(204)
  @AllowWithoutPermission()
  async revokeDelegation(@Req() req: unknown, @Param('id') id: string): Promise<void> {
    const ctx = this.ctx(req);
    const me = this.userId(ctx);
    const delegationId = uuidParam(id);
    const manage = await this.has(ctx, 'workflow.delegation.manage');
    await this.tx(ctx, async (tx) => {
      const cur = await this.d.delegations.get(tx, ctx.tenantId, delegationId);
      if (!cur) throw new ProblemError('NOT_FOUND_RESOURCE');
      if (cur.delegatorUserId !== me && !manage) throw new ProblemError('NOT_FOUND_RESOURCE');
      const revoked = await this.d.delegations.revoke(tx, ctx.tenantId, delegationId);
      await this.audit(tx, ctx, req, {
        action: 'workflow.delegation.revoke',
        resourceType: 'delegation',
        resourceId: delegationId,
        before: delegationDto(cur),
        after: delegationDto(revoked),
      });
    });
  }
}
