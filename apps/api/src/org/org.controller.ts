// Org API: API-020/021 legal entities, 022/023/024/025 units, 026/027 locations, 028 cost centres (R0 LLD §7.1).
// Permission gating is `@RequirePermission` + `OrgNestGuard`. Routes that address one row use `resource: 'ANY'`
// and re-check the permission against the target row's scope attributes here (`require`); list and tree routes
// need the permission at TENANT scope (guard default). Body/field validation, effective dating, audit and
// events are the `OrgFacade`'s. Idempotency-Key (IK rows) belongs to the shared idempotency interceptor.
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
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import { RequirePermission, type ScopeAttributes } from '@ems/authz';
import { ProblemError, type TenantContext } from '@ems/kernel';
import {
  ORG_PERMISSIONS as P,
  type CostCentreCreate,
  type CostCentrePatch,
  type LegalEntityCreate,
  type LegalEntityPatch,
  type LocationCreate,
  type LocationPatch,
  type OrgUnitCreate,
  type OrgUnitMove,
  type OrgUnitPatch,
  type UnitKind,
} from '@ems/org';

import { requireIfMatch, setEtag } from '../http/concurrency/etag.js';
import { ORG_DEPS, type OrgApiDeps } from './org-deps.js';
import { limitOf, objectBody, oneOf, validationFailed } from './org-http.js';

@Injectable()
export class OrgNestGuard implements CanActivate {
  constructor(@Inject(ORG_DEPS) private readonly d: OrgApiDeps) {}
  canActivate(context: ExecutionContext): Promise<boolean> | boolean {
    return this.d.guard.canActivate(context);
  }
}

const UNIT_KINDS = ['DEPARTMENT', 'TEAM'] as const satisfies readonly UnitKind[];
const ENTITY_STATUSES = ['ACTIVE', 'CLOSED'] as const;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

