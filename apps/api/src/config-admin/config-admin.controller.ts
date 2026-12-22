// Config admin API: API-029 GET /entitlements, API-030 GET /config/{namespace}, API-031 PUT
// /config/{namespace}/{key}, API-032 custom-field registry (R0 LLD §7.1). Permission gating is
// `@RequirePermission` (tenant-wide, guard default) + `ConfigAdminNestGuard`. Per-namespace entitlement
// ("per namespace" feature column) is enforced by `ConfigService` against the key's registered entitlement.
// Idempotency-Key (IK rows) belongs to the shared idempotency interceptor.
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Injectable,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import { RequirePermission } from '@ems/authz';
import {
  CONFIG_SCOPE_TYPES,
  type ConfigScopeType,
  type CustomFieldDefinitionCreate,
  type CustomFieldDefinitionDto,
  type CustomFieldDefinitionPatch,
} from '@ems/config';
import { ProblemError, type TenantContext } from '@ems/kernel';

import { assertVersion, requireIfMatch, setEtag } from '../http/concurrency/etag.js';
import { CONFIG_ADMIN_DEPS, type ConfigAdminApiDeps } from './config-admin-deps.js';

@Injectable()
export class ConfigAdminNestGuard implements CanActivate {
  constructor(@Inject(CONFIG_ADMIN_DEPS) private readonly d: ConfigAdminApiDeps) {}
  canActivate(context: ExecutionContext): Promise<boolean> | boolean {
    return this.d.guard.canActivate(context);
  }
}

type Q = Record<string, string | undefined>;

const bad = (path: string, message: string): ProblemError =>
  new ProblemError('VALIDATION_FAILED', { errors: [{ path, code: 'invalid', message }] });

function objectBody(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw bad('$', 'request body must be a JSON object');
  return body as Record<string, unknown>;
}

function ctxOf(d: ConfigAdminApiDeps, req: unknown): TenantContext {
  const ctx = d.principal.contextOf(req);
  if (!ctx) throw new ProblemError('AUTH_TOKEN_MISSING');
  return ctx;
}

@Controller('api/v1/entitlements')
@UseGuards(ConfigAdminNestGuard)
export class EntitlementsController {
  constructor(@Inject(CONFIG_ADMIN_DEPS) private readonly d: ConfigAdminApiDeps) {}

  @Get()
  @RequirePermission('config.entitlement.read')
  async overview(@Req() req: unknown) {
    return this.d.entitlements.view(ctxOf(this.d, req));
  }
}

@Controller('api/v1/config')
@UseGuards(ConfigAdminNestGuard)
export class ConfigValuesController {
  constructor(@Inject(CONFIG_ADMIN_DEPS) private readonly d: ConfigAdminApiDeps) {}

  @Get(':namespace')
  @RequirePermission('config.value.read')
  async resolve(@Req() req: unknown, @Param('namespace') namespace: string, @Query() q: Q) {
    const scopeType = q['scopeType'];
    if (scopeType !== undefined && !(CONFIG_SCOPE_TYPES as readonly string[]).includes(scopeType))
      throw bad('scopeType', `scopeType must be one of ${CONFIG_SCOPE_TYPES.join(', ')}`);
    const scopeId = q['scopeId'];
    return this.d.config.resolve(
      ctxOf(this.d, req),
      namespace,
      scopeType === undefined
        ? undefined
        : { type: scopeType as ConfigScopeType, ...(scopeId ? { id: scopeId } : {}) },
      q['asOf'] || undefined,
    );
  }

  @Put(':namespace/:key')
  @HttpCode(200)
  @RequirePermission('config.value.write')
  async setValue(
    @Req() req: unknown,
    @Param('namespace') namespace: string,
    @Param('key') key: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const b = objectBody(body);
    const unknownKeys = Object.keys(b).filter(
      (k) => !['scopeType', 'scopeId', 'value', 'effectiveFrom'].includes(k),
    );
    if (unknownKeys.length > 0)
      throw new ProblemError('VALIDATION_UNKNOWN_FIELD', {
        errors: unknownKeys.map((k) => ({ path: k, code: 'unknown', message: 'unknown field' })),
      });
    if (typeof b['scopeType'] !== 'string') throw bad('scopeType', 'scopeType is required');
    if (typeof b['effectiveFrom'] !== 'string')
      throw bad('effectiveFrom', 'effectiveFrom is required');
    if (!('value' in b)) throw bad('value', 'value is required');
    const scopeId = b['scopeId'];
    if (scopeId !== undefined && scopeId !== null && typeof scopeId !== 'string')
      throw bad('scopeId', 'scopeId must be a string');
    const dto = await this.d.config.setValue(ctxOf(this.d, req), namespace, key, {
      scopeType: b['scopeType'],
      scopeId: scopeId ?? null,
      value: b['value'],
      effectiveFrom: b['effectiveFrom'],
    });
    setEtag(reply, dto.version);
    return dto;
  }
}

