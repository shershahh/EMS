// Org units and hierarchy — API-022..025, EVT-010 (R0 LLD §5.4.4, DB-032/033).
// Hierarchy = effective-dated parent edges (`org_unit_parents`, exclusion constraint: no overlapping periods
// per child). Every structural write (create with parent, move, close) takes
// `pg_advisory_xact_lock(hashtext(tenant_id || ':org'))` and cycle-checks with a recursive CTE.
import { ProblemError, type TenantContext } from '@ems/kernel';

import type {
  CustomFields,
  OrgTreeNode,
  OrgUnitCreate,
  OrgUnitDto,
  OrgUnitMove,
  OrgUnitPatch,
  Page,
  PageRequest,
  UnitKind,
} from '../domain/model.js';
import {
  Violations,
  activeAt,
  assertKnownKeys,
  assertUuid,
  invariant,
  isIsoDate,
  notFound,
  parentKindAllowed,
} from '../domain/validation.js';
import type { OrgTx } from '../ports/index.js';
import { auditStateOf, type OrgRuntime } from './runtime.js';

export const MAX_TREE_DEPTH = 10;
const WALK_LIMIT = 1000;

interface Row {
  id: string;
  legal_entity_id: string;
  kind: UnitKind;
  code: string;
  name: string;
  head_person_id: string | null;
  parent_id: string | null;
  effective_from: string;
  effective_to: string | null;
  custom_fields: CustomFields;
  version: number;
  created_at: string;
  updated_at: string;
}

interface EdgeRow {
  parent_id: string;
  effective_from: string;
  effective_to: string | null;
}

