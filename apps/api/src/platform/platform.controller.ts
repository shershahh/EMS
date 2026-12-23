// Platform-operator API: API-056 POST /platform/tenants, 057 GET /platform/tenants[/{id}], 058 POST
// /platform/tenants/{id}/transitions, 059 GET /platform/approvals, 060 POST /platform/approvals/{id}/decision,
// 069 GET /platform/audit. Auth = platform JWT (realm "platform", MFA) + an ACTIVE `platform_operators` row
// (CONF-IMPL-R0-17). SUPER_ADMIN enforcement of writes lives in LifecycleService (defence in depth); here the
// role gates are explicit so reads and writes fail closed before any service call.
import { createHash } from 'node:crypto';

import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import type { FeatureFlagView } from '@ems/config';
import { ProblemError } from '@ems/kernel';
import { bearerToken, type PlatformOperator, type PlatformRole } from '@ems/identity';

import {
  assertVersion,
  formatEtag,
  parseIfMatch,
  preconditionRequired,
  setEtag,
} from '../http/concurrency/etag.js';

import type { PlatformDeps } from './platform-deps.js';

export const PLATFORM_DEPS = Symbol('PLATFORM_DEPS');

const IK = /^[A-Za-z0-9._~:-]{8,128}$/;
const TARGETS = [
  'TRIAL',
  'ACTIVE',
  'PAST_DUE',
  'RESTRICTED',
  'SECURITY_LOCK',
  'OFFBOARDING',
  'UNLOCK',
] as const;

const createBody = z.strictObject({
  slug: z.string(),
  legalName: z.string().min(1).max(200),
  verifiedEntity: z
    .strictObject({ type: z.enum(['PAN', 'GSTIN', 'DOMAIN']), ref: z.string().min(1).max(64) })
    .optional(),
  planTier: z.enum(['FREE', 'STANDARD', 'ENTERPRISE']).optional(),
  residencyMode: z.enum(['STANDARD', 'INDIA_STRICT']).optional(),
  adminEmail: z.string().max(254),
});
const transitionBody = z.strictObject({
  target: z.enum(TARGETS),
  reason: z.string(),
  emergency: z.boolean().optional(),
  expectedStatusVersion: z
    .union([z.number().int().nonnegative(), z.string().regex(/^\d{1,18}$/)])
    .optional(),
});
const decisionBody = z.strictObject({
  decision: z.enum(['APPROVE', 'REJECT']),
  comment: z.string(),
});

const entitlementBody = z.strictObject({
  enabled: z.boolean(),
  source: z.string(),
  validUntil: z.string().nullable().optional(),
});
const quotaBody = z.strictObject({ limit: z.string() });
// API-063 body `{value}`; the service checks the value against the flag's `value_type`.
const flagBody = z.strictObject({ value: z.union([z.boolean(), z.string(), z.number()]) });
const ALL_OPERATOR_ROLES: readonly PlatformRole[] = [
  'SUPER_ADMIN',
  'PLATFORM_SRE',
  'PLATFORM_READONLY',
];

/** `FeatureFlagDto` shape (CONF-IMPL candidate: the LLD names the DTO but does not define it). */
function flagDto(v: FeatureFlagView) {
  const d = v.definition;
  return {
    key: d.key,
    description: d.description,
    valueType: d.valueType,
    defaultValue: d.defaultValue,
    ownerModule: d.ownerModule,
    expiresAt: d.expiresAt,
    version: d.version,
    updatedAt: d.updatedAt.toISOString(),
    overrides: v.overrides.map((o) => ({
      scope: o.scope,
      ref: o.scopeRef,
      value: o.value,
      updatedBy: o.updatedBy,
      updatedAt: o.updatedAt.toISOString(),
    })),
  };
}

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