// [DERIVED] The LLD row lists only `config.custom_field.write` (no read key exists in ref.permissions), so it
// gates every method of the registry, including reads.
@Controller('api/v1/config/custom-fields')
@UseGuards(ConfigAdminNestGuard)
export class CustomFieldsController {
  constructor(@Inject(CONFIG_ADMIN_DEPS) private readonly d: ConfigAdminApiDeps) {}

  private etag(reply: FastifyReply, dto: CustomFieldDefinitionDto): CustomFieldDefinitionDto {
    setEtag(reply, dto.version);
    return dto;
  }

  /** The service has no CAS input; compare the accepted versions with the current definition version. */
  private async precondition(ctx: TenantContext, id: string, h: Record<string, unknown>) {
    const expected = requireIfMatch(h);
    assertVersion(expected, (await this.d.customFields.get(ctx, id)).version);
  }

  @Get()
  @RequirePermission('config.custom_field.write')
  async list(@Req() req: unknown, @Query() q: Q) {
    let limit: number | undefined;
    if (q['limit'] !== undefined) {
      limit = Number(q['limit']);
      if (!Number.isInteger(limit) || limit < 1)
        throw bad('limit', 'limit must be a positive integer');
    }
    return this.d.customFields.list(ctxOf(this.d, req), {
      ...(q['entity'] ? { entity: q['entity'] } : {}),
      ...(q['status'] ? { status: q['status'] } : {}),
      ...(q['cursor'] ? { after: q['cursor'] } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
  }

  @Post()
  @HttpCode(201)
  @RequirePermission('config.custom_field.write')
  async create(
    @Req() req: unknown,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const b = objectBody(body);
    if (typeof b['entity'] !== 'string') throw bad('entity', 'entity is required');
    if (typeof b['key'] !== 'string') throw bad('key', 'key is required');
    if (typeof b['type'] !== 'string') throw bad('type', 'type is required');
    if (
      typeof b['labelI18n'] !== 'object' ||
      b['labelI18n'] === null ||
      Array.isArray(b['labelI18n'])
    )
      throw bad('labelI18n', 'labelI18n must be an object');
    return this.etag(
      reply,
      await this.d.customFields.create(
        ctxOf(this.d, req),
        b as unknown as CustomFieldDefinitionCreate,
      ),
    );
  }

  @Get(':id')
  @RequirePermission('config.custom_field.write')
  async get(
    @Req() req: unknown,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return this.etag(reply, await this.d.customFields.get(ctxOf(this.d, req), id));
  }

  @Patch(':id')
  @RequirePermission('config.custom_field.write')
  async patch(
    @Req() req: unknown,
    @Param('id') id: string,
    @Headers() h: Record<string, unknown>,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = ctxOf(this.d, req);
    await this.precondition(ctx, id, h);
    return this.etag(
      reply,
      await this.d.customFields.update(ctx, id, objectBody(body) as CustomFieldDefinitionPatch),
    );
  }

  @Post(':id/publish')
  @HttpCode(200)
  @RequirePermission('config.custom_field.write')
  async publish(
    @Req() req: unknown,
    @Param('id') id: string,
    @Headers() h: Record<string, unknown>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = ctxOf(this.d, req);
    await this.precondition(ctx, id, h);
    return this.etag(reply, await this.d.customFields.publish(ctx, id));
  }

  @Post(':id/retire')
  @HttpCode(200)
  @RequirePermission('config.custom_field.write')
  async retire(
    @Req() req: unknown,
    @Param('id') id: string,
    @Headers() h: Record<string, unknown>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = ctxOf(this.d, req);
    await this.precondition(ctx, id, h);
    return this.etag(reply, await this.d.customFields.retire(ctx, id));
  }
}
