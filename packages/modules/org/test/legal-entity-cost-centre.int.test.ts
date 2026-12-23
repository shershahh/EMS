// Integration (needs Docker): legal entities (API-020/021, EVT-009, DB-031) and cost centres (API-028,
// EVT-012, DB-035) against real PostgreSQL 16 with all migrations, as the runtime role app_rw under RLS.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TODAY, codeOf, startOrgStack, type OrgStack } from './support/stack.js';

describe('legal entities + cost centres (real SQL)', () => {
  let s: OrgStack;
  beforeAll(async () => {
    s = await startOrgStack();
  }, 180_000);
  afterAll(async () => {
    await s?.stop();
  });

  const le = (code: string, extra: object = {}) => ({
    code,
    legalName: `Legal ${code}`,
    effectiveFrom: '2026-01-01',
    ...extra,
  });

  describe('legal entities', () => {
    it('create: defaults, DTO shape, audit, EVT-009 outbox row in the same transaction', async () => {
      const ctx = s.ctx();
      const before = s.audits.length;
      const dto = await s.facade.createLegalEntity(
        ctx,
        le('ACME', { pan: 'ABCDE1234F', gstin: '29ABCDE1234F1Z5', registeredStateCode: 'KA' }),
      );
      expect(dto).toMatchObject({
        code: 'ACME',
        legalName: 'Legal ACME',
        pan: 'ABCDE1234F',
        gstin: '29ABCDE1234F1Z5',
        fiscalYearStartMonth: 4,
        registeredStateCode: 'KA',
        effectiveFrom: '2026-01-01',
        effectiveTo: null,
        customFields: {},
        version: 1,
      });
      expect(dto.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
      expect(await s.facade.getLegalEntity(ctx, dto.id)).toEqual(dto);

      const ev = await s.outbox(ctx.tenantId, dto.id);
      expect(ev).toHaveLength(1);
      expect(ev[0]).toMatchObject({
        aggregate_type: 'legal_entity',
        event_type: 'org.legal_entity.changed',
        event_version: 1,
        correlation_id: ctx.correlationId,
        payload: { legalEntityId: dto.id, change: 'CREATED', fields: [] },
      });
      const a = s.audits.slice(before);
      expect(a).toHaveLength(1);
      expect(a[0]!.entry).toMatchObject({
        action: 'org.legal_entity.create',
        resourceType: 'legal_entity',
        resourceId: dto.id,
        sourceChannel: 'API',
      });
      // audit state never includes volatile timestamps
      expect(JSON.stringify((a[0]!.entry as { after: object }).after)).not.toContain('createdAt');
    });

    it('duplicate code in the same tenant -> CONFLICT_DUPLICATE and nothing is half-written', async () => {
      const ctx = s.ctx();
      await s.facade.createLegalEntity(ctx, le('DUP'));
      const outboxBefore = (await s.outbox(ctx.tenantId)).length;
      const auditBefore = s.audits.length;
      expect(await codeOf(s.facade.createLegalEntity(ctx, le('DUP')))).toBe('CONFLICT_DUPLICATE');
      expect((await s.outbox(ctx.tenantId)).length).toBe(outboxBefore);
      expect(s.audits.length).toBe(auditBefore);
    });

    it('the same code is allowed in another tenant (uniqueness is per tenant)', async () => {
      await s.facade.createLegalEntity(s.ctx(), le('SHARED'));
      await expect(s.facade.createLegalEntity(s.ctx(), le('SHARED'))).resolves.toMatchObject({
        code: 'SHARED',
      });
    });

    it('update: merge-patch, version bump, changed-field list, null clears, stale version -> 412', async () => {
      const ctx = s.ctx();
      const e = await s.facade.createLegalEntity(ctx, le('UPD', { pan: 'ABCDE1234F' }));
      const u = await s.facade.updateLegalEntity(
        ctx,
        e.id,
        { legalName: 'Renamed', pan: null, fiscalYearStartMonth: 1, customFields: { k: 'v' } },
        1,
      );
      expect(u).toMatchObject({
        legalName: 'Renamed',
        pan: null,
        fiscalYearStartMonth: 1,
        customFields: { k: 'v' },
        version: 2,
        code: 'UPD',
      });
      const ev = await s.outbox(ctx.tenantId, e.id);
      expect(ev.map((x) => x.payload.change)).toEqual(['CREATED', 'UPDATED']);
      expect([...(ev[1]!.payload.fields as string[])].sort()).toEqual(
        ['customFields', 'fiscalYearStartMonth', 'legalName', 'pan'].sort(),
      );
      expect(ev.map((x) => x.seq)).toEqual(['1', '2']);
      // stale
      expect(await codeOf(s.facade.updateLegalEntity(ctx, e.id, { legalName: 'x' }, 1))).toBe(
        'CONFLICT_VERSION_MISMATCH',
      );
      expect((await s.facade.getLegalEntity(ctx, e.id)).version).toBe(2);
    });

    it('update with an unchanged value does not list it in fields[]', async () => {
      const ctx = s.ctx();
      const e = await s.facade.createLegalEntity(ctx, le('NOCHG'));
      await s.facade.updateLegalEntity(
        ctx,
        e.id,
        { legalName: e.legalName, registeredStateCode: 'MH' },
        1,
      );
      const ev = await s.outbox(ctx.tenantId, e.id);
      expect(ev[1]!.payload.fields).toEqual(['registeredStateCode']);
    });

    it('close via effectiveTo emits CLOSED; effectiveTo <= effectiveFrom is rejected', async () => {
      const ctx = s.ctx();
      const e = await s.facade.createLegalEntity(ctx, le('CLS'));
      expect(
        await codeOf(s.facade.updateLegalEntity(ctx, e.id, { effectiveTo: '2026-01-01' }, 1)),
      ).toBe('VALIDATION_FAILED');
      const closed = await s.facade.updateLegalEntity(ctx, e.id, { effectiveTo: '2026-03-01' }, 1);
      expect(closed.effectiveTo).toBe('2026-03-01');
      const ev = await s.outbox(ctx.tenantId, e.id);
      expect(ev.at(-1)!.payload.change).toBe('CLOSED');
    });

    it('unknown id -> NOT_FOUND_RESOURCE; malformed id -> VALIDATION_FAILED', async () => {
      const ctx = s.ctx();
      expect(
        await codeOf(s.facade.getLegalEntity(ctx, '00000000-0000-7000-8000-00000000dead')),
      ).toBe('NOT_FOUND_RESOURCE');
      expect(
        await codeOf(
          s.facade.updateLegalEntity(
            ctx,
            '00000000-0000-7000-8000-00000000dead',
            { legalName: 'x' },
            1,
          ),
        ),
      ).toBe('NOT_FOUND_RESOURCE');
      expect(await codeOf(s.facade.getLegalEntity(ctx, 'abc'))).toBe('VALIDATION_FAILED');
    });

    it('list: code filter, ACTIVE/CLOSED status as of today, keyset paging by id', async () => {
      const ctx = s.ctx();
      const ids: string[] = [];
      for (const c of ['L1', 'L2', 'L3', 'L4', 'L5'])
        ids.push((await s.facade.createLegalEntity(ctx, le(c))).id);
      const p1 = await s.facade.listLegalEntities(ctx, { limit: 2 });
      expect(p1.items.map((x) => x.code)).toEqual(['L1', 'L2']);
      expect(p1.nextCursor).toBe(p1.items[1]!.id);
      const p2 = await s.facade.listLegalEntities(ctx, { limit: 2, cursor: p1.nextCursor! });
      expect(p2.items.map((x) => x.code)).toEqual(['L3', 'L4']);
      const p3 = await s.facade.listLegalEntities(ctx, { limit: 2, cursor: p2.nextCursor! });
      expect(p3.items.map((x) => x.code)).toEqual(['L5']);
      expect(p3.nextCursor).toBeNull();

      expect(
        (await s.facade.listLegalEntities(ctx, { code: 'L3' })).items.map((x) => x.id),
      ).toEqual([ids[2]]);

      // L2 closed in the past (before TODAY=2026-06-15), L3 closes in the future
      await s.facade.updateLegalEntity(ctx, ids[1]!, { effectiveTo: '2026-02-01' }, 1);
      await s.facade.updateLegalEntity(ctx, ids[2]!, { effectiveTo: '2026-12-01' }, 1);
      const closed = await s.facade.listLegalEntities(ctx, { status: 'CLOSED' });
      expect(closed.items.map((x) => x.code)).toEqual(['L2']);
      const active = await s.facade.listLegalEntities(ctx, { status: 'ACTIVE' });
      expect(active.items.map((x) => x.code)).toEqual(['L1', 'L3', 'L4', 'L5']);
      expect(TODAY).toBe('2026-06-15');
    });

    it('custom_fields over the 8 KiB DB CHECK is rejected at the domain boundary', async () => {
      const ctx = s.ctx();
      expect(
        await codeOf(
          s.facade.createLegalEntity(ctx, le('BIG', { customFields: { k: 'x'.repeat(9000) } })),
        ),
      ).toBe('VALIDATION_FAILED');
    });
  });

  describe('cost centres', () => {
    it('create/get/update/close with EVT-012 events and optimistic versioning', async () => {
      const ctx = s.ctx();
      const e = await s.facade.createLegalEntity(ctx, le('CCE'));
      const cc = await s.facade.createCostCentre(ctx, {
        legalEntityId: e.id,
        code: 'CC1',
        name: 'Ops',
        effectiveFrom: '2026-01-01',
      });
      expect(cc).toMatchObject({
        code: 'CC1',
        name: 'Ops',
        legalEntityId: e.id,
        effectiveTo: null,
        version: 1,
      });
      expect(await s.facade.getCostCentre(ctx, cc.id)).toEqual(cc);

      const renamed = await s.facade.updateCostCentre(ctx, cc.id, { name: 'Operations' }, 1);
      expect(renamed).toMatchObject({ name: 'Operations', version: 2 });
      expect(await codeOf(s.facade.updateCostCentre(ctx, cc.id, { name: 'x' }, 1))).toBe(
        'CONFLICT_VERSION_MISMATCH',
      );
      expect(
        await codeOf(s.facade.updateCostCentre(ctx, cc.id, { effectiveTo: '2026-01-01' }, 2)),
      ).toBe('VALIDATION_FAILED');
      const closed = await s.facade.updateCostCentre(ctx, cc.id, { effectiveTo: '2026-09-01' }, 2);
      expect(closed).toMatchObject({ effectiveTo: '2026-09-01', version: 3 });
      const ev = await s.outbox(ctx.tenantId, cc.id);
      expect(ev.map((x) => x.payload.change)).toEqual(['CREATED', 'UPDATED', 'CLOSED']);
      expect(
        ev.every((x) => x.event_type === 'org.cost_centre.changed' && x.event_version === 1),
      ).toBe(true);
      expect(ev[0]!.payload).toEqual({ costCentreId: cc.id, change: 'CREATED' });
      const actions = s.audits
        .filter((a) => a.entry.resourceId === cc.id)
        .map((a) => a.entry.action);
      expect(actions).toEqual([
        'org.cost_centre.create',
        'org.cost_centre.update',
        'org.cost_centre.update',
      ]);
    });

    it('unknown legal entity (composite FK) -> NOT_FOUND_RESOURCE, no outbox row', async () => {
      const ctx = s.ctx();
      expect(
        await codeOf(
          s.facade.createCostCentre(ctx, {
            legalEntityId: '00000000-0000-7000-8000-00000000beef',
            code: 'X',
            name: 'x',
            effectiveFrom: '2026-01-01',
          }),
        ),
      ).toBe('NOT_FOUND_RESOURCE');
      expect(await s.outbox(ctx.tenantId)).toHaveLength(0);
    });

    it('a legal entity of ANOTHER tenant cannot be referenced (composite FK is tenant-bound)', async () => {
      const other = s.ctx();
      const foreign = await s.facade.createLegalEntity(other, le('FOREIGN'));
      expect(
        await codeOf(
          s.facade.createCostCentre(s.ctx(), {
            legalEntityId: foreign.id,
            code: 'X',
            name: 'x',
            effectiveFrom: '2026-01-01',
          }),
        ),
      ).toBe('NOT_FOUND_RESOURCE');
    });

    it('duplicate code -> CONFLICT_DUPLICATE; list filters by legal entity and pages', async () => {
      const ctx = s.ctx();
      const e1 = await s.facade.createLegalEntity(ctx, le('E1'));
      const e2 = await s.facade.createLegalEntity(ctx, le('E2'));
      const mk = (legalEntityId: string, code: string) =>
        s.facade.createCostCentre(ctx, {
          legalEntityId,
          code,
          name: code,
          effectiveFrom: '2026-01-01',
        });
      await mk(e1.id, 'A');
      await mk(e1.id, 'B');
      await mk(e2.id, 'C');
      expect(await codeOf(mk(e2.id, 'A'))).toBe('CONFLICT_DUPLICATE');
      expect(
        (await s.facade.listCostCentres(ctx, { legalEntityId: e1.id })).items.map((x) => x.code),
      ).toEqual(['A', 'B']);
      const p = await s.facade.listCostCentres(ctx, { limit: 2 });
      expect(p.items).toHaveLength(2);
      expect(p.nextCursor).not.toBeNull();
      const p2 = await s.facade.listCostCentres(ctx, { limit: 2, cursor: p.nextCursor! });
      expect(p2.items.map((x) => x.code)).toEqual(['C']);
      expect(p2.nextCursor).toBeNull();
    });
  });
});
