// Locations — API-026/027, EVT-011 (R0 LLD §5.4.4, DB-034). The address is Class A: encrypted before the
// write transaction and decrypted after the read transaction (no KMS call inside a TenantTx, §5.4.1).
import { ProblemError, type TenantContext } from '@ems/kernel';

import {
  MASKED_ADDRESS,
  type CustomFields,
  type LocationCreate,
  type LocationDto,
  type LocationPatch,
  type Page,
  type PageRequest,
  type ReadOptions,
} from '../domain/model.js';
import { Violations, assertKnownKeys, assertUuid, notFound } from '../domain/validation.js';
import type { OrgTx } from '../ports/index.js';
import { auditStateOf, type OrgRuntime } from './runtime.js';

interface Row {
  id: string;
  legal_entity_id: string;
  code: string;
  name: string;
  time_zone: string;
  state_code: string | null;
  country_code: string;
  address_enc: Uint8Array | null;
  effective_from: string;
  effective_to: string | null;
  custom_fields: CustomFields;
  version: number;
  created_at: string;
  updated_at: string;
}

const PATCH_KEYS = [
  'name',
  'timeZone',
  'stateCode',
  'countryCode',
  'address',
  'effectiveTo',
  'customFields',
] as const;
const ADDRESS_MAX_BYTES = 4096;

type Plain = Omit<LocationDto, 'address'> & { hasAddress: boolean };

