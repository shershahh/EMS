// API-005 GET /users, API-006 POST /users/invitations, API-007 GET /users/{id}, API-008 PATCH /users/{id},
// API-012 POST|DELETE /identity/scim-tokens[/{id}], API-013 PUT /identity/sso (R0 LLD §7.1).
// Pipeline per route: JWT verify + ACTIVE account (resolvePrincipal) → tenant guard → authorization → service.
// The idempotency interceptor (`IK`, §8.3) wraps the write routes in the tenant pipeline (P8/P10), not here.
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { ProblemError } from '@ems/kernel';
import { UserAdminService, bearerToken, type RequestPrincipal } from '@ems/identity';

import { parseIfMatch, requireIfMatch, setEtag } from '../http/concurrency/etag.js';
import { IDENTITY_DEPS } from './auth.controller.js';
import type { IdentityApiDeps } from './identity-deps.js';
import { requestMeta } from './http-helpers.js';

@Controller('api/v1')
export class UsersController {
  constructor(@Inject(IDENTITY_DEPS) private readonly d: IdentityApiDeps) {}

  private async principal(h: Record<string, unknown>, kind: 'R' | 'W'): Promise<RequestPrincipal> {
    const p = await this.d.sessions.resolvePrincipal(
      bearerToken(h['authorization']),
      this.d.newCorrelationId(),
    );
    await this.d.guard(p, kind);
    return p;
  }

  /** Unmasked e-mail needs `data.class_a.read`; the read is then audited as a sensitive read (§13.4). */
  private async auditUnmasked(
    p: RequestPrincipal,
    resourceId: string,
    req: FastifyRequest,
  ): Promise<void> {
    const m = requestMeta(req);
    await this.d.audit.recordSensitiveRead(p.ctx, {
      action: 'identity.user.read',
      resourceType: 'user_account',
      resourceId,
      sourceChannel: m.sourceChannel,
      ...(m.clientIp === undefined ? {} : { clientIp: m.clientIp }),
      fieldsRead: ['email'],
    });
  }

  @Get('users')
  async list(
    @Headers() h: Record<string, unknown>,
    @Query() q: Record<string, string | undefined>,
    @Req() req: FastifyRequest,
  ) {
    const p = await this.principal(h, 'R');
    await this.d.authorize(p, 'identity.user.read');
    const unmasked = await this.d.canReadClassA(p);
    const limit = q['limit'] === undefined ? undefined : Number(q['limit']);
    if (limit !== undefined && !Number.isInteger(limit))
      throw new ProblemError('VALIDATION_FAILED', {
        errors: [{ path: 'limit', code: 'invalid', message: 'limit must be an integer' }],
      });
    const page = await this.d.users.list(
      p.ctx,
      { status: q['status'], cursor: q['cursor'], limit },
      unmasked,
    );
    if (page.unmaskedCount > 0) await this.auditUnmasked(p, 'list', req);
    return { items: page.items, nextCursor: page.nextCursor };
  }

  @Post('users/invitations')
  @HttpCode(201)
  async invite(
    @Headers() h: Record<string, unknown>,
    @Body() body: Record<string, unknown> | undefined,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const p = await this.principal(h, 'W');
    await this.d.authorize(p, 'identity.user.invite');
    const dto = await this.d.users.invite(
      p.ctx,
      {
        email: body?.['email'],
        displayName: body?.['displayName'],
        locale: body?.['locale'],
        roleAssignments: body?.['roleAssignments'],
      },
      requestMeta(req),
    );
    setEtag(reply, dto.version);
    void reply.header('location', `/api/v1/users/${dto.id}`);
    return dto;
  }

  @Get('users/:id')
  async get(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const p = await this.principal(h, 'R');
    await this.d.authorize(p, 'identity.user.read');
    const unmasked = await this.d.canReadClassA(p);
    const dto = await this.d.users.get(p.ctx, id, unmasked);
    if (unmasked) await this.auditUnmasked(p, dto.id, req);
    setEtag(reply, dto.version);
    return dto;
  }

  @Patch('users/:id')
  async patch(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Body() body: Record<string, unknown> | undefined,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const p = await this.principal(h, 'W');
    const patch = body ?? {};
    await this.d.authorize(p, 'identity.user.manage', {
      stepUp: UserAdminService.patchRequiresStepUp(patch),
    });
    const dto = await this.d.users.patch(p.ctx, id, patch, requireIfMatch(h), requestMeta(req));
    setEtag(reply, dto.version);
    return dto;
  }

  // ------------------------------------------------------------------------------------------ API-012

  @Post('identity/scim-tokens')
  @HttpCode(201)
  async issueScimToken(
    @Headers() h: Record<string, unknown>,
    @Body() body: Record<string, unknown> | undefined,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const p = await this.principal(h, 'W');
    await this.d.authorize(p, 'identity.scim.manage', { stepUp: true });
    void reply.header('cache-control', 'no-store');
    return this.d.scimTokens.issue(
      p.ctx,
      { name: body?.['name'], expiresAt: body?.['expiresAt'] },
      requestMeta(req),
    );
  }

  @Delete('identity/scim-tokens/:id')
  @HttpCode(204)
  async revokeScimToken(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Req() req: FastifyRequest,
  ): Promise<void> {
    const p = await this.principal(h, 'W');
    await this.d.authorize(p, 'identity.scim.manage', { stepUp: true });
    await this.d.scimTokens.revoke(p.ctx, id, requestMeta(req));
  }

  // ------------------------------------------------------------------------------------------ API-013

  @Put('identity/sso')
  async putSso(
    @Headers() h: Record<string, unknown>,
    @Body() body: Record<string, unknown> | undefined,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const p = await this.principal(h, 'W');
    await this.d.authorize(p, 'identity.sso.manage', { stepUp: true });
    const dto = await this.d.sso.configure(
      p.ctx,
      {
        samlMetadataUrl: body?.['samlMetadataUrl'],
        samlMetadataXml: body?.['samlMetadataXml'],
        enforceSso: body?.['enforceSso'],
        mfaRequired: body?.['mfaRequired'],
      },
      requestMeta(req),
      // First write has no ETag to send; once a row exists the service demands it (428/412).
      parseIfMatch(h['if-match'] as string | string[] | undefined),
    );
    if (dto.version !== undefined) setEtag(reply, dto.version);
    return dto;
  }
}
