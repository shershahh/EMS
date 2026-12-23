// Custom-field registry (R0 LLD DB-037, §6.6, API-032, EVT-021, TEST-041; facade `CustomFieldFacade`).
//   create  : DRAFT row, version = max(version of that (entity,key)) + 1 (UNIQUE(entity,key,version)).
//   publish : DRAFT -> ACTIVE under `pg_advisory_xact_lock(hashtext(tenant_id || ':cf:' || entity))`;
//             <= 50 ACTIVE per entity; the previously ACTIVE version of the key becomes RETIRED;
//             EVT-021 in the same TenantTx.
//   retire  : DRAFT|ACTIVE -> RETIRED (definitions are never deleted; stored values stay).
// Audit action names are `config.custom_field.{write,publish,retire}` (LLD fixes only the permission).
import { ProblemError, type TenantContext } from '@ems/kernel';

import {
  CUSTOM_FIELD_ENTITIES,
  CUSTOM_FIELD_STATUSES,
  CUSTOM_FIELD_TYPES,
  KEY_PATTERN,
  MAX_ACTIVE_PER_ENTITY,
  validateDefinitionComplete,
  validateDefinitionFields,
  validateValues,
  type CustomFieldDefinitionCreate,
  type CustomFieldDefinitionDto,
  type CustomFieldDefinitionPatch,
  type CustomFieldEntity,
  type CustomFieldStatus,
  type CustomFieldType,
  type CustomFieldValidation,
  type DefinitionIssue,
  type ValidationResult,
} from '../domain/custom-field.js';
import type {
  ConfigAuditRecorder,
  ConfigEventOutbox,
  ConfigTenantTx,
  ConfigTx,
  RegexEngine,
} from '../ports/index.js';

const EVT_PUBLISHED = 'config.custom_field.published';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface CustomFieldFacade {
  definitions(ctx: TenantContext, entity: string): Promise<readonly CustomFieldDefinitionDto[]>;
  validate(
    ctx: TenantContext,
    entity: string,
    values: Record<string, unknown>,
  ): Promise<ValidationResult>;
}

export interface CustomFieldListQuery {
  readonly entity?: string;
  readonly status?: string;
  readonly limit?: number;
  /** Keyset cursor: the last `id` of the previous page (ids are UUIDv7, so id order = creation order). */
  readonly after?: string;
}

export interface CustomFieldPage {
  readonly items: readonly CustomFieldDefinitionDto[];
  readonly nextCursor: string | null;
}

export interface CustomFieldServiceDeps {
  readonly tenantTx: ConfigTenantTx;
  readonly regex: RegexEngine;
  readonly outbox: ConfigEventOutbox;
  readonly audit: ConfigAuditRecorder;
  readonly newId: () => string;
}

interface Row {
  id: string;
  entity: CustomFieldEntity;
  key: string;
  type: CustomFieldType;
  version: number;
  pii_class: 'A' | 'B' | null;
  reportable: boolean;
  required: boolean;
  validation: CustomFieldValidation;
  label_i18n: Record<string, string>;
  status: CustomFieldStatus;
  created_at: string;
  updated_at: string;
}

