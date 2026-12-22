// Audit API: API-045 GET /api/v1/audit/events (R0 LLD §7.1, §5.4.5). `audit.event.read` is a step-up
// permission (the guard answers 401 AUTH_STEP_UP_REQUIRED without a fresh MFA). Unmasked IPs additionally need
// `audit.event.read_ip`. Search, range cap, cursor and the sensitive-read audit row are `AuditQueryService`'s.
// API-046 (POST/GET /verifications) is served here too; the verification runs in the worker.
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import { RequirePermission } from '@ems/authz';
import { ProblemError, type TenantContext } from '@ems/kernel';

import { AUDIT_DEPS, type AuditApiDeps } from './audit-deps.js';

export const AUDIT_READ_PERMISSION = 'audit.event.read';
export const AUDIT_READ_IP_PERMISSION = 'audit.event.read_ip';
export const AUDIT_VERIFY_PERMISSION = 'audit.event.verify';

@Injectable()
export class AuditNestGuard implements CanActivate {
  constructor(@Inject(AUDIT_DEPS) private readonly d: AuditApiDeps) {}
  canActivate(context: ExecutionContext): Promise<boolean> | boolean {
    return this.d.guard.canActivate(context);
  }
}

type Q = Record<string, string | undefined>;

function limitOf(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1)
    throw new ProblemError('VALIDATION_FAILED', {
      errors: [{ path: 'limit', code: 'invalid', message: 'limit must be a positive integer' }],
    });
  return n;
}

@Controller('api/v1/audit')
@UseGuards(AuditNestGuard)
export class AuditController {
  constructor(@Inject(AUDIT_DEPS) private readonly d: AuditApiDeps) {}

  private ctx(req: unknown): TenantContext {
    const ctx = this.d.principal.contextOf(req);
    if (!ctx) throw new ProblemError('AUTH_TOKEN_MISSING');
    return ctx;
  }

  /** API-045. */
  @Get('events')
  @RequirePermission(AUDIT_READ_PERMISSION)
  async search(@Req() req: FastifyRequest, @Query() q: Q) {
    const ctx = this.ctx(req);
    // Tenant-wide (empty scope attributes), as the guard does by default.
    const includeIp = (
      await this.d.authz.check(ctx, AUDIT_READ_IP_PERMISSION, { scopeAttributes: {} })
    ).allowed;
    const limit = limitOf(q['limit']);
    const ua = req.headers['user-agent'];
    return this.d.query.search(
      ctx,
      {
        ...(q['resourceType'] ? { resourceType: q['resourceType'] } : {}),
        ...(q['resourceId'] ? { resourceId: q['resourceId'] } : {}),
        ...(q['actorId'] ? { actorId: q['actorId'] } : {}),
        ...(q['from'] ? { from: q['from'] } : {}),
        ...(q['to'] ? { to: q['to'] } : {}),
        ...(q['cursor'] ? { cursor: q['cursor'] } : {}),
        ...(limit !== undefined ? { limit } : {}),
      },
      {
        includeIp,
        clientIp: req.ip,
        ...(typeof ua === 'string' && ua !== '' ? { userAgent: ua.slice(0, 512) } : {}),
      },
    );
  }

  /** API-046: schedules the verification (worker); the Idempotency-Key interceptor is global for POST. */
  @Post('verifications')
  @HttpCode(202)
  @RequirePermission(AUDIT_VERIFY_PERMISSION)
  async verify(@Req() req: FastifyRequest, @Body() body: unknown) {
    const ctx = this.ctx(req);
    const b = (typeof body === 'object' && body !== null ? body : {}) as {
      fromSeq?: unknown;
      toSeq?: unknown;
    };
    const ua = req.headers['user-agent'];
    return this.d.verification.request(ctx, b, {
      clientIp: req.ip,
      ...(typeof ua === 'string' && ua !== '' ? { userAgent: ua.slice(0, 512) } : {}),
    });
  }

  /** API-046 result (404 for an unknown id or another tenant's id: the store is tenant-keyed). */
  @Get('verifications/:id')
  @RequirePermission(AUDIT_VERIFY_PERMISSION)
  result(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.d.verification.get(this.ctx(req), id);
  }
}
