// Notification API: API-042 GET|PUT|POST /notifications/templates[/{key}/overrides/{channel}/{locale}][/preview],
// API-043 GET|PUT /notifications/channel-config and POST|DELETE /notifications/push-subscriptions[/{id}],
// API-044 GET /notifications (R0 LLD §7.1). Admin routes use `@RequirePermission`; the self routes (push
// subscriptions, in-app feed) authenticate only and are scoped to the caller's own account by the services.
// Idempotency-Key (IK on push subscribe) belongs to the shared pipeline (P10).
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

import { AllowWithoutPermission, RequirePermission } from '@ems/authz';
import { ProblemError, type TenantContext } from '@ems/kernel';

import { parseIfMatch, setEtag } from '../http/concurrency/etag.js';
import type { NotificationApiDeps } from './notification-deps.js';

export const NOTIFICATION_DEPS = Symbol('NOTIFICATION_DEPS');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

@Injectable()
export class NotificationNestGuard implements CanActivate {
  constructor(@Inject(NOTIFICATION_DEPS) private readonly d: NotificationApiDeps) {}
  canActivate(context: ExecutionContext): Promise<boolean> {
    return this.d.authz.guard.canActivate(context as never);
  }
}

const overrideBody = z.strictObject({
  subject: z.string().nullable().optional(),
  body: z.string(),
});
const previewBody = z.strictObject({
  key: z.string(),
  channel: z.string(),
  locale: z.string(),
  subject: z.string().nullable().optional(),
  body: z.string().optional(),
  variables: z.record(z.string(), z.unknown()),
});
const channelBody = z.strictObject({
  channel: z.string(),
  enabled: z.boolean(),
  senderName: z.string().nullable().optional(),
  replyTo: z.string().nullable().optional(),
});
const pushBody = z.strictObject({
  endpoint: z.string(),
  keys: z.strictObject({ p256dh: z.string(), auth: z.string() }),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (r.success) return r.data;
  throw new ProblemError(
    r.error.issues.some((i) => i.code === 'unrecognized_keys')
      ? 'VALIDATION_UNKNOWN_FIELD'
      : 'VALIDATION_FAILED',
    {
      errors: r.error.issues.map((i) => ({
        path: i.path.join('.') || '$',
        code: i.code,
        message: i.message,
      })),
    },
  );
}

function limitOf(v: string | undefined): number | undefined {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1)
    throw new ProblemError('VALIDATION_FAILED', {
      errors: [{ path: 'limit', code: 'invalid', message: 'limit must be a positive integer' }],
    });
  return n;
}

/** Optional optimistic-concurrency guard: the first usable `If-Match` version, when sent. */
function optionalIfMatch(h: Record<string, unknown>): number | undefined {
  const v = h['if-match'];
  const versions = parseIfMatch(
    typeof v === 'string' || Array.isArray(v) ? (v as string | string[]) : undefined,
  );
  return versions[0];
}

@Controller('api/v1/notifications')
@UseGuards(NotificationNestGuard)
export class NotificationController {
  constructor(@Inject(NOTIFICATION_DEPS) private readonly d: NotificationApiDeps) {}

  private ctx(req: unknown): TenantContext {
    const ctx = this.d.principal.contextOf(req);
    if (!ctx) throw new ProblemError('AUTH_TOKEN_MISSING');
    return ctx;
  }

  private userId(ctx: TenantContext): string {
    if (ctx.actor.type !== 'USER' || !UUID.test(ctx.actor.id))
      throw new ProblemError('AUTHZ_FORBIDDEN');
    return ctx.actor.id;
  }

  // ---- API-042 ----------------------------------------------------------------------------------

  @Get('templates')
  @RequirePermission('notification.template.read')
  async listTemplates(@Req() req: unknown) {
    return { items: await this.d.templates.list(this.ctx(req)) };
  }

