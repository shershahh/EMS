// Tenant authorization API: API-014 GET /authz/permissions, 015 GET|POST /authz/roles, 016 GET|PATCH|DELETE
// /authz/roles/{id}, 017 GET|018 POST /authz/role-assignments, 019 POST /authz/role-assignments/{id}/end
// (R0 LLD §7.1). Permission gating is `@RequirePermission` + `AuthzNestGuard` (the module's
// `AuthorizationGuard`); services re-check the target scope where the route only proves "held somewhere".
// Idempotency-Key handling (IK rows) belongs to the shared idempotency interceptor (P8/P10), not here.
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
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';

import { RequirePermission, type AuthzModule, type RequestPrincipalAccessor } from '@ems/authz';
import { ProblemError, type TenantContext } from '@ems/kernel';

import { requireIfMatch, setEtag } from '../http/concurrency/etag.js';

export interface AuthzApiDeps {
  readonly module: AuthzModule;
  readonly principal: RequestPrincipalAccessor;
}
export const AUTHZ_DEPS = Symbol('AUTHZ_DEPS');

@Injectable()
export class AuthzNestGuard implements CanActivate {
  constructor(@Inject(AUTHZ_DEPS) private readonly d: AuthzApiDeps) {}
  canActivate(context: ExecutionContext): Promise<boolean> {
    return this.d.module.guard.canActivate(context);
  }
}

const date = z.string();
const createRoleBody = z.strictObject({
  code: z.string(),
  name: z.string(),
  permissions: z.array(z.string()).max(500),
});
const patchRoleBody = z.strictObject({
  name: z.string().optional(),
  permissions: z.array(z.string()).max(500).optional(),
});
const grantBody = z.strictObject({
  userId: z.string(),
  roleId: z.string(),
  scopeType: z.enum([
    'TENANT',
    'LEGAL_ENTITY',
    'ORG_UNIT',
    'LOCATION',
    'COST_CENTRE',
    'SELF',
    'REPORTS',
  ]),
  scopeId: z.string().optional(),
  effectiveFrom: date,
  effectiveTo: date.optional(),
});
const endBody = z.strictObject({ effectiveTo: date });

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

const limitOf = (v: string | undefined): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1)
    throw new ProblemError('VALIDATION_FAILED', {
      errors: [{ path: 'limit', code: 'invalid', message: 'limit must be a positive integer' }],
    });
  return n;
};

@Controller('api/v1/authz')
@UseGuards(AuthzNestGuard)
export class AuthzController {
  constructor(@Inject(AUTHZ_DEPS) private readonly d: AuthzApiDeps) {}

  private ctx(req: unknown): TenantContext {
    const ctx = this.d.principal.contextOf(req);
    if (!ctx) throw new ProblemError('AUTH_TOKEN_MISSING');
    return ctx;
  }

  @Get('permissions')
  @RequirePermission('authz.role.read')
  async permissions(@Req() req: unknown, @Query('module') module?: string) {
    return this.d.module.roles.listPermissions(this.ctx(req), module);
  }

  @Get('roles')
  @RequirePermission('authz.role.read')
  async listRoles(@Req() req: unknown, @Query() q: Record<string, string | undefined>) {
    const status = q['status'];
    if (status !== undefined && status !== 'ACTIVE' && status !== 'ARCHIVED')
      throw new ProblemError('VALIDATION_FAILED', {
        errors: [{ path: 'status', code: 'invalid', message: 'status must be ACTIVE or ARCHIVED' }],
      });
    const limit = limitOf(q['limit']);
    return this.d.module.roles.listRoles(this.ctx(req), {
      ...(status ? { status } : {}),
      ...(q['cursor'] ? { cursor: q['cursor'] } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
  }

  @Post('roles')
  @HttpCode(201)
  @RequirePermission('authz.role.write')
  async createRole(
    @Req() req: unknown,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const role = await this.d.module.roles.createRole(this.ctx(req), parse(createRoleBody, body));
    setEtag(reply, role.version);
    return role;
  }

  @Get('roles/:id')
  @RequirePermission('authz.role.read')
  async getRole(
    @Req() req: unknown,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const role = await this.d.module.roles.getRole(this.ctx(req), id);
    setEtag(reply, role.version);
    return role;
  }

  @Patch('roles/:id')
  @RequirePermission('authz.role.write')
  async patchRole(
    @Req() req: unknown,
    @Param('id') id: string,
    @Headers() h: Record<string, unknown>,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const expected = requireIfMatch(h)[0]!;
    const role = await this.d.module.roles.updateRole(
      this.ctx(req),
      id,
      expected,
      parse(patchRoleBody, body),
    );
    setEtag(reply, role.version);
    return role;
  }

  @Delete('roles/:id')
  @HttpCode(204)
  @RequirePermission('authz.role.write')
  async archiveRole(
    @Req() req: unknown,
    @Param('id') id: string,
    @Headers() h: Record<string, unknown>,
  ): Promise<void> {
    await this.d.module.roles.archiveRole(this.ctx(req), id, requireIfMatch(h)[0]!);
  }

  @Get('role-assignments')
  @RequirePermission('authz.assignment.read')
  async listAssignments(@Req() req: unknown, @Query() q: Record<string, string | undefined>) {
    const limit = limitOf(q['limit']);
    return this.d.module.assignments.list(this.ctx(req), {
      ...(q['userId'] ? { userId: q['userId'] } : {}),
      ...(q['roleId'] ? { roleId: q['roleId'] } : {}),
      ...(q['activeOn'] ? { activeOn: q['activeOn'] } : {}),
      ...(q['cursor'] ? { cursor: q['cursor'] } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
  }

  // Held in any scope here; AssignmentAdminService verifies `authz.assignment.write` covers the target scope.
  @Post('role-assignments')
  @HttpCode(201)
  @RequirePermission('authz.assignment.write', { resource: 'ANY' })
  async grant(
    @Req() req: unknown,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const a = await this.d.module.assignments.grant(this.ctx(req), parse(grantBody, body));
    setEtag(reply, a.version);
    return a;
  }

  @Post('role-assignments/:id/end')
  @HttpCode(200)
  @RequirePermission('authz.assignment.write', { resource: 'ANY' })
  async end(
    @Req() req: unknown,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const a = await this.d.module.assignments.end(
      this.ctx(req),
      id,
      parse(endBody, body).effectiveTo,
    );
    setEtag(reply, a.version);
    return a;
  }
}
