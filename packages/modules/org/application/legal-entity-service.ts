// Legal entities — API-020/021, EVT-009 (R0 LLD §5.4.4, DB-031).
import { ProblemError, type TenantContext } from '@ems/kernel';

import type {
  CustomFields,
  LegalEntityCreate,
  LegalEntityDto,
  LegalEntityPatch,
  Page,
  PageRequest,
} from '../domain/model.js';
import { Violations, assertKnownKeys, assertUuid, notFound } from '../domain/validation.js';
import type { OrgTx } from '../ports/index.js';
import { auditStateOf, changedKeys, type OrgRuntime } from './runtime.js';

interface Row {
  id: string;
  code: string;
  legal_name: string;
  pan: string | null;
  gstin: string | null;
  fiscal_year_start_month: number;
  registered_state_code: string | null;
  effective_from: string;
  effective_to: string | null;
  custom_fields: CustomFields;
  version: number;
  created_at: string;
  updated_at: string;
}

const PATCH_KEYS = [
  'legalName',
  'pan',
  'gstin',
  'fiscalYearStartMonth',
  'registeredStateCode',
  'effectiveTo',
  'customFields',
] as const;

function toDto(r: Row): LegalEntityDto {
  return {
    id: r.id,
    code: r.code,
    legalName: r.legal_name,
    pan: r.pan,
    gstin: r.gstin,
    fiscalYearStartMonth: r.fiscal_year_start_month,
    registeredStateCode: r.registered_state_code,
    effectiveFrom: r.effective_from,
    effectiveTo: r.effective_to,
    customFields: r.custom_fields,
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Audit state: Class C business identifiers only, no secrets (CONF-R0-12). */
const auditState = auditStateOf;

export class LegalEntityService {
  constructor(private readonly rt: OrgRuntime) {}

  async create(ctx: TenantContext, input: LegalEntityCreate): Promise<LegalEntityDto> {
    const v = new Violations();
    v.code('code', input.code);
    v.text('legalName', input.legalName);
    if (input.pan != null) v.pan('pan', input.pan);
    if (input.gstin != null) v.gstin('gstin', input.gstin);
    if (input.fiscalYearStartMonth !== undefined)
      v.month('fiscalYearStartMonth', input.fiscalYearStartMonth);
    if (input.registeredStateCode != null)
      v.text('registeredStateCode', input.registeredStateCode, 8);
    v.date('effectiveFrom', input.effectiveFrom);
    if (input.effectiveTo != null) {
      v.date('effectiveTo', input.effectiveTo);
      if (input.effectiveTo <= input.effectiveFrom)
        v.add('effectiveTo', 'invalid', 'must be after effectiveFrom');
    }
    if (input.customFields !== undefined) v.customFields('customFields', input.customFields);
    v.throwIfAny();
    await this.rt.validateCustomFields(ctx, 'legal_entity', input.customFields);

    const id = this.rt.newId();
    const cf = JSON.stringify(input.customFields ?? {});
    return this.rt.write(ctx, async (tx) => {
      await tx.$executeRaw`
        INSERT INTO app.legal_entities
          (tenant_id, id, code, legal_name, pan, gstin, fiscal_year_start_month, registered_state_code,
           effective_from, effective_to, custom_fields)
        VALUES (${ctx.tenantId}::uuid, ${id}::uuid, ${input.code}, ${input.legalName}, ${input.pan ?? null},
                ${input.gstin ?? null}, ${input.fiscalYearStartMonth ?? 4}::smallint,
                ${input.registeredStateCode ?? null}, ${input.effectiveFrom}::date,
                ${input.effectiveTo ?? null}::date, ${cf}::jsonb)`;
      const dto = await this.load(tx, ctx, id, false);
      await this.rt.audit(
        tx,
        ctx,
        'org.legal_entity.create',
        'legal_entity',
        id,
        undefined,
        auditState(dto),
      );
      await this.rt.emit(tx, ctx, 'legal_entity', id, 'org.legal_entity.changed', {
        legalEntityId: id,
        change: 'CREATED',
        fields: [],
      });
      return dto;
    });
  }

  async update(
    ctx: TenantContext,
    id: string,
    patch: LegalEntityPatch,
    expectedVersion: number,
  ): Promise<LegalEntityDto> {
    const v = new Violations();
    v.uuid('id', id);
    assertKnownKeys(patch, PATCH_KEYS, v);
    if (patch.legalName !== undefined) v.text('legalName', patch.legalName);
    if (patch.pan != null) v.pan('pan', patch.pan);
    if (patch.gstin != null) v.gstin('gstin', patch.gstin);
    if (patch.fiscalYearStartMonth !== undefined)
      v.month('fiscalYearStartMonth', patch.fiscalYearStartMonth);
    if (patch.registeredStateCode != null)
      v.text('registeredStateCode', patch.registeredStateCode, 8);
    if (patch.effectiveTo != null) v.date('effectiveTo', patch.effectiveTo);
    if (patch.customFields !== undefined) v.customFields('customFields', patch.customFields);
    if (!Number.isInteger(expectedVersion))
      v.add('version', 'invalid', 'expected version required');
    v.throwIfAny();
    await this.rt.validateCustomFields(ctx, 'legal_entity', patch.customFields);

    return this.rt.write(ctx, async (tx) => {
      const before = await this.load(tx, ctx, id, true);
      if (before.version !== expectedVersion) throw new ProblemError('CONFLICT_VERSION_MISMATCH');
      const next = {
        legalName: patch.legalName ?? before.legalName,
        pan: patch.pan === undefined ? before.pan : patch.pan,
        gstin: patch.gstin === undefined ? before.gstin : patch.gstin,
        fiscalYearStartMonth: patch.fiscalYearStartMonth ?? before.fiscalYearStartMonth,
        registeredStateCode:
          patch.registeredStateCode === undefined
            ? before.registeredStateCode
            : patch.registeredStateCode,
        effectiveTo: patch.effectiveTo === undefined ? before.effectiveTo : patch.effectiveTo,
        customFields: patch.customFields ?? before.customFields,
      };
      if (next.effectiveTo !== null && next.effectiveTo <= before.effectiveFrom)
        throw new ProblemError('VALIDATION_FAILED', {
          errors: [
            { path: 'effectiveTo', code: 'invalid', message: 'must be after effectiveFrom' },
          ],
        });
      const fields = changedKeys(
        patch as Record<string, unknown>,
        before as unknown as Record<string, unknown>,
      );
      await tx.$executeRaw`
        UPDATE app.legal_entities
           SET legal_name = ${next.legalName}, pan = ${next.pan}, gstin = ${next.gstin},
               fiscal_year_start_month = ${next.fiscalYearStartMonth}::smallint,
               registered_state_code = ${next.registeredStateCode}, effective_to = ${next.effectiveTo}::date,
               custom_fields = ${JSON.stringify(next.customFields)}::jsonb,
               updated_at = now(), version = version + 1
         WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid`;
      const after = await this.load(tx, ctx, id, false);
      await this.rt.audit(
        tx,
        ctx,
        'org.legal_entity.update',
        'legal_entity',
        id,
        auditState(before),
        auditState(after),
      );
      const closed = before.effectiveTo === null && after.effectiveTo !== null;
      await this.rt.emit(tx, ctx, 'legal_entity', id, 'org.legal_entity.changed', {
        legalEntityId: id,
        change: closed ? 'CLOSED' : 'UPDATED',
        fields,
      });
      return after;
    });
  }

  async get(ctx: TenantContext, id: string): Promise<LegalEntityDto> {
    assertUuid('id', id);
    return this.rt.read(ctx, (tx) => this.load(tx, ctx, id, false));
  }

  async list(
    ctx: TenantContext,
    filter: { code?: string; status?: 'ACTIVE' | 'CLOSED' } & PageRequest = {},
  ): Promise<Page<LegalEntityDto>> {
    const { limit, cursor } = this.rt.page(filter);
    const today = this.rt.today();
    return this.rt.read(ctx, async (tx) => {
      const rows = await tx.$queryRaw<Row[]>`
        SELECT id::text, code, legal_name, pan, gstin, fiscal_year_start_month::int AS fiscal_year_start_month,
               registered_state_code, effective_from::text, effective_to::text, custom_fields, version::int AS version,
               to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
               to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
          FROM app.legal_entities
         WHERE tenant_id = ${ctx.tenantId}::uuid
           AND (${cursor}::uuid IS NULL OR id > ${cursor}::uuid)
           AND (${filter.code ?? null}::text IS NULL OR code = ${filter.code ?? null}::text)
           AND (${filter.status ?? null}::text IS NULL
                OR (${filter.status ?? null}::text = 'ACTIVE' AND (effective_to IS NULL OR effective_to > ${today}::date))
                OR (${filter.status ?? null}::text = 'CLOSED' AND effective_to IS NOT NULL AND effective_to <= ${today}::date))
         ORDER BY id LIMIT ${limit + 1}`;
      return this.rt.toPage(rows.map(toDto), limit);
    });
  }

  private async load(
    tx: OrgTx,
    ctx: TenantContext,
    id: string,
    lock: boolean,
  ): Promise<LegalEntityDto> {
    if (lock)
      await tx.$queryRaw`
        SELECT 1 FROM app.legal_entities
         WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const found = await tx.$queryRaw<Row[]>`
      SELECT id::text, code, legal_name, pan, gstin, fiscal_year_start_month::int AS fiscal_year_start_month,
             registered_state_code, effective_from::text, effective_to::text, custom_fields, version::int AS version,
             to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
             to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
        FROM app.legal_entities
       WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid`;
    const row = found[0];
    if (!row) throw notFound('Legal entity');
    return toDto(row);
  }
}