  @Put('templates/:key/overrides/:channel/:locale')
  @RequirePermission('notification.template.write')
  async putOverride(
    @Req() req: unknown,
    @Headers() h: Record<string, unknown>,
    @Param('key') key: string,
    @Param('channel') channel: string,
    @Param('locale') locale: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const b = parse(overrideBody, body);
    const expectedVersion = optionalIfMatch(h);
    const dto = await this.d.templates.putOverride(this.ctx(req), {
      key,
      channel,
      locale,
      body: b.body,
      ...(b.subject === undefined ? {} : { subject: b.subject }),
      ...(expectedVersion === undefined ? {} : { expectedVersion }),
    });
    if (dto.override) setEtag(reply, dto.override.version);
    return dto;
  }

  /** Draft preview is part of authoring: gated by the write permission. */
  @Post('templates/preview')
  @HttpCode(200)
  @RequirePermission('notification.template.write')
  async preview(@Req() req: unknown, @Body() body: unknown) {
    const b = parse(previewBody, body);
    return this.d.templates.preview(this.ctx(req), {
      key: b.key,
      channel: b.channel,
      locale: b.locale,
      variables: b.variables,
      ...(b.subject === undefined ? {} : { subject: b.subject }),
      ...(b.body === undefined ? {} : { body: b.body }),
    });
  }

  // ---- API-043 ----------------------------------------------------------------------------------

  @Get('channel-config')
  @RequirePermission('notification.channel.write')
  async listChannelConfig(@Req() req: unknown) {
    return { items: await this.d.channels.listConfigs(this.ctx(req)) };
  }

  @Put('channel-config')
  @RequirePermission('notification.channel.write')
  async putChannelConfig(
    @Req() req: unknown,
    @Headers() h: Record<string, unknown>,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const b = parse(channelBody, body);
    const expectedVersion = optionalIfMatch(h);
    const dto = await this.d.channels.putConfig(this.ctx(req), {
      channel: b.channel,
      enabled: b.enabled,
      ...(b.senderName === undefined ? {} : { senderName: b.senderName }),
      ...(b.replyTo === undefined ? {} : { replyTo: b.replyTo }),
      ...(expectedVersion === undefined ? {} : { expectedVersion }),
    });
    setEtag(reply, dto.version);
    return dto;
  }

  @Post('push-subscriptions')
  @HttpCode(201)
  @AllowWithoutPermission()
  async subscribePush(
    @Req() req: unknown,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const b = parse(pushBody, body);
    const out = await this.d.channels.subscribePush(ctx, this.userId(ctx), b);
    void reply.header('location', `/api/v1/notifications/push-subscriptions/${out.id}`);
    return out;
  }

  @Delete('push-subscriptions/:id')
  @HttpCode(204)
  @AllowWithoutPermission()
  async unsubscribePush(@Req() req: unknown, @Param('id') id: string): Promise<void> {
    const ctx = this.ctx(req);
    await this.d.channels.unsubscribePush(ctx, this.userId(ctx), id);
  }

  // ---- API-044 ----------------------------------------------------------------------------------

  /**
   * `?recipient=me` is the caller's in-app feed (self, rendered); any other query is the admin delivery log
   * (`notification.log.read`; `recipient=<userId>` filters one user) and never returns variables.
   */
  @Get()
  @AllowWithoutPermission()
  async list(@Req() req: unknown, @Query() q: Record<string, string | undefined>) {
    const ctx = this.ctx(req);
    const limit = limitOf(q['limit']);
    const filters = {
      ...(q['channel'] ? { channel: q['channel'] } : {}),
      ...(q['status'] ? { status: q['status'] } : {}),
      ...(q['cursor'] ? { cursor: q['cursor'] } : {}),
      ...(limit === undefined ? {} : { limit }),
    };
    if (q['recipient'] === 'me')
      return this.d.queries.list(ctx, { kind: 'SELF', userAccountId: this.userId(ctx) }, filters);
    const allowed = (
      await this.d.authz.facade.check(ctx, 'notification.log.read', { scopeAttributes: {} })
    ).allowed;
    if (!allowed) throw new ProblemError('AUTHZ_FORBIDDEN');
    return this.d.queries.list(
      ctx,
      { kind: 'ADMIN', ...(q['recipient'] ? { recipientUserId: q['recipient'] } : {}) },
      filters,
    );
  }
}