function toPlain(r: Row): Plain {
  return {
    id: r.id,
    legalEntityId: r.legal_entity_id,
    code: r.code,
    name: r.name,
    timeZone: r.time_zone,
    stateCode: r.state_code,
    countryCode: r.country_code,
    hasAddress: r.address_enc !== null,
    effectiveFrom: r.effective_from,
    effectiveTo: r.effective_to,
    customFields: r.custom_fields,
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const auditState = auditStateOf;

export class LocationService {
  constructor(private readonly rt: OrgRuntime) {}

  async create(
    ctx: TenantContext,
    input: LocationCreate,
    opts: ReadOptions = {},
  ): Promise<LocationDto> {
    const v = new Violations();
    v.uuid('legalEntityId', input.legalEntityId);
    v.code('code', input.code);
    v.text('name', input.name);
    if (input.timeZone !== undefined) v.zone('timeZone', input.timeZone);
    if (input.stateCode != null) v.text('stateCode', input.stateCode, 8);
    if (input.countryCode !== undefined) v.country('countryCode', input.countryCode);
    if (input.effectiveFrom !== undefined) v.date('effectiveFrom', input.effectiveFrom);
    if (input.customFields !== undefined) v.customFields('customFields', input.customFields);
    v.throwIfAny();
    await this.rt.validateCustomFields(ctx, 'location', input.customFields);
    const enc = await this.encryptAddress(ctx, input.address);

    const id = this.rt.newId();
    const effectiveFrom = input.effectiveFrom ?? this.rt.today();
    const plain = await this.rt.write(ctx, async (tx) => {
      await tx.$executeRaw`
        INSERT INTO app.locations
          (tenant_id, id, legal_entity_id, code, name, time_zone, state_code, country_code, address_enc,
           effective_from, custom_fields)
        VALUES (${ctx.tenantId}::uuid, ${id}::uuid, ${input.legalEntityId}::uuid, ${input.code}, ${input.name},
                ${input.timeZone ?? 'Asia/Kolkata'}, ${input.stateCode ?? null}, ${input.countryCode ?? 'IN'},
                ${enc ?? null}::bytea, ${effectiveFrom}::date, ${JSON.stringify(input.customFields ?? {})}::jsonb)`;
      const row = await this.loadRow(tx, ctx, id, false);
      await this.rt.audit(
        tx,
        ctx,
        'org.location.create',
        'location',
        id,
        undefined,
        auditState(toPlain(row)),
      );
      await this.rt.emit(tx, ctx, 'location', id, 'org.location.changed', {
        locationId: id,
        change: 'CREATED',
      });
      return row;
    });
    return (await this.render(ctx, [plain], opts))[0] as LocationDto;
  }

  async update(
    ctx: TenantContext,
    id: string,
    patch: LocationPatch,
    expectedVersion: number,
    opts: ReadOptions = {},
  ): Promise<LocationDto> {
    const v = new Violations();
    v.uuid('id', id);
    assertKnownKeys(patch, PATCH_KEYS, v);
    if (patch.name !== undefined) v.text('name', patch.name);
    if (patch.timeZone !== undefined) v.zone('timeZone', patch.timeZone);
    if (patch.stateCode != null) v.text('stateCode', patch.stateCode, 8);
    if (patch.countryCode !== undefined) v.country('countryCode', patch.countryCode);
    if (patch.effectiveTo != null) v.date('effectiveTo', patch.effectiveTo);
    if (patch.customFields !== undefined) v.customFields('customFields', patch.customFields);
    if (!Number.isInteger(expectedVersion))
      v.add('version', 'invalid', 'expected version required');
    v.throwIfAny();
    await this.rt.validateCustomFields(ctx, 'location', patch.customFields);
    const addressGiven = patch.address !== undefined;
    const enc = addressGiven ? await this.encryptAddress(ctx, patch.address) : undefined;

    const row = await this.rt.write(ctx, async (tx) => {
      const before = await this.loadRow(tx, ctx, id, true);
      if (before.version !== expectedVersion) throw new ProblemError('CONFLICT_VERSION_MISMATCH');
      const next = {
        name: patch.name ?? before.name,
        timeZone: patch.timeZone ?? before.time_zone,
        stateCode: patch.stateCode === undefined ? before.state_code : patch.stateCode,
        countryCode: patch.countryCode ?? before.country_code,
        effectiveTo: patch.effectiveTo === undefined ? before.effective_to : patch.effectiveTo,
        customFields: patch.customFields ?? before.custom_fields,
      };
      if (next.effectiveTo !== null && next.effectiveTo <= before.effective_from)
        throw new ProblemError('VALIDATION_FAILED', {
          errors: [
            { path: 'effectiveTo', code: 'invalid', message: 'must be after effectiveFrom' },
          ],
        });
      const addressEnc = addressGiven ? (enc ?? null) : before.address_enc;
      await tx.$executeRaw`
        UPDATE app.locations
           SET name = ${next.name}, time_zone = ${next.timeZone}, state_code = ${next.stateCode},
               country_code = ${next.countryCode}, address_enc = ${addressEnc}::bytea,
               effective_to = ${next.effectiveTo}::date, custom_fields = ${JSON.stringify(next.customFields)}::jsonb,
               updated_at = now(), version = version + 1
         WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid`;
      const after = await this.loadRow(tx, ctx, id, false);
      await this.rt.audit(
        tx,
        ctx,
        'org.location.update',
        'location',
        id,
        auditState(toPlain(before)),
        auditState(toPlain(after)),
      );
      await this.rt.emit(tx, ctx, 'location', id, 'org.location.changed', {
        locationId: id,
        change: before.effective_to === null && after.effective_to !== null ? 'CLOSED' : 'UPDATED',
      });
      return after;
    });
    return (await this.render(ctx, [row], opts))[0] as LocationDto;
  }

  async get(ctx: TenantContext, id: string, opts: ReadOptions = {}): Promise<LocationDto> {
    assertUuid('id', id);
    const row = await this.rt.read(ctx, (tx) => this.loadRow(tx, ctx, id, false));
    return (await this.render(ctx, [row], opts))[0] as LocationDto;
  }

  async list(
    ctx: TenantContext,
    filter: { legalEntityId?: string } & PageRequest = {},
    opts: ReadOptions = {},
  ): Promise<Page<LocationDto>> {
    const { limit, cursor } = this.rt.page(filter);
    if (filter.legalEntityId !== undefined) assertUuid('legalEntityId', filter.legalEntityId);
    const rows = await this.rt.read(
      ctx,
      async (tx) =>
        tx.$queryRaw<Row[]>`
        SELECT id::text, legal_entity_id::text, code, name, time_zone, state_code, country_code, address_enc,
               effective_from::text, effective_to::text, custom_fields, version::int AS version,
               to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
               to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
          FROM app.locations
         WHERE tenant_id = ${ctx.tenantId}::uuid
           AND (${cursor}::uuid IS NULL OR id > ${cursor}::uuid)
           AND (${filter.legalEntityId ?? null}::uuid IS NULL OR legal_entity_id = ${filter.legalEntityId ?? null}::uuid)
         ORDER BY id LIMIT ${limit + 1}`,
    );
    const page = this.rt.toPage(rows, limit);
    return { items: await this.render(ctx, page.items, opts), nextCursor: page.nextCursor };
  }

  private async encryptAddress(ctx: TenantContext, address: unknown): Promise<Buffer | null> {
    if (address === undefined || address === null) return null;
    const json = JSON.stringify(address);
    if (Buffer.byteLength(json, 'utf8') > ADDRESS_MAX_BYTES)
      throw new ProblemError('VALIDATION_FAILED', {
        errors: [
          {
            path: 'address',
            code: 'too_large',
            message: `must be at most ${String(ADDRESS_MAX_BYTES)} bytes`,
          },
        ],
      });
    const cipher = this.rt.deps.addressCipher;
    if (!cipher) throw new ProblemError('CRYPTO_UNAVAILABLE');
    return cipher.encrypt(ctx.tenantId, Buffer.from(json, 'utf8'));
  }

  /** Masks (default) or decrypts the address; unmasked reads emit a sensitive-read audit (REQ-R0-030). */
  private async render(
    ctx: TenantContext,
    rows: readonly Row[],
    opts: ReadOptions,
  ): Promise<LocationDto[]> {
    const out: LocationDto[] = [];
    for (const r of rows) {
      const plain = toPlain(r);
      const { hasAddress, ...dto } = plain;
      let address: unknown = null;
      if (hasAddress && r.address_enc) {
        if (opts.includeClassA === true) {
          const cipher = this.rt.deps.addressCipher;
          if (!cipher) throw new ProblemError('CRYPTO_UNAVAILABLE');
          const text = (await cipher.decrypt(ctx.tenantId, Buffer.from(r.address_enc))).toString(
            'utf8',
          );
          address = JSON.parse(text) as unknown;
          await this.rt.deps.audit.recordSensitiveRead(ctx, {
            action: 'org.location.read',
            resourceType: 'location',
            resourceId: r.id,
            fieldsRead: ['address'],
            sourceChannel: this.rt.channel(ctx),
          });
        } else address = MASKED_ADDRESS;
      }
      out.push({ ...dto, address });
    }
    return out;
  }

  private async loadRow(tx: OrgTx, ctx: TenantContext, id: string, lock: boolean): Promise<Row> {
    if (lock)
      await tx.$queryRaw`
        SELECT 1 FROM app.locations
         WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const found = await tx.$queryRaw<Row[]>`
      SELECT id::text, legal_entity_id::text, code, name, time_zone, state_code, country_code, address_enc,
             effective_from::text, effective_to::text, custom_fields, version::int AS version,
             to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
             to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
        FROM app.locations
       WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid`;
    const row = found[0];
    if (!row) throw notFound('Location');
    return row;
  }
}