function toDto(r: Row): OrgUnitDto {
  return {
    id: r.id,
    legalEntityId: r.legal_entity_id,
    kind: r.kind,
    code: r.code,
    name: r.name,
    headPersonId: r.head_person_id,
    parentId: r.parent_id,
    effectiveFrom: r.effective_from,
    effectiveTo: r.effective_to,
    customFields: r.custom_fields,
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const auditState = auditStateOf;

export class OrgUnitService {
  constructor(private readonly rt: OrgRuntime) {}

  async create(ctx: TenantContext, input: OrgUnitCreate): Promise<OrgUnitDto> {
    const v = new Violations();
    v.uuid('legalEntityId', input.legalEntityId);
    if (input.kind !== 'DEPARTMENT' && input.kind !== 'TEAM')
      v.add('kind', 'invalid', 'must be DEPARTMENT or TEAM');
    v.code('code', input.code);
    v.text('name', input.name);
    if (input.parentId != null) v.uuid('parentId', input.parentId);
    if (input.headPersonId != null) v.uuid('headPersonId', input.headPersonId);
    v.date('effectiveFrom', input.effectiveFrom);
    if (input.customFields !== undefined) v.customFields('customFields', input.customFields);
    v.throwIfAny();
    await this.rt.validateCustomFields(ctx, 'org_unit', input.customFields);

    const id = this.rt.newId();
    return this.rt.write(ctx, async (tx) => {
      await this.lockTenantOrg(tx, ctx);
      if (input.parentId != null) {
        const parent = await this.loadRow(
          tx,
          ctx,
          input.parentId,
          input.effectiveFrom,
          false,
          'Parent unit',
        );
        this.assertParentUsable(input.kind, parent, input.effectiveFrom);
      }
      await tx.$executeRaw`
        INSERT INTO app.org_units
          (tenant_id, id, legal_entity_id, kind, code, name, head_person_id, effective_from, custom_fields)
        VALUES (${ctx.tenantId}::uuid, ${id}::uuid, ${input.legalEntityId}::uuid, ${input.kind}, ${input.code},
                ${input.name}, ${input.headPersonId ?? null}::uuid, ${input.effectiveFrom}::date,
                ${JSON.stringify(input.customFields ?? {})}::jsonb)`;
      if (input.parentId != null)
        await tx.$executeRaw`
          INSERT INTO app.org_unit_parents (tenant_id, child_id, parent_id, effective_from)
          VALUES (${ctx.tenantId}::uuid, ${id}::uuid, ${input.parentId}::uuid, ${input.effectiveFrom}::date)`;
      const dto = toDto(await this.loadRow(tx, ctx, id, input.effectiveFrom, false));
      await this.rt.audit(tx, ctx, 'org.unit.create', 'org_unit', id, undefined, auditState(dto));
      await this.rt.emit(tx, ctx, 'org_unit', id, 'org.unit.changed', {
        orgUnitId: id,
        change: 'CREATED',
        effectiveFrom: input.effectiveFrom,
      });
      return dto;
    });
  }

  async update(
    ctx: TenantContext,
    id: string,
    patch: OrgUnitPatch,
    expectedVersion: number,
  ): Promise<OrgUnitDto> {
    const v = new Violations();
    v.uuid('id', id);
    assertKnownKeys(patch, ['name', 'headPersonId', 'effectiveTo', 'customFields'], v);
    if (patch.name !== undefined) v.text('name', patch.name);
    if (patch.headPersonId != null) v.uuid('headPersonId', patch.headPersonId);
    if (patch.effectiveTo !== undefined) v.date('effectiveTo', patch.effectiveTo);
    if (patch.customFields !== undefined) v.customFields('customFields', patch.customFields);
    if (!Number.isInteger(expectedVersion))
      v.add('version', 'invalid', 'expected version required');
    v.throwIfAny();
    await this.rt.validateCustomFields(ctx, 'org_unit', patch.customFields);

    const today = this.rt.today();
    return this.rt.write(ctx, async (tx) => {
      const closing = patch.effectiveTo !== undefined;
      if (closing) await this.lockTenantOrg(tx, ctx);
      const beforeRow = await this.loadRow(tx, ctx, id, today, true);
      const before = toDto(beforeRow);
      if (before.version !== expectedVersion) throw new ProblemError('CONFLICT_VERSION_MISMATCH');
      const close = patch.effectiveTo;
      if (close !== undefined) {
        if (before.effectiveTo !== null)
          throw new ProblemError('CONFLICT_STATE', { detail: 'Unit is already closed' });
        if (close <= before.effectiveFrom)
          throw invariant('close date must be after the unit start');
        const edges = await this.edges(tx, ctx, id);
        const lastEdgeStart = edges.reduce(
          (m, e) => (e.effective_from > m ? e.effective_from : m),
          '',
        );
        if (lastEdgeStart >= close)
          throw invariant('close date must be after the last parent change');
        const open = await tx.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n
            FROM app.org_unit_parents p
            JOIN app.org_units c ON c.tenant_id = p.tenant_id AND c.id = p.child_id
           WHERE p.tenant_id = ${ctx.tenantId}::uuid AND p.parent_id = ${id}::uuid
             AND (p.effective_to IS NULL OR p.effective_to > ${close}::date)
             AND (c.effective_to IS NULL OR c.effective_to > ${close}::date)`;
        if ((open[0]?.n ?? 0) > 0) throw invariant('unit has open children on the close date');
        await tx.$executeRaw`
          UPDATE app.org_unit_parents SET effective_to = ${close}::date
           WHERE tenant_id = ${ctx.tenantId}::uuid AND child_id = ${id}::uuid
             AND (effective_to IS NULL OR effective_to > ${close}::date)`;
      }
      const name = patch.name ?? before.name;
      const head = patch.headPersonId === undefined ? before.headPersonId : patch.headPersonId;
      const cf = patch.customFields ?? before.customFields;
      await tx.$executeRaw`
        UPDATE app.org_units
           SET name = ${name}, head_person_id = ${head}::uuid, custom_fields = ${JSON.stringify(cf)}::jsonb,
               effective_to = ${close ?? before.effectiveTo}::date, updated_at = now(), version = version + 1
         WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid`;
      const after = toDto(await this.loadRow(tx, ctx, id, today, false));
      await this.rt.audit(
        tx,
        ctx,
        close === undefined ? 'org.unit.update' : 'org.unit.close',
        'org_unit',
        id,
        auditState(before),
        auditState(after),
      );
      await this.rt.emit(tx, ctx, 'org_unit', id, 'org.unit.changed', {
        orgUnitId: id,
        change: close === undefined ? 'UPDATED' : 'CLOSED',
        effectiveFrom: close ?? today,
      });
      return after;
    });
  }

  async move(
    ctx: TenantContext,
    id: string,
    input: OrgUnitMove,
    expectedVersion?: number,
  ): Promise<OrgUnitDto> {
    const v = new Violations();
    v.uuid('id', id);
    v.uuid('newParentId', input.newParentId);
    v.date('effectiveFrom', input.effectiveFrom);
    v.throwIfAny();
    const D = input.effectiveFrom;
    return this.rt.write(ctx, async (tx) => {
      await this.lockTenantOrg(tx, ctx);
      const beforeRow = await this.loadRow(tx, ctx, id, D, true);
      const before = toDto(beforeRow);
      if (expectedVersion !== undefined && before.version !== expectedVersion)
        throw new ProblemError('CONFLICT_VERSION_MISMATCH');
      if (D < before.effectiveFrom) throw invariant('move date must not be before the unit start');
      if (!activeAt(before, D)) throw invariant('unit is closed on the move date');
      if (input.newParentId === id) throw new ProblemError('DOMAIN_ORG_CYCLE');
      const parent = await this.loadRow(tx, ctx, input.newParentId, D, false, 'Target parent unit');
      this.assertParentUsable(before.kind, parent, D);

      const edges = await this.edges(tx, ctx, id);
      const covering = edges.find(
        (e) => e.effective_from <= D && (e.effective_to === null || e.effective_to > D),
      );
      const next = edges.find((e) => e.effective_from > D);
      if (covering?.parent_id === input.newParentId)
        throw invariant('unit already has this parent on the move date');
      const newEnd = covering ? covering.effective_to : (next?.effective_from ?? null);

      for (const date of await this.checkDates(tx, ctx, D, newEnd))
        if (await this.reaches(tx, ctx, input.newParentId, id, date))
          throw new ProblemError('DOMAIN_ORG_CYCLE');

      if (covering && covering.effective_from === D) {
        await tx.$executeRaw`
          UPDATE app.org_unit_parents SET parent_id = ${input.newParentId}::uuid
           WHERE tenant_id = ${ctx.tenantId}::uuid AND child_id = ${id}::uuid AND effective_from = ${D}::date`;
      } else {
        if (covering)
          await tx.$executeRaw`
            UPDATE app.org_unit_parents SET effective_to = ${D}::date
             WHERE tenant_id = ${ctx.tenantId}::uuid AND child_id = ${id}::uuid
               AND effective_from = ${covering.effective_from}::date`;
        await tx.$executeRaw`
          INSERT INTO app.org_unit_parents (tenant_id, child_id, parent_id, effective_from, effective_to)
          VALUES (${ctx.tenantId}::uuid, ${id}::uuid, ${input.newParentId}::uuid, ${D}::date, ${newEnd}::date)`;
      }
      await tx.$executeRaw`
        UPDATE app.org_units SET updated_at = now(), version = version + 1
         WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid`;
      const after = toDto(await this.loadRow(tx, ctx, id, D, false));
      await this.rt.audit(
        tx,
        ctx,
        'org.unit.move',
        'org_unit',
        id,
        auditState(before),
        auditState(after),
      );
      await this.rt.emit(tx, ctx, 'org_unit', id, 'org.unit.changed', {
        orgUnitId: id,
        change: 'MOVED',
        effectiveFrom: D,
      });
      return after;
    });
  }

  async get(ctx: TenantContext, id: string, asOf?: string): Promise<OrgUnitDto> {
    assertUuid('id', id);
    const date = this.asOf(asOf);
    return this.rt.read(ctx, async (tx) => toDto(await this.loadRow(tx, ctx, id, date, false)));
  }

  async list(
    ctx: TenantContext,
    filter: { kind?: UnitKind; legalEntityId?: string; asOf?: string } & PageRequest = {},
  ): Promise<Page<OrgUnitDto>> {
    const { limit, cursor } = this.rt.page(filter);
    const v = new Violations();
    if (filter.kind !== undefined && filter.kind !== 'DEPARTMENT' && filter.kind !== 'TEAM')
      v.add('kind', 'invalid', 'must be DEPARTMENT or TEAM');
    if (filter.legalEntityId !== undefined) v.uuid('legalEntityId', filter.legalEntityId);
    v.throwIfAny();
    const date = this.asOf(filter.asOf);
    const onlyActive = filter.asOf !== undefined;
    return this.rt.read(ctx, async (tx) => {
      const rows = await tx.$queryRaw<Row[]>`
        SELECT u.id::text, u.legal_entity_id::text, u.kind, u.code, u.name, u.head_person_id::text,
               (SELECT p.parent_id::text FROM app.org_unit_parents p
                 WHERE p.tenant_id = u.tenant_id AND p.child_id = u.id AND p.effective_from <= ${date}::date
                   AND (p.effective_to IS NULL OR p.effective_to > ${date}::date)) AS parent_id,
               u.effective_from::text, u.effective_to::text, u.custom_fields, u.version::int AS version,
               to_char(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
               to_char(u.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
          FROM app.org_units u
         WHERE u.tenant_id = ${ctx.tenantId}::uuid
           AND (${cursor}::uuid IS NULL OR u.id > ${cursor}::uuid)
           AND (${filter.kind ?? null}::text IS NULL OR u.kind = ${filter.kind ?? null}::text)
           AND (${filter.legalEntityId ?? null}::uuid IS NULL OR u.legal_entity_id = ${filter.legalEntityId ?? null}::uuid)
           AND (NOT ${onlyActive}::boolean OR (u.effective_from <= ${date}::date AND (u.effective_to IS NULL OR u.effective_to > ${date}::date)))
         ORDER BY u.id LIMIT ${limit + 1}`;
      return this.rt.toPage(rows.map(toDto), limit);
    });
  }

  /** API-025: the hierarchy as of a date. `depth` counts levels (root = 1), max 10. */
  async tree(
    ctx: TenantContext,
    q: { asOf?: string; rootId?: string; depth?: number } = {},
  ): Promise<OrgTreeNode[]> {
    const v = new Violations();
    if (q.rootId !== undefined) v.uuid('rootId', q.rootId);
    const depth = q.depth ?? MAX_TREE_DEPTH;
    if (!Number.isInteger(depth) || depth < 1 || depth > MAX_TREE_DEPTH)
      v.add('depth', 'invalid', `must be an integer 1..${String(MAX_TREE_DEPTH)}`);
    v.throwIfAny();
    const date = this.asOf(q.asOf);
    const rootId = q.rootId ?? null;
    return this.rt.read(ctx, async (tx) => {
      const rows = await tx.$queryRaw<
        {
          id: string;
          legal_entity_id: string;
          kind: UnitKind;
          code: string;
          name: string;
          head_person_id: string | null;
          parent_id: string | null;
        }[]
      >`
        WITH RECURSIVE au AS (
          SELECT id, legal_entity_id, kind, code, name, head_person_id FROM app.org_units
           WHERE tenant_id = ${ctx.tenantId}::uuid AND effective_from <= ${date}::date
             AND (effective_to IS NULL OR effective_to > ${date}::date)
        ), ed AS (
          SELECT child_id, parent_id FROM app.org_unit_parents
           WHERE tenant_id = ${ctx.tenantId}::uuid AND effective_from <= ${date}::date
             AND (effective_to IS NULL OR effective_to > ${date}::date)
        ), walk AS (
          SELECT u.id, e.parent_id, 1 AS level
            FROM au u LEFT JOIN ed e ON e.child_id = u.id
           WHERE (${rootId}::uuid IS NULL AND e.parent_id IS NULL) OR u.id = ${rootId}::uuid
          UNION ALL
          SELECT c.id, e.parent_id, w.level + 1
            FROM walk w JOIN ed e ON e.parent_id = w.id JOIN au c ON c.id = e.child_id
           WHERE w.level < ${depth}
        )
        SELECT au.id::text, au.legal_entity_id::text, au.kind, au.code, au.name, au.head_person_id::text,
               w.parent_id::text AS parent_id
          FROM walk w JOIN au ON au.id = w.id
         ORDER BY au.code, au.id`;
      const nodes = new Map<string, OrgTreeNode>();
      for (const r of rows)
        nodes.set(r.id, {
          id: r.id,
          legalEntityId: r.legal_entity_id,
          kind: r.kind,
          code: r.code,
          name: r.name,
          headPersonId: r.head_person_id,
          parentId: r.parent_id,
          children: [],
        });
      const roots: OrgTreeNode[] = [];
      for (const r of rows) {
        const node = nodes.get(r.id) as OrgTreeNode;
        const parent = r.parent_id !== null && r.id !== rootId ? nodes.get(r.parent_id) : undefined;
        if (parent) parent.children.push(node);
        else roots.push(node);
      }
      return roots;
    });
  }

  /** Unit ids from `unitId` upwards (self first) as of a date: authz `ORG_UNIT:{id}` scope containment. */
  async ancestorsOf(ctx: TenantContext, unitId: string, asOf?: string): Promise<string[]> {
    assertUuid('unitId', unitId);
    const date = this.asOf(asOf);
    return this.rt.read(ctx, async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        WITH RECURSIVE anc(id, depth) AS (
          SELECT ${unitId}::uuid, 0
          UNION
          SELECT p.parent_id, a.depth + 1 FROM anc a JOIN app.org_unit_parents p
            ON p.tenant_id = ${ctx.tenantId}::uuid AND p.child_id = a.id AND p.effective_from <= ${date}::date
           AND (p.effective_to IS NULL OR p.effective_to > ${date}::date)
           WHERE a.depth < ${WALK_LIMIT}
        ) SELECT id::text FROM anc ORDER BY depth`;
      return rows.map((r) => r.id);
    });
  }

  /** Unit ids from `unitId` downwards (self included) as of a date: subtree of an `ORG_UNIT:{id}` scope. */
  async descendantsOf(ctx: TenantContext, unitId: string, asOf?: string): Promise<string[]> {
    assertUuid('unitId', unitId);
    const date = this.asOf(asOf);
    return this.rt.read(ctx, async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        WITH RECURSIVE sub(id, depth) AS (
          SELECT ${unitId}::uuid, 0
          UNION
          SELECT p.child_id, s.depth + 1 FROM sub s JOIN app.org_unit_parents p
            ON p.tenant_id = ${ctx.tenantId}::uuid AND p.parent_id = s.id AND p.effective_from <= ${date}::date
           AND (p.effective_to IS NULL OR p.effective_to > ${date}::date)
           WHERE s.depth < ${WALK_LIMIT}
        ) SELECT id::text FROM sub ORDER BY depth, id`;
      return rows.map((r) => r.id);
    });
  }

  // ---- internals -------------------------------------------------------------------------------

  private asOf(v: string | undefined): string {
    if (v === undefined) return this.rt.today();
    if (!isIsoDate(v))
      throw new ProblemError('VALIDATION_FAILED', {
        errors: [{ path: 'asOf', code: 'invalid', message: 'must be an ISO date YYYY-MM-DD' }],
      });
    return v;
  }

  private async lockTenantOrg(tx: OrgTx, ctx: TenantContext): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.tenantId}::text || ':org'))`;
  }

  private assertParentUsable(childKind: UnitKind, parent: Row, date: string): void {
    if (!activeAt({ effectiveFrom: parent.effective_from, effectiveTo: parent.effective_to }, date))
      throw invariant('parent unit is not active on the effective date');
    if (parent.effective_to !== null) throw invariant('parent unit is scheduled to close');
    if (!parentKindAllowed(childKind, parent.kind))
      throw invariant('a department can only sit under a department');
  }

  private async edges(tx: OrgTx, ctx: TenantContext, id: string): Promise<EdgeRow[]> {
    return tx.$queryRaw<EdgeRow[]>`
      SELECT parent_id::text, effective_from::text, effective_to::text FROM app.org_unit_parents
       WHERE tenant_id = ${ctx.tenantId}::uuid AND child_id = ${id}::uuid ORDER BY effective_from`;
  }

  /** The move date plus every later hierarchy change date inside the new edge's validity window. */
  private async checkDates(
    tx: OrgTx,
    ctx: TenantContext,
    from: string,
    to: string | null,
  ): Promise<string[]> {
    const later = await tx.$queryRaw<{ d: string }[]>`
      SELECT DISTINCT d::text AS d FROM (
        SELECT effective_from AS d FROM app.org_unit_parents WHERE tenant_id = ${ctx.tenantId}::uuid
        UNION SELECT effective_to FROM app.org_unit_parents WHERE tenant_id = ${ctx.tenantId}::uuid
      ) x
       WHERE d > ${from}::date AND (${to}::date IS NULL OR d < ${to}::date) ORDER BY 1`;
    return [from, ...later.map((r) => r.d)];
  }

  /** True when `target` is `start` or one of its ancestors on `date`. */
  private async reaches(
    tx: OrgTx,
    ctx: TenantContext,
    start: string,
    target: string,
    date: string,
  ): Promise<boolean> {
    const r = await tx.$queryRaw<{ n: number }[]>`
      WITH RECURSIVE anc(id, depth) AS (
        SELECT ${start}::uuid, 0
        UNION
        SELECT p.parent_id, a.depth + 1 FROM anc a JOIN app.org_unit_parents p
          ON p.tenant_id = ${ctx.tenantId}::uuid AND p.child_id = a.id AND p.effective_from <= ${date}::date
         AND (p.effective_to IS NULL OR p.effective_to > ${date}::date)
         WHERE a.depth < ${WALK_LIMIT}
      ) SELECT count(*)::int AS n FROM anc WHERE id = ${target}::uuid`;
    return (r[0]?.n ?? 0) > 0;
  }

  private async loadRow(
    tx: OrgTx,
    ctx: TenantContext,
    id: string,
    asOf: string,
    lock: boolean,
    label = 'Org unit',
  ): Promise<Row> {
    if (lock)
      await tx.$queryRaw`
        SELECT 1 FROM app.org_units WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const found = await tx.$queryRaw<Row[]>`
      SELECT u.id::text, u.legal_entity_id::text, u.kind, u.code, u.name, u.head_person_id::text,
             (SELECT p.parent_id::text FROM app.org_unit_parents p
               WHERE p.tenant_id = u.tenant_id AND p.child_id = u.id AND p.effective_from <= ${asOf}::date
                 AND (p.effective_to IS NULL OR p.effective_to > ${asOf}::date)) AS parent_id,
             u.effective_from::text, u.effective_to::text, u.custom_fields, u.version::int AS version,
             to_char(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
             to_char(u.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
        FROM app.org_units u
       WHERE u.tenant_id = ${ctx.tenantId}::uuid AND u.id = ${id}::uuid`;
    const row = found[0];
    if (!row) throw notFound(label);
    return row;
  }
}