const toDto = (r: Row): CustomFieldDefinitionDto => ({
  id: r.id,
  entity: r.entity,
  key: r.key,
  type: r.type,
  version: r.version,
  piiClass: r.pii_class,
  reportable: r.reportable,
  required: r.required,
  validation: r.validation,
  labelI18n: r.label_i18n,
  status: r.status,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const invalid = (issues: readonly DefinitionIssue[]): ProblemError =>
  new ProblemError('VALIDATION_FAILED', { errors: issues });

function assertEntity(entity: string): asserts entity is CustomFieldEntity {
  if (!(CUSTOM_FIELD_ENTITIES as readonly string[]).includes(entity))
    throw invalid([{ path: 'entity', code: 'INVALID', message: 'unknown entity' }]);
}

export class CustomFieldService implements CustomFieldFacade {
  constructor(private readonly deps: CustomFieldServiceDeps) {}

  // ---- reads ------------------------------------------------------------------------------------

  async definitions(
    ctx: TenantContext,
    entity: string,
  ): Promise<readonly CustomFieldDefinitionDto[]> {
    assertEntity(entity);
    return this.deps.tenantTx(
      ctx,
      async (tx) => (await this.activeRows(tx, ctx.tenantId, entity)).map(toDto),
      { readOnly: true },
    );
  }

  async validate(
    ctx: TenantContext,
    entity: string,
    values: Record<string, unknown>,
  ): Promise<ValidationResult> {
    const defs = await this.definitions(ctx, entity);
    return validateValues(defs, values, this.deps.regex);
  }

  async list(ctx: TenantContext, q: CustomFieldListQuery = {}): Promise<CustomFieldPage> {
    if (q.entity !== undefined) assertEntity(q.entity);
    if (q.status !== undefined && !(CUSTOM_FIELD_STATUSES as readonly string[]).includes(q.status))
      throw invalid([{ path: 'status', code: 'INVALID', message: 'unknown status' }]);
    if (q.after !== undefined && !UUID.test(q.after))
      throw invalid([{ path: 'after', code: 'INVALID', message: 'cursor must be a uuid' }]);
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
    const rows = await this.deps.tenantTx(
      ctx,
      async (tx) =>
        await tx.$queryRaw<Row[]>`
          SELECT id::text AS id, entity, key, type, version, pii_class, reportable, required, validation,
                 label_i18n, status,
                 to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
                 to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
            FROM app.custom_field_definitions
           WHERE tenant_id = ${ctx.tenantId}::uuid
             AND (${q.entity ?? null}::text IS NULL OR entity = ${q.entity ?? null})
             AND (${q.status ?? null}::text IS NULL OR status = ${q.status ?? null})
             AND (${q.after ?? null}::uuid IS NULL OR id > ${q.after ?? null}::uuid)
           ORDER BY id LIMIT ${limit + 1}::int`,
      { readOnly: true },
    );
    const page = rows.slice(0, limit);
    return {
      items: page.map(toDto),
      nextCursor: rows.length > limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  }

  async get(ctx: TenantContext, id: string): Promise<CustomFieldDefinitionDto> {
    const row = await this.deps.tenantTx(ctx, (tx) => this.byId(tx, ctx.tenantId, id, false), {
      readOnly: true,
    });
    return toDto(row);
  }

  // ---- writes -----------------------------------------------------------------------------------

  async create(
    ctx: TenantContext,
    input: CustomFieldDefinitionCreate,
  ): Promise<CustomFieldDefinitionDto> {
    assertEntity(input.entity);
    const entity = input.entity;
    const issues: DefinitionIssue[] = [];
    if (!KEY_PATTERN.test(input.key))
      issues.push({
        path: 'key',
        code: 'INVALID',
        message: 'key must match ^[a-z][a-z0-9_]{1,40}$',
      });
    if (!(CUSTOM_FIELD_TYPES as readonly string[]).includes(input.type))
      throw invalid([...issues, { path: 'type', code: 'INVALID', message: 'unknown type' }]);
    const type = input.type as CustomFieldType;
    issues.push(
      ...validateDefinitionFields(
        type,
        {
          piiClass: input.piiClass,
          reportable: input.reportable,
          validation: input.validation,
          labelI18n: input.labelI18n,
        },
        this.deps.regex,
      ),
    );
    if (issues.length > 0) throw invalid(issues);

    const id = this.deps.newId();
    const row = await this.deps.tenantTx(ctx, async (tx) => {
      await this.lockEntity(tx, ctx.tenantId, entity);
      const state = await tx.$queryRaw<{ max_version: number | null; drafts: number }[]>`
        SELECT max(version)::int AS max_version, count(*) FILTER (WHERE status = 'DRAFT')::int AS drafts
          FROM app.custom_field_definitions
         WHERE tenant_id = ${ctx.tenantId}::uuid AND entity = ${entity} AND key = ${input.key}`;
      if ((state[0]?.drafts ?? 0) > 0) throw new ProblemError('CONFLICT_DUPLICATE');
      const version = (state[0]?.max_version ?? 0) + 1;
      await tx.$executeRaw`
        INSERT INTO app.custom_field_definitions
          (tenant_id, id, entity, key, type, version, pii_class, reportable, required, validation, label_i18n)
        VALUES (${ctx.tenantId}::uuid, ${id}::uuid, ${entity}, ${input.key}, ${type}, ${version}::int,
                ${input.piiClass ?? null}, ${input.reportable ?? false}, ${input.required ?? false},
                ${JSON.stringify(input.validation ?? {})}::jsonb, ${JSON.stringify(input.labelI18n)}::jsonb)`;
      const created = await this.byId(tx, ctx.tenantId, id, false);
      await this.deps.audit.record(tx, ctx, {
        action: 'config.custom_field.write',
        resourceType: 'custom_field_definition',
        resourceId: id,
        after: { entity, key: input.key, type, version, status: 'DRAFT' },
        sourceChannel: 'API',
      });
      return created;
    });
    return toDto(row);
  }

  async update(
    ctx: TenantContext,
    id: string,
    patch: CustomFieldDefinitionPatch,
  ): Promise<CustomFieldDefinitionDto> {
    const row = await this.deps.tenantTx(ctx, async (tx) => {
      const cur = await this.byId(tx, ctx.tenantId, id, true);
      if (cur.status !== 'DRAFT') throw new ProblemError('CONFLICT_STATE');
      const piiClass =
        patch.piiClass === undefined ? cur.pii_class : (patch.piiClass as 'A' | 'B' | null);
      const reportable = patch.reportable ?? cur.reportable;
      const issues = validateDefinitionFields(
        cur.type,
        {
          piiClass,
          reportable,
          validation: patch.validation,
          labelI18n: patch.labelI18n,
        },
        this.deps.regex,
      );
      if (issues.length > 0) throw invalid(issues);
      const validation = (patch.validation ?? cur.validation) as CustomFieldValidation;
      const labels = patch.labelI18n ?? cur.label_i18n;
      await tx.$executeRaw`
        UPDATE app.custom_field_definitions
           SET pii_class = ${piiClass}, reportable = ${reportable},
               required = ${patch.required ?? cur.required},
               validation = ${JSON.stringify(validation)}::jsonb,
               label_i18n = ${JSON.stringify(labels)}::jsonb, updated_at = now()
         WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid`;
      const updated = await this.byId(tx, ctx.tenantId, id, false);
      await this.deps.audit.record(tx, ctx, {
        action: 'config.custom_field.write',
        resourceType: 'custom_field_definition',
        resourceId: id,
        before: {
          piiClass: cur.pii_class,
          reportable: cur.reportable,
          required: cur.required,
          validation: cur.validation,
        },
        after: { piiClass, reportable, required: updated.required, validation },
        sourceChannel: 'API',
      });
      return updated;
    });
    return toDto(row);
  }

  async publish(ctx: TenantContext, id: string): Promise<CustomFieldDefinitionDto> {
    const row = await this.deps.tenantTx(ctx, async (tx) => {
      const peek = await this.byId(tx, ctx.tenantId, id, false);
      await this.lockEntity(tx, ctx.tenantId, peek.entity);
      const cur = await this.byId(tx, ctx.tenantId, id, true); // re-read under the lock
      if (cur.status !== 'DRAFT') throw new ProblemError('CONFLICT_STATE');
      const issues = validateDefinitionComplete(cur.type, cur.validation);
      if (issues.length > 0) throw invalid(issues);

      const active = await tx.$queryRaw<{ n: number; max_version: number | null }[]>`
        SELECT count(*) FILTER (WHERE status = 'ACTIVE' AND key <> ${cur.key})::int AS n,
               max(version) FILTER (WHERE id <> ${id}::uuid AND key = ${cur.key})::int AS max_version
          FROM app.custom_field_definitions
         WHERE tenant_id = ${ctx.tenantId}::uuid AND entity = ${cur.entity}`;
      if ((active[0]?.n ?? 0) >= MAX_ACTIVE_PER_ENTITY)
        throw new ProblemError('DOMAIN_INVARIANT_VIOLATED', {
          params: { rule: 'custom_field.max_active_per_entity' },
          detail: `at most ${String(MAX_ACTIVE_PER_ENTITY)} ACTIVE custom fields per entity`,
        });
      // A concurrently published sibling may have taken this draft's provisional version number.
      const maxOther = active[0]?.max_version ?? 0;
      const version = Math.max(cur.version, maxOther + 1);

      await tx.$executeRaw`
        UPDATE app.custom_field_definitions SET status = 'RETIRED', updated_at = now()
         WHERE tenant_id = ${ctx.tenantId}::uuid AND entity = ${cur.entity} AND key = ${cur.key}
           AND status = 'ACTIVE'`;
      await tx.$executeRaw`
        UPDATE app.custom_field_definitions
           SET status = 'ACTIVE', version = ${version}::int, updated_at = now()
         WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid`;
      const published = await this.byId(tx, ctx.tenantId, id, false);
      await this.deps.audit.record(tx, ctx, {
        action: 'config.custom_field.publish',
        resourceType: 'custom_field_definition',
        resourceId: id,
        after: { entity: cur.entity, key: cur.key, version, status: 'ACTIVE' },
        sourceChannel: 'API',
      });
      await this.deps.outbox.append(
        tx,
        { tenantId: ctx.tenantId, correlationId: ctx.correlationId },
        {
          aggregateType: 'custom_field_definition',
          aggregateId: id,
          eventType: EVT_PUBLISHED,
          eventVersion: 1,
          payload: {
            definitionId: id,
            entity: cur.entity,
            key: cur.key,
            version,
            reportable: cur.reportable,
            piiClass: cur.pii_class,
          },
        },
      );
      return published;
    });
    return toDto(row);
  }

  async retire(ctx: TenantContext, id: string): Promise<CustomFieldDefinitionDto> {
    const row = await this.deps.tenantTx(ctx, async (tx) => {
      const peek = await this.byId(tx, ctx.tenantId, id, false);
      await this.lockEntity(tx, ctx.tenantId, peek.entity);
      const cur = await this.byId(tx, ctx.tenantId, id, true);
      if (cur.status === 'RETIRED') throw new ProblemError('CONFLICT_STATE');
      await tx.$executeRaw`
        UPDATE app.custom_field_definitions SET status = 'RETIRED', updated_at = now()
         WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid`;
      const retired = await this.byId(tx, ctx.tenantId, id, false);
      await this.deps.audit.record(tx, ctx, {
        action: 'config.custom_field.retire',
        resourceType: 'custom_field_definition',
        resourceId: id,
        before: { status: cur.status },
        after: { status: 'RETIRED' },
        sourceChannel: 'API',
      });
      return retired;
    });
    return toDto(row);
  }

  // ---- internals --------------------------------------------------------------------------------

  private async lockEntity(tx: ConfigTx, tenantId: string, entity: string): Promise<void> {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtext(${tenantId}::text || ':cf:' || ${entity}::text))`;
  }

  private async activeRows(tx: ConfigTx, tenantId: string, entity: string): Promise<Row[]> {
    return tx.$queryRaw<Row[]>`
      SELECT id::text AS id, entity, key, type, version, pii_class, reportable, required, validation,
             label_i18n, status,
             to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
             to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
        FROM app.custom_field_definitions
       WHERE tenant_id = ${tenantId}::uuid AND entity = ${entity} AND status = 'ACTIVE'
       ORDER BY key`;
  }

  private async byId(tx: ConfigTx, tenantId: string, id: string, lock: boolean): Promise<Row> {
    if (!UUID.test(id)) throw new ProblemError('NOT_FOUND_RESOURCE');
    const rows = lock
      ? await tx.$queryRaw<Row[]>`
          SELECT id::text AS id, entity, key, type, version, pii_class, reportable, required, validation,
                 label_i18n, status,
                 to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
                 to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
            FROM app.custom_field_definitions
           WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`
      : await tx.$queryRaw<Row[]>`
          SELECT id::text AS id, entity, key, type, version, pii_class, reportable, required, validation,
                 label_i18n, status,
                 to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
                 to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
            FROM app.custom_field_definitions
           WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid`;
    const row = rows[0];
    if (!row) throw new ProblemError('NOT_FOUND_RESOURCE');
    return row;
  }
}