type Q = Record<string, string | undefined>;
const page = (q: Q) => {
  const limit = limitOf(q['limit']);
  return {
    ...(q['cursor'] ? { cursor: q['cursor'] } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
};
const isoOrUndefined = (name: string, v: string | undefined): string | undefined => {
  if (v === undefined || v === '') return undefined;
  if (!ISO_DATE.test(v)) throw validationFailed(name, `${name} must be YYYY-MM-DD`);
  return v;
};

@Controller('api/v1/org')
@UseGuards(OrgNestGuard)
export class OrgController {
  constructor(@Inject(ORG_DEPS) private readonly d: OrgApiDeps) {}

  private ctx(req: unknown): TenantContext {
    const ctx = this.d.principal.contextOf(req);
    if (!ctx) throw new ProblemError('AUTH_TOKEN_MISSING');
    return ctx;
  }

  /** Fail closed: the permission must be held in a scope that contains the target. */
  private async require(
    ctx: TenantContext,
    permission: string,
    scopeAttributes: ScopeAttributes,
  ): Promise<void> {
    const decision = await this.d.authz.check(ctx, permission, { scopeAttributes });
    if (!decision.allowed) throw new ProblemError('AUTHZ_FORBIDDEN');
  }

  private async classA(ctx: TenantContext, legalEntityId: string): Promise<boolean> {
    return (
      await this.d.authz.check(ctx, 'data.class_a.read', { scopeAttributes: { legalEntityId } })
    ).allowed;
  }

  // ---- legal entities (API-020, API-021) ------------------------------------------------------

  @Get('legal-entities')
  @RequirePermission(P.entityRead)
  async listEntities(@Req() req: unknown, @Query() q: Q) {
    const status = oneOf('status', q['status'], ENTITY_STATUSES);
    return this.d.org.listLegalEntities(this.ctx(req), {
      ...(q['code'] ? { code: q['code'] } : {}),
      ...(status ? { status } : {}),
      ...page(q),
    });
  }

  @Post('legal-entities')
  @HttpCode(201)
  @RequirePermission(P.entityWrite)
  async createEntity(
    @Req() req: unknown,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const dto = await this.d.org.createLegalEntity(
      this.ctx(req),
      objectBody(body) as unknown as LegalEntityCreate,
    );
    setEtag(reply, dto.version);
    return dto;
  }

  @Get('legal-entities/:id')
  @RequirePermission(P.entityRead, { resource: 'ANY' })
  async getEntity(
    @Req() req: unknown,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    await this.require(ctx, P.entityRead, { legalEntityId: id });
    const dto = await this.d.org.getLegalEntity(ctx, id);
    setEtag(reply, dto.version);
    return dto;
  }

  @Patch('legal-entities/:id')
  @RequirePermission(P.entityWrite, { resource: 'ANY' })
  async patchEntity(
    @Req() req: unknown,
    @Param('id') id: string,
    @Headers() h: Record<string, unknown>,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const expected = requireIfMatch(h)[0]!;
    await this.require(ctx, P.entityWrite, { legalEntityId: id });
    const dto = await this.d.org.updateLegalEntity(
      ctx,
      id,
      objectBody(body) as LegalEntityPatch,
      expected,
    );
    setEtag(reply, dto.version);
    return dto;
  }

  // ---- org units (API-022 .. API-025) ---------------------------------------------------------

  @Get('units')
  @RequirePermission(P.unitRead)
  async listUnits(@Req() req: unknown, @Query() q: Q) {
    const kind = oneOf('kind', q['kind'], UNIT_KINDS);
    const asOf = isoOrUndefined('asOf', q['asOf']);
    return this.d.org.listUnits(this.ctx(req), {
      ...(kind ? { kind } : {}),
      ...(q['legalEntityId'] ? { legalEntityId: q['legalEntityId'] } : {}),
      ...(asOf ? { asOf } : {}),
      ...page(q),
    });
  }

  @Post('units')
  @HttpCode(201)
  @RequirePermission(P.unitWrite, { resource: 'ANY' })
  async createUnit(
    @Req() req: unknown,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const input = objectBody(body) as unknown as OrgUnitCreate;
    const parentId = typeof input.parentId === 'string' ? input.parentId : undefined;
    const legalEntityId = typeof input.legalEntityId === 'string' ? input.legalEntityId : undefined;
    // Scope: the new unit sits under its parent (so parent-unit scopes cover it) within its legal entity.
    await this.require(ctx, P.unitWrite, {
      ...(legalEntityId ? { legalEntityId } : {}),
      ...(parentId ? { orgUnitIds: await this.d.org.unitAncestors(ctx, parentId) } : {}),
    });
    const dto = await this.d.org.createUnit(ctx, input);
    setEtag(reply, dto.version);
    return dto;
  }

  // Declared before `units/:id` so the literal segment is never read as an id.
  @Get('units/tree')
  @RequirePermission(P.unitRead)
  async tree(@Req() req: unknown, @Query() q: Q) {
    const asOf = isoOrUndefined('asOf', q['asOf']);
    let depth: number | undefined;
    if (q['depth'] !== undefined) {
      depth = Number(q['depth']);
      if (!Number.isInteger(depth) || depth < 1 || depth > 10)
        throw validationFailed('depth', 'depth must be an integer between 1 and 10');
    }
    return this.d.org.unitTree(this.ctx(req), {
      ...(asOf ? { asOf } : {}),
      ...(q['rootId'] ? { rootId: q['rootId'] } : {}),
      ...(depth !== undefined ? { depth } : {}),
    });
  }

  @Get('units/:id')
  @RequirePermission(P.unitRead, { resource: 'ANY' })
  async getUnit(
    @Req() req: unknown,
    @Param('id') id: string,
    @Query() q: Q,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const asOf = isoOrUndefined('asOf', q['asOf']);
    const dto = await this.d.org.getUnit(ctx, id, asOf);
    await this.require(ctx, P.unitRead, {
      legalEntityId: dto.legalEntityId,
      orgUnitIds: await this.d.org.unitAncestors(ctx, id, asOf),
    });
    setEtag(reply, dto.version);
    return dto;
  }

  @Patch('units/:id')
  @RequirePermission(P.unitWrite, { resource: 'ANY' })
  async patchUnit(
    @Req() req: unknown,
    @Param('id') id: string,
    @Headers() h: Record<string, unknown>,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const expected = requireIfMatch(h)[0]!;
    const current = await this.d.org.getUnit(ctx, id);
    await this.require(ctx, P.unitWrite, {
      legalEntityId: current.legalEntityId,
      orgUnitIds: await this.d.org.unitAncestors(ctx, id),
    });
    const dto = await this.d.org.updateUnit(ctx, id, objectBody(body) as OrgUnitPatch, expected);
    setEtag(reply, dto.version);
    return dto;
  }

  // API-024: write permission on the source unit and on the target parent.
  @Post('units/:id/moves')
  @HttpCode(200)
  @RequirePermission(P.unitWrite, { resource: 'ANY' })
  async moveUnit(
    @Req() req: unknown,
    @Param('id') id: string,
    @Headers() h: Record<string, unknown>,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const expected = requireIfMatch(h)[0]!;
    const input = objectBody(body) as unknown as OrgUnitMove;
    const current = await this.d.org.getUnit(ctx, id);
    await this.require(ctx, P.unitWrite, {
      legalEntityId: current.legalEntityId,
      orgUnitIds: await this.d.org.unitAncestors(ctx, id),
    });
    if (typeof input.newParentId !== 'string')
      throw validationFailed('newParentId', 'newParentId is required');
    await this.require(ctx, P.unitWrite, {
      legalEntityId: current.legalEntityId,
      orgUnitIds: await this.d.org.unitAncestors(ctx, input.newParentId),
    });
    const dto = await this.d.org.moveUnit(ctx, id, input, expected);
    setEtag(reply, dto.version);
    return dto;
  }

  // ---- locations (API-026, API-027) -----------------------------------------------------------

  @Get('locations')
  @RequirePermission(P.locationRead)
  async listLocations(@Req() req: unknown, @Query() q: Q) {
    const ctx = this.ctx(req);
    // The list spans legal entities, so the address is shown only to tenant-wide Class A holders.
    const includeClassA = (
      await this.d.authz.check(ctx, 'data.class_a.read', { scopeAttributes: {} })
    ).allowed;
    return this.d.org.listLocations(
      ctx,
      { ...(q['legalEntityId'] ? { legalEntityId: q['legalEntityId'] } : {}), ...page(q) },
      { includeClassA },
    );
  }

  @Post('locations')
  @HttpCode(201)
  @RequirePermission(P.locationWrite, { resource: 'ANY' })
  async createLocation(
    @Req() req: unknown,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const input = objectBody(body) as unknown as LocationCreate;
    const legalEntityId = typeof input.legalEntityId === 'string' ? input.legalEntityId : undefined;
    await this.require(ctx, P.locationWrite, legalEntityId ? { legalEntityId } : {});
    const dto = await this.d.org.createLocation(ctx, input, {
      includeClassA: legalEntityId ? await this.classA(ctx, legalEntityId) : false,
    });
    setEtag(reply, dto.version);
    return dto;
  }

  @Get('locations/:id')
  @RequirePermission(P.locationRead, { resource: 'ANY' })
  async getLocation(
    @Req() req: unknown,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const masked = await this.d.org.getLocation(ctx, id);
    const attrs = { legalEntityId: masked.legalEntityId, locationId: id };
    await this.require(ctx, P.locationRead, attrs);
    const dto = (await this.classA(ctx, masked.legalEntityId))
      ? await this.d.org.getLocation(ctx, id, { includeClassA: true })
      : masked;
    setEtag(reply, dto.version);
    return dto;
  }

  @Patch('locations/:id')
  @RequirePermission(P.locationWrite, { resource: 'ANY' })
  async patchLocation(
    @Req() req: unknown,
    @Param('id') id: string,
    @Headers() h: Record<string, unknown>,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const expected = requireIfMatch(h)[0]!;
    const current = await this.d.org.getLocation(ctx, id);
    await this.require(ctx, P.locationWrite, {
      legalEntityId: current.legalEntityId,
      locationId: id,
    });
    const dto = await this.d.org.updateLocation(
      ctx,
      id,
      objectBody(body) as LocationPatch,
      expected,
      { includeClassA: await this.classA(ctx, current.legalEntityId) },
    );
    setEtag(reply, dto.version);
    return dto;
  }

  // ---- cost centres (API-028) -----------------------------------------------------------------

  @Get('cost-centres')
  @RequirePermission(P.costCentreRead)
  async listCostCentres(@Req() req: unknown, @Query() q: Q) {
    return this.d.org.listCostCentres(this.ctx(req), {
      ...(q['legalEntityId'] ? { legalEntityId: q['legalEntityId'] } : {}),
      ...page(q),
    });
  }

  @Post('cost-centres')
  @HttpCode(201)
  @RequirePermission(P.costCentreWrite, { resource: 'ANY' })
  async createCostCentre(
    @Req() req: unknown,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const input = objectBody(body) as unknown as CostCentreCreate;
    await this.require(
      ctx,
      P.costCentreWrite,
      typeof input.legalEntityId === 'string' ? { legalEntityId: input.legalEntityId } : {},
    );
    const dto = await this.d.org.createCostCentre(ctx, input);
    setEtag(reply, dto.version);
    return dto;
  }

  @Get('cost-centres/:id')
  @RequirePermission(P.costCentreRead, { resource: 'ANY' })
  async getCostCentre(
    @Req() req: unknown,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const dto = await this.d.org.getCostCentre(ctx, id);
    await this.require(ctx, P.costCentreRead, {
      legalEntityId: dto.legalEntityId,
      costCentreId: id,
    });
    setEtag(reply, dto.version);
    return dto;
  }

  @Patch('cost-centres/:id')
  @RequirePermission(P.costCentreWrite, { resource: 'ANY' })
  async patchCostCentre(
    @Req() req: unknown,
    @Param('id') id: string,
    @Headers() h: Record<string, unknown>,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = this.ctx(req);
    const expected = requireIfMatch(h)[0]!;
    const current = await this.d.org.getCostCentre(ctx, id);
    await this.require(ctx, P.costCentreWrite, {
      legalEntityId: current.legalEntityId,
      costCentreId: id,
    });
    const dto = await this.d.org.updateCostCentre(
      ctx,
      id,
      objectBody(body) as CostCentrePatch,
      expected,
    );
    setEtag(reply, dto.version);
    return dto;
  }
}
