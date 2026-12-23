// Cost centres — API-028, EVT-012 (R0 LLD §5.4.4, DB-035).
import { ProblemError, type TenantContext } from '@ems/kernel';

import type {
  CostCentreCreate,
  CostCentreDto,
  CostCentrePatch,
  Page,
  PageRequest,
} from '../domain/model.js';
import { Violations, assertKnownKeys, assertUuid, notFound } from '../domain/validation.js';
import type { OrgTx } from '../ports/index.js';
import { auditStateOf, type OrgRuntime } from './runtime.js';

interface Row {
  id: string;
  legal_entity_id: string;
  code: string;
  name: string;
  effective_from: string;
  effective_to: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

function toDto(r: Row): CostCentreDto {
  return {
    id: r.id,
    legalEntityId: r.legal_entity_id,
    code: r.code,
    name: r.name,
    effectiveFrom: r.effective_from,
    effectiveTo: r.effective_to,
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const auditState = auditStateOf;

export class CostCentreService {
  constructor(private readonly rt: OrgRuntime) {}

  async create(ctx: TenantContext, input: CostCentreCreate): Promise<CostCentreDto> {
    const v = new Violations();
    v.uuid('legalEntityId', input.legalEntityId);
    v.code('code', input.code);
    v.text('name', input.name);
    v.date('effectiveFrom', input.effectiveFrom);
    v.throwIfAny();
    const id = this.rt.newId();
    return this.rt.write(ctx, async (tx) => {
      await tx.$executeRaw`
        INSERT INTO app.cost_centres (tenant_id, id, legal_entity_id, code, name, effective_from)
        VALUES (${ctx.tenantId}::uuid, ${id}::uuid, ${input.legalEntityId}::uuid, ${input.code}, ${input.name},
                ${input.effectiveFrom}::date)`;
      const dto = await this.load(tx, ctx, id, false);
      await this.rt.audit(
        tx,
        ctx,
        'org.cost_centre.create',
        'cost_centre',
        id,
        undefined,
        auditState(dto),
      );
      await this.rt.emit(tx, ctx, 'cost_centre', id, 'org.cost_centre.changed', {
        costCentreId: id,
        change: 'CREATED',
      });
      return dto;
    });
  }

  async update(
    ctx: TenantContext,
    id: string,
    patch: CostCentrePatch,
    expectedVersion: number,
  ): Promise<CostCentreDto> {
    const v = new Violations();
    v.uuid('id', id);
    assertKnownKeys(patch, ['name', 'effectiveTo'], v);
    if (patch.name !== undefined) v.text('name', patch.name);
    if (patch.effectiveTo != null) v.date('effectiveTo', patch.effectiveTo);
    if (!Number.isInteger(expectedVersion))
      v.add('version', 'invalid', 'expected version required');
    v.throwIfAny();
    return this.rt.write(ctx, async (tx) => {
      const before = await this.load(tx, ctx, id, true);
      if (before.version !== expectedVersion) throw new ProblemError('CONFLICT_VERSION_MISMATCH');
      const name = patch.name ?? before.name;
      const effectiveTo = patch.effectiveTo === undefined ? before.effectiveTo : patch.effectiveTo;
      if (effectiveTo !== null && effectiveTo <= before.effectiveFrom)
        throw new ProblemError('VALIDATION_FAILED', {
          errors: [
            { path: 'effectiveTo', code: 'invalid', message: 'must be after effectiveFrom' },
          ],
        });
      await tx.$executeRaw`
        UPDATE app.cost_centres SET name = ${name}, effective_to = ${effectiveTo}::date,
               updated_at = now(), version = version + 1
         WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid`;
      const after = await this.load(tx, ctx, id, false);
      await this.rt.audit(
        tx,
        ctx,
        'org.cost_centre.update',
        'cost_centre',
        id,
        auditState(before),
        auditState(after),
      );
      await this.rt.emit(tx, ctx, 'cost_centre', id, 'org.cost_centre.changed', {
        costCentreId: id,
        change: before.effectiveTo === null && after.effectiveTo !== null ? 'CLOSED' : 'UPDATED',
      });
      return after;
    });
  }

  async get(ctx: TenantContext, id: string): Promise<CostCentreDto> {
    assertUuid('id', id);
    return this.rt.read(ctx, (tx) => this.load(tx, ctx, id, false));
  }

  async list(
    ctx: TenantContext,
    filter: { legalEntityId?: string } & PageRequest = {},
  ): Promise<Page<CostCentreDto>> {
    const { limit, cursor } = this.rt.page(filter);
    if (filter.legalEntityId !== undefined) assertUuid('legalEntityId', filter.legalEntityId);
    return this.rt.read(ctx, async (tx) => {
      const rows = await tx.$queryRaw<Row[]>`
        SELECT id::text, legal_entity_id::text, code, name, effective_from::text, effective_to::text,
               version::int AS version,
               to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
               to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
          FROM app.cost_centres
         WHERE tenant_id = ${ctx.tenantId}::uuid
           AND (${cursor}::uuid IS NULL OR id > ${cursor}::uuid)
           AND (${filter.legalEntityId ?? null}::uuid IS NULL OR legal_entity_id = ${filter.legalEntityId ?? null}::uuid)
         ORDER BY id LIMIT ${limit + 1}`;
      return this.rt.toPage(rows.map(toDto), limit);
    });
  }

  private async load(
    tx: OrgTx,
    ctx: TenantContext,
    id: string,
    lock: boolean,
  ): Promise<CostCentreDto> {
    if (lock)
      await tx.$queryRaw`
        SELECT 1 FROM app.cost_centres
         WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const found = await tx.$queryRaw<Row[]>`
      SELECT id::text, legal_entity_id::text, code, name, effective_from::text, effective_to::text,
             version::int AS version,
             to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
             to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
        FROM app.cost_centres
       WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid`;
    const row = found[0];
    if (!row) throw notFound('Cost centre');
    return toDto(row);
  }
}