/** UUIDv7-shaped id derived from (operator, key): a replayed API-056 maps to the same tenant (CONF-IMPL-R0-18). */
export function deriveTenantId(operatorId: string, key: string): string {
  const h = createHash('sha256').update(`platform.tenant.create\0${operatorId}\0${key}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x70;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

const num = (v: string | undefined): number | undefined =>
  v === undefined ? undefined : Number(v);
const date = (v: string | undefined): Date | undefined =>
  v === undefined ? undefined : new Date(v);

@Controller('api/v1/platform')
export class PlatformController {
  constructor(@Inject(PLATFORM_DEPS) private readonly d: PlatformDeps) {}

  private async operator(
    headers: Record<string, unknown>,
    allowed: readonly PlatformRole[],
  ): Promise<PlatformOperator> {
    const claims = await this.d.verifier.verifyPlatform(bearerToken(headers['authorization']));
    const op = await this.d.directory.bySubject(claims.sub);
    if (!op) throw new ProblemError('AUTH_TOKEN_INVALID');
    if (!op.roles.some((r) => allowed.includes(r))) throw new ProblemError('AUTHZ_FORBIDDEN');
    return op;
  }

  @Post('tenants')
  @HttpCode(202)
  async create(
    @Headers() h: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<TenantResponse> {
    const op = await this.operator(h, ['SUPER_ADMIN']);
    const key = h['idempotency-key'];
    if (typeof key !== 'string' || !IK.test(key))
      throw new ProblemError('VALIDATION_FAILED', {
        detail: 'Idempotency-Key header (8-128 chars) is required',
      });
    const b = parse(createBody, body);
    const tenantId = deriveTenantId(op.id, key);
    await this.d.provisioning.start({
      tenantId,
      slug: b.slug,
      legalName: b.legalName,
      adminEmail: b.adminEmail,
      ...(b.verifiedEntity ? { verifiedEntity: b.verifiedEntity } : {}),
      ...(b.planTier ? { planTier: b.planTier } : {}),
      ...(b.residencyMode ? { residencyMode: b.residencyMode } : {}),
    });
    await this.d.enqueueProvisioning(tenantId);
    return { tenant: await this.d.queries.getTenant(tenantId) };
  }

  @Get('tenants')
  async list(
    @Headers() h: Record<string, unknown>,
    @Query() q: Record<string, string | undefined>,
  ) {
    await this.operator(h, ['SUPER_ADMIN', 'PLATFORM_SRE', 'PLATFORM_READONLY']);
    return this.d.queries.listTenants({
      ...(q['status'] ? { status: q['status'] } : {}),
      ...(q['cursor'] ? { cursor: q['cursor'] } : {}),
      ...(q['limit'] ? { limit: Number(q['limit']) } : {}),
    });
  }

  @Get('tenants/:id')
  async get(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    await this.operator(h, ['SUPER_ADMIN', 'PLATFORM_SRE', 'PLATFORM_READONLY']);
    const t = await this.d.queries.getTenant(id);
    reply.header('etag', formatEtag(Number(t.statusVersion)));
    return t;
  }

  @Post('tenants/:id/transitions')
  @HttpCode(200)
  async transition(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const op = await this.operator(h, ['SUPER_ADMIN']);
    const b = parse(transitionBody, body);
    // d6 (CONF-IMPL-R0-18): the version precondition may come as If-Match and/or `expectedStatusVersion`; when both are present they must agree.
    const fromHeader = parseIfMatch(h['if-match'] as string | undefined);
    const fromBody =
      b.expectedStatusVersion === undefined ? undefined : Number(b.expectedStatusVersion);
    if (fromHeader.length === 0 && fromBody === undefined) throw preconditionRequired();
    if (fromBody !== undefined && fromHeader.length > 0) assertVersion(fromHeader, fromBody);
    const expected = fromBody ?? fromHeader[0]!;
    const current = await this.d.queries.getTenant(id);
    // UNLOCK = return to the pre-lock state (TL-12), resolved from the stored `status_before_lock`.
    let target = b.target as string;
    if (target === 'UNLOCK') {
      if (current.status !== 'SECURITY_LOCK') throw new ProblemError('CONTROL_TRANSITION_INVALID');
      target = current.statusBeforeLock ?? '';
    }
    const out = await this.d.lifecycle.requestTransition({
      tenantId: id,
      target: target as never,
      reason: b.reason,
      expectedStatusVersion: expected,
      actor: { type: 'PLATFORM_OPERATOR', id: op.id },
      correlationId: this.d.newCorrelationId(),
      ...(b.emergency === undefined ? {} : { emergency: b.emergency }),
    });
    if (out.kind === 'APPROVAL_REQUIRED') {
      reply.status(202);
      return { outcome: 'APPROVAL_REQUIRED', approval: out.approval };
    }
    setEtag(reply, Number(out.tenant.statusVersion));
    return {
      outcome: 'APPLIED',
      tenant: { ...out.tenant, statusVersion: String(out.tenant.statusVersion) },
    };
  }

  @Get('approvals')
  async approvals(
    @Headers() h: Record<string, unknown>,
    @Query() q: Record<string, string | undefined>,
  ) {
    await this.operator(h, ['SUPER_ADMIN', 'PLATFORM_SRE', 'PLATFORM_READONLY']);
    return this.d.queries.listApprovals({
      ...(q['status'] ? { status: q['status'] } : {}),
      ...(q['cursor'] ? { cursor: q['cursor'] } : {}),
      ...(q['limit'] ? { limit: Number(q['limit']) } : {}),
    });
  }

  @Post('approvals/:id/decision')
  @HttpCode(200)
  async decide(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const op = await this.operator(h, ['SUPER_ADMIN']);
    const b = parse(decisionBody, body);
    const versions = parseIfMatch(h['if-match'] as string | undefined);
    if (versions.length === 0) throw preconditionRequired();
    const rec = await this.d.lifecycle.decide({
      approvalId: id,
      operatorId: op.id,
      decision: b.decision,
      comment: b.comment,
      expectedVersion: versions[0]!,
      correlationId: this.d.newCorrelationId(),
    });
    setEtag(reply, rec.version);
    return rec;
  }

  /** API-061. */
  @Put('tenants/:id/entitlements/:module')
  @HttpCode(200)
  async setEntitlement(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Param('module') moduleCode: string,
    @Body() body: unknown,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const op = await this.operator(h, ['SUPER_ADMIN']);
    const b = parse(entitlementBody, body);
    const r = await this.d.entitlements.setEntitlement({
      tenantId: id,
      moduleCode,
      enabled: b.enabled,
      source: b.source,
      ...(b.validUntil === undefined ? {} : { validUntil: b.validUntil }),
      operatorId: op.id,
      correlationId: this.d.newCorrelationId(),
      sourceIp: req.ip,
    });
    setEtag(reply, r.version);
    return {
      tenantId: r.tenantId,
      module: r.moduleCode,
      enabled: r.enabled,
      source: r.source,
      validUntil: r.validUntil === null ? null : r.validUntil.toISOString(),
      version: r.version,
    };
  }

  /** API-062. */
  @Put('tenants/:id/quotas/:quota')
  @HttpCode(200)
  async setQuota(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Param('quota') quotaCode: string,
    @Body() body: unknown,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const op = await this.operator(h, ['SUPER_ADMIN']);
    const b = parse(quotaBody, body);
    const r = await this.d.entitlements.setQuota({
      tenantId: id,
      quotaCode,
      limit: b.limit,
      operatorId: op.id,
      correlationId: this.d.newCorrelationId(),
      sourceIp: req.ip,
    });
    setEtag(reply, r.version);
    return { tenantId: r.tenantId, quota: r.quotaCode, limit: r.limit, version: r.version };
  }

  /** API-063 reads: all operator roles. */
  @Get('feature-flags')
  async listFlags(@Headers() h: Record<string, unknown>) {
    await this.operator(h, ALL_OPERATOR_ROLES);
    return { items: (await this.d.flags.list()).map(flagDto) };
  }

  @Get('feature-flags/:key')
  async getFlag(@Headers() h: Record<string, unknown>, @Param('key') key: string) {
    await this.operator(h, ALL_OPERATOR_ROLES);
    return flagDto(await this.d.flags.get(key));
  }

  /** API-063 write: replaces the L0 registry default. SUPER_ADMIN, PLATFORM_SRE. */
  @Put('feature-flags/:key')
  @HttpCode(200)
  async setFlagDefault(
    @Headers() h: Record<string, unknown>,
    @Param('key') key: string,
    @Body() body: unknown,
    @Req() req: FastifyRequest,
  ) {
    const op = await this.operator(h, ['SUPER_ADMIN', 'PLATFORM_SRE']);
    const b = parse(flagBody, body);
    return flagDto(
      await this.d.flagAdmin.setDefault({
        key,
        value: b.value,
        operatorId: op.id,
        correlationId: this.d.newCorrelationId(),
        sourceIp: req.ip,
      }),
    );
  }

  /** API-063 write: upserts one override. SUPER_ADMIN, PLATFORM_SRE. */
  @Put('feature-flags/:key/overrides/:scope/:ref')
  @HttpCode(200)
  async setFlagOverride(
    @Headers() h: Record<string, unknown>,
    @Param('key') key: string,
    @Param('scope') scope: string,
    @Param('ref') ref: string,
    @Body() body: unknown,
    @Req() req: FastifyRequest,
  ) {
    const op = await this.operator(h, ['SUPER_ADMIN', 'PLATFORM_SRE']);
    const b = parse(flagBody, body);
    return flagDto(
      await this.d.flagAdmin.setOverride({
        key,
        scope,
        ref,
        value: b.value,
        operatorId: op.id,
        correlationId: this.d.newCorrelationId(),
        sourceIp: req.ip,
      }),
    );
  }

  @Get('audit/events')
  async audit(
    @Headers() h: Record<string, unknown>,
    @Query() q: Record<string, string | undefined>,
  ) {
    await this.operator(h, ['SUPER_ADMIN', 'PLATFORM_READONLY']);
    return this.d.queries.listPlatformAudit({
      ...(q['tenantId'] ? { tenantId: q['tenantId'] } : {}),
      ...(q['action'] ? { action: q['action'] } : {}),
      ...(q['from'] ? { from: date(q['from'])! } : {}),
      ...(q['to'] ? { to: date(q['to'])! } : {}),
      ...(q['cursor'] ? { cursor: q['cursor'] } : {}),
      ...(num(q['limit']) === undefined ? {} : { limit: num(q['limit'])! }),
    });
  }
}

interface TenantResponse {
  readonly tenant: unknown;
}
