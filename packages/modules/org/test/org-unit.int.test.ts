// Integration (needs Docker): org units + hierarchy (API-022..025, EVT-010, DB-032/033) on real PostgreSQL:
// effective-dated parent edges, cycle detection (immediate, future-dated, concurrent under the tenant
// advisory lock), close rules, as-of reads/tree, scope helpers (ancestors/descendants).
import type { TenantContext } from '@ems/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { OrgUnitDto } from '../public/index.js';
import { MAX_TREE_DEPTH } from '../public/index.js';
import { codeOf, startOrgStack, type OrgStack } from './support/stack.js';

describe('org units and hierarchy (real SQL)', () => {
  let s: OrgStack;
  beforeAll(async () => {
    s = await startOrgStack();
  }, 180_000);
  afterAll(async () => {
    await s?.stop();
  });

  let n = 0;
  const fresh = async () => {
    const ctx = s.ctx();
    const le = await s.facade.createLegalEntity(ctx, {
      code: 'LE',
      legalName: 'Legal',
      effectiveFrom: '2025-01-01',
    });
    return { ctx, le: le.id };
  };
  const unit = (
    ctx: TenantContext,
    legalEntityId: string,
    code: string,
    extra: Partial<Parameters<OrgStackFacade['createUnit']>[1]> = {},
  ): Promise<OrgUnitDto> =>
    s.facade.createUnit(ctx, {
      legalEntityId,
      kind: 'DEPARTMENT',
      code: `${code}-${String((n += 1))}`.slice(0, 60),
      name: code,
      effectiveFrom: '2026-01-01',
      ...extra,
    });
  type OrgStackFacade = OrgStack['facade'];

  describe('create', () => {
    it('root unit: DTO, EVT-010 CREATED, audit', async () => {
      const { ctx, le } = await fresh();
      const before = s.audits.length;
      const u = await unit(ctx, le, 'ROOT');
      expect(u).toMatchObject({
        legalEntityId: le,
        kind: 'DEPARTMENT',
        parentId: null,
        headPersonId: null,
        effectiveFrom: '2026-01-01',
        effectiveTo: null,
        customFields: {},
        version: 1,
      });
      const ev = await s.outbox(ctx.tenantId, u.id);
      expect(ev).toHaveLength(1);
      expect(ev[0]).toMatchObject({
        aggregate_type: 'org_unit',
        event_type: 'org.unit.changed',
        event_version: 1,
        payload: { orgUnitId: u.id, change: 'CREATED', effectiveFrom: '2026-01-01' },
      });
      const a = s.audits.slice(before);
      expect(a.map((x) => x.entry.action)).toEqual(['org.unit.create']);
    });

    it('child under a parent: parentId resolves as of the effective date', async () => {
      const { ctx, le } = await fresh();
      const p = await unit(ctx, le, 'P');
      const c = await unit(ctx, le, 'C', { parentId: p.id });
      expect(c.parentId).toBe(p.id);
      expect((await s.facade.getUnit(ctx, c.id)).parentId).toBe(p.id);
      // before the edge existed -> no parent
      expect((await s.facade.getUnit(ctx, c.id, '2025-12-31')).parentId).toBeNull();
    });

    it('kind rule: department under a team is rejected; team under a team / department is allowed', async () => {
      const { ctx, le } = await fresh();
      const dept = await unit(ctx, le, 'D');
      const team = await unit(ctx, le, 'T', { kind: 'TEAM', parentId: dept.id });
      const sub = await unit(ctx, le, 'T2', { kind: 'TEAM', parentId: team.id });
      expect(sub.parentId).toBe(team.id);
      expect(await codeOf(unit(ctx, le, 'D2', { parentId: team.id }))).toBe(
        'DOMAIN_INVARIANT_VIOLATED',
      );
    });

    it('missing parent / legal entity / head person -> NOT_FOUND_RESOURCE; rows are not left behind', async () => {
      const { ctx, le } = await fresh();
      const ghost = '00000000-0000-7000-8000-00000000f00d';
      expect(await codeOf(unit(ctx, le, 'X', { parentId: ghost }))).toBe('NOT_FOUND_RESOURCE');
      expect(await codeOf(unit(ctx, ghost, 'X'))).toBe('NOT_FOUND_RESOURCE');
      expect(await codeOf(unit(ctx, le, 'X', { headPersonId: ghost }))).toBe('NOT_FOUND_RESOURCE');
      expect((await s.facade.listUnits(ctx)).items).toHaveLength(0);
      expect(await s.outbox(ctx.tenantId)).toHaveLength(1); // only the legal entity event
    });

    it('head person of the same tenant is accepted', async () => {
      const { ctx, le } = await fresh();
      const person = await s.seedPerson(ctx.tenantId);
      const u = await unit(ctx, le, 'H', { headPersonId: person });
      expect(u.headPersonId).toBe(person);
    });

    it('head person of ANOTHER tenant is rejected (tenant-bound composite FK)', async () => {
      const { ctx, le } = await fresh();
      const foreign = await s.seedPerson(s.ctx().tenantId);
      expect(await codeOf(unit(ctx, le, 'H', { headPersonId: foreign }))).toBe(
        'NOT_FOUND_RESOURCE',
      );
    });

    it('duplicate code in one tenant -> CONFLICT_DUPLICATE (atomic: no orphan edge/event)', async () => {
      const { ctx, le } = await fresh();
      const p = await unit(ctx, le, 'P');
      const mk = () =>
        s.facade.createUnit(ctx, {
          legalEntityId: le,
          kind: 'TEAM',
          code: 'SAME',
          name: 'n',
          parentId: p.id,
          effectiveFrom: '2026-01-01',
        });
      await mk();
      const events = (await s.outbox(ctx.tenantId)).length;
      expect(await codeOf(mk())).toBe('CONFLICT_DUPLICATE');
      expect((await s.outbox(ctx.tenantId)).length).toBe(events);
      expect(await s.facade.unitDescendants(ctx, p.id)).toHaveLength(2);
    });

    it('parent not yet started on the effective date is rejected', async () => {
      const { ctx, le } = await fresh();
      const p = await unit(ctx, le, 'LATE', { effectiveFrom: '2026-09-01' });
      expect(
        await codeOf(unit(ctx, le, 'C', { parentId: p.id, effectiveFrom: '2026-03-01' })),
      ).toBe('DOMAIN_INVARIANT_VIOLATED');
    });
  });

  describe('update / close', () => {
    it('rename + head + customFields: version bump, UPDATED event with effectiveFrom=today, audit before/after', async () => {
      const { ctx, le } = await fresh();
      const u = await unit(ctx, le, 'U');
      const person = await s.seedPerson(ctx.tenantId);
      const before = s.audits.length;
      const r = await s.facade.updateUnit(
        ctx,
        u.id,
        { name: 'Renamed', headPersonId: person, customFields: { a: 1 } },
        1,
      );
      expect(r).toMatchObject({
        name: 'Renamed',
        headPersonId: person,
        customFields: { a: 1 },
        version: 2,
      });
      const ev = await s.outbox(ctx.tenantId, u.id);
      expect(ev.at(-1)!.payload).toEqual({
        orgUnitId: u.id,
        change: 'UPDATED',
        effectiveFrom: '2026-06-15',
      });
      const a = s.audits.slice(before);
      expect(a[0]!.entry).toMatchObject({
        action: 'org.unit.update',
        before: { name: u.name, version: 1 },
        after: { name: 'Renamed', version: 2 },
      });
      // null clears head
      const cleared = await s.facade.updateUnit(ctx, u.id, { headPersonId: null }, 2);
      expect(cleared.headPersonId).toBeNull();
      expect(cleared.name).toBe('Renamed');
    });

    it('stale version -> CONFLICT_VERSION_MISMATCH; unknown patch field -> VALIDATION_FAILED', async () => {
      const { ctx, le } = await fresh();
      const u = await unit(ctx, le, 'U');
      await s.facade.updateUnit(ctx, u.id, { name: 'v2' }, 1);
      expect(await codeOf(s.facade.updateUnit(ctx, u.id, { name: 'v3' }, 1))).toBe(
        'CONFLICT_VERSION_MISMATCH',
      );
      expect(await codeOf(s.facade.updateUnit(ctx, u.id, { kind: 'TEAM' } as never, 2))).toBe(
        'VALIDATION_FAILED',
      );
    });

    it('close a leaf: effectiveTo set, edge closed, CLOSED event carries the close date; second close -> 409', async () => {
      const { ctx, le } = await fresh();
      const p = await unit(ctx, le, 'P');
      const c = await unit(ctx, le, 'C', { parentId: p.id });
      const closed = await s.facade.updateUnit(ctx, c.id, { effectiveTo: '2026-08-01' }, 1);
      expect(closed.effectiveTo).toBe('2026-08-01');
      const ev = await s.outbox(ctx.tenantId, c.id);
      expect(ev.at(-1)!.payload).toEqual({
        orgUnitId: c.id,
        change: 'CLOSED',
        effectiveFrom: '2026-08-01',
      });
      expect(
        s.audits.some((a) => a.entry.action === 'org.unit.close' && a.entry.resourceId === c.id),
      ).toBe(true);
      // edge was end-dated at the close date: child no longer under parent from then on
      expect(await s.facade.unitDescendants(ctx, p.id, '2026-07-31')).toContain(c.id);
      expect(await s.facade.unitDescendants(ctx, p.id, '2026-08-01')).not.toContain(c.id);
      expect(await codeOf(s.facade.updateUnit(ctx, c.id, { effectiveTo: '2026-09-01' }, 2))).toBe(
        'CONFLICT_STATE',
      );
    });

    it('close blocked while children remain open on the close date; allowed once they are closed', async () => {
      const { ctx, le } = await fresh();
      const p = await unit(ctx, le, 'P');
      const c = await unit(ctx, le, 'C', { parentId: p.id });
      expect(await codeOf(s.facade.updateUnit(ctx, p.id, { effectiveTo: '2026-08-01' }, 1))).toBe(
        'DOMAIN_INVARIANT_VIOLATED',
      );
      // unchanged after the failed attempt
      expect((await s.facade.getUnit(ctx, p.id)).version).toBe(1);
      await s.facade.updateUnit(ctx, c.id, { effectiveTo: '2026-07-01' }, 1);
      const closed = await s.facade.updateUnit(ctx, p.id, { effectiveTo: '2026-08-01' }, 1);
      expect(closed.effectiveTo).toBe('2026-08-01');
    });

    it('close blocked until a child is moved away', async () => {
      const { ctx, le } = await fresh();
      const p = await unit(ctx, le, 'P');
      const q = await unit(ctx, le, 'Q');
      const c = await unit(ctx, le, 'C', { parentId: p.id });
      expect(await codeOf(s.facade.updateUnit(ctx, p.id, { effectiveTo: '2026-08-01' }, 1))).toBe(
        'DOMAIN_INVARIANT_VIOLATED',
      );
      await s.facade.moveUnit(ctx, c.id, { newParentId: q.id, effectiveFrom: '2026-07-01' });
      await expect(
        s.facade.updateUnit(ctx, p.id, { effectiveTo: '2026-08-01' }, 1),
      ).resolves.toMatchObject({
        effectiveTo: '2026-08-01',
      });
    });

    it('close date must be after the unit start and after the last parent change', async () => {
      const { ctx, le } = await fresh();
      const p = await unit(ctx, le, 'P');
      const q = await unit(ctx, le, 'Q');
      const c = await unit(ctx, le, 'C', { parentId: p.id });
      expect(await codeOf(s.facade.updateUnit(ctx, c.id, { effectiveTo: '2026-01-01' }, 1))).toBe(
        'DOMAIN_INVARIANT_VIOLATED',
      );
      await s.facade.moveUnit(ctx, c.id, { newParentId: q.id, effectiveFrom: '2026-05-01' });
      expect(await codeOf(s.facade.updateUnit(ctx, c.id, { effectiveTo: '2026-05-01' }, 2))).toBe(
        'DOMAIN_INVARIANT_VIOLATED',
      );
      await expect(
        s.facade.updateUnit(ctx, c.id, { effectiveTo: '2026-05-02' }, 2),
      ).resolves.toMatchObject({
        effectiveTo: '2026-05-02',
      });
    });
  });

  describe('move', () => {
    it('re-parent: version bump, MOVED event, as-of history preserved, edge periods contiguous', async () => {
      const { ctx, le } = await fresh();
      const a = await unit(ctx, le, 'A');
      const b = await unit(ctx, le, 'B');
      const c = await unit(ctx, le, 'C', { parentId: a.id });
      const before = s.audits.length;
      const moved = await s.facade.moveUnit(
        ctx,
        c.id,
        { newParentId: b.id, effectiveFrom: '2026-04-01' },
        1,
      );
      expect(moved.version).toBe(2);
      expect(moved.parentId).toBe(b.id);
      expect((await s.facade.getUnit(ctx, c.id, '2026-03-31')).parentId).toBe(a.id);
      expect((await s.facade.getUnit(ctx, c.id, '2026-04-01')).parentId).toBe(b.id);
      expect((await s.facade.getUnit(ctx, c.id)).parentId).toBe(b.id);
      const ev = await s.outbox(ctx.tenantId, c.id);
      expect(ev.at(-1)!.payload).toEqual({
        orgUnitId: c.id,
        change: 'MOVED',
        effectiveFrom: '2026-04-01',
      });
      expect(s.audits.slice(before).map((x) => x.entry.action)).toEqual(['org.unit.move']);
      const edges = await s.asTenant(
        ctx.tenantId,
        async (cl) =>
          (
            await cl.query<{ parent_id: string; f: string; t: string | null }>(
              `SELECT parent_id::text, effective_from::text AS f, effective_to::text AS t
               FROM app.org_unit_parents WHERE child_id = $1 ORDER BY effective_from`,
              [c.id],
            )
          ).rows,
      );
      expect(edges).toEqual([
        { parent_id: a.id, f: '2026-01-01', t: '2026-04-01' },
        { parent_id: b.id, f: '2026-04-01', t: null },
      ]);
    });

    it('move of an unparented unit creates its first edge', async () => {
      const { ctx, le } = await fresh();
      const a = await unit(ctx, le, 'A');
      const b = await unit(ctx, le, 'B');
      const r = await s.facade.moveUnit(ctx, b.id, {
        newParentId: a.id,
        effectiveFrom: '2026-03-01',
      });
      expect(r.parentId).toBe(a.id);
      expect((await s.facade.getUnit(ctx, b.id, '2026-02-28')).parentId).toBeNull();
    });

    it('a move dated in the middle of a later edge inserts before it and keeps history gap-free', async () => {
      const { ctx, le } = await fresh();
      const a = await unit(ctx, le, 'A');
      const b = await unit(ctx, le, 'B');
      const d = await unit(ctx, le, 'D');
      const c = await unit(ctx, le, 'C', { parentId: a.id });
      await s.facade.moveUnit(ctx, c.id, { newParentId: b.id, effectiveFrom: '2026-09-01' }); // future
      // now insert a move at 2026-05-01 under D: edges a [01-01,05-01) d [05-01,09-01)? covering edge is a
      await s.facade.moveUnit(ctx, c.id, { newParentId: d.id, effectiveFrom: '2026-05-01' });
      expect((await s.facade.getUnit(ctx, c.id, '2026-04-30')).parentId).toBe(a.id);
      expect((await s.facade.getUnit(ctx, c.id, '2026-05-01')).parentId).toBe(d.id);
      expect((await s.facade.getUnit(ctx, c.id, '2026-09-01')).parentId).toBe(b.id);
    });

    it('same-day re-move rewrites the edge that starts on that day (no duplicate PK)', async () => {
      const { ctx, le } = await fresh();
      const a = await unit(ctx, le, 'A');
      const b = await unit(ctx, le, 'B');
      const c = await unit(ctx, le, 'C', { parentId: a.id });
      await s.facade.moveUnit(ctx, c.id, { newParentId: b.id, effectiveFrom: '2026-04-01' });
      const x = await unit(ctx, le, 'X');
      const r = await s.facade.moveUnit(ctx, c.id, {
        newParentId: x.id,
        effectiveFrom: '2026-04-01',
      });
      expect(r.parentId).toBe(x.id);
      expect((await s.facade.getUnit(ctx, c.id, '2026-03-31')).parentId).toBe(a.id);
    });

    it('rules: same parent, self, before unit start, closed unit, kind, missing target, stale version', async () => {
      const { ctx, le } = await fresh();
      const a = await unit(ctx, le, 'A');
      const t = await unit(ctx, le, 'T', { kind: 'TEAM', parentId: a.id });
      const d = await unit(ctx, le, 'D');
      expect(
        await codeOf(
          s.facade.moveUnit(ctx, t.id, { newParentId: a.id, effectiveFrom: '2026-04-01' }),
        ),
      ).toBe('DOMAIN_INVARIANT_VIOLATED');
      expect(
        await codeOf(
          s.facade.moveUnit(ctx, a.id, { newParentId: a.id, effectiveFrom: '2026-04-01' }),
        ),
      ).toBe('DOMAIN_ORG_CYCLE');
      expect(
        await codeOf(
          s.facade.moveUnit(ctx, d.id, { newParentId: a.id, effectiveFrom: '2025-12-31' }),
        ),
      ).toBe('DOMAIN_INVARIANT_VIOLATED');
      expect(
        await codeOf(
          s.facade.moveUnit(ctx, d.id, { newParentId: t.id, effectiveFrom: '2026-04-01' }),
        ),
      ).toBe('DOMAIN_INVARIANT_VIOLATED'); // department under a team
      expect(
        await codeOf(
          s.facade.moveUnit(ctx, d.id, {
            newParentId: '00000000-0000-7000-8000-00000000f00d',
            effectiveFrom: '2026-04-01',
          }),
        ),
      ).toBe('NOT_FOUND_RESOURCE');
      expect(
        await codeOf(
          s.facade.moveUnit(ctx, d.id, { newParentId: a.id, effectiveFrom: '2026-04-01' }, 9),
        ),
      ).toBe('CONFLICT_VERSION_MISMATCH');
      await s.facade.updateUnit(ctx, d.id, { effectiveTo: '2026-03-01' }, 1);
      const other = await unit(ctx, le, 'O');
      expect(
        await codeOf(
          s.facade.moveUnit(ctx, d.id, { newParentId: other.id, effectiveFrom: '2026-04-01' }),
        ),
      ).toBe('DOMAIN_INVARIANT_VIOLATED');
    });

    it('move target scheduled to close is rejected', async () => {
      const { ctx, le } = await fresh();
      const a = await unit(ctx, le, 'A');
      const closing = await unit(ctx, le, 'CL');
      const x = await unit(ctx, le, 'X');
      await s.facade.updateUnit(ctx, closing.id, { effectiveTo: '2026-12-01' }, 1);
      expect(
        await codeOf(
          s.facade.moveUnit(ctx, x.id, { newParentId: closing.id, effectiveFrom: '2026-04-01' }),
        ),
      ).toBe('DOMAIN_INVARIANT_VIOLATED');
      expect(a.id).toBeTruthy();
    });
  });

  describe('cycle detection (TEST-012)', () => {
    it('direct and transitive cycles are rejected as DOMAIN_ORG_CYCLE; hierarchy is unchanged', async () => {
      const { ctx, le } = await fresh();
      const a = await unit(ctx, le, 'A');
      const b = await unit(ctx, le, 'B', { parentId: a.id });
      const c = await unit(ctx, le, 'C', { parentId: b.id });
      // A under B (direct), A under C (transitive)
      expect(
        await codeOf(
          s.facade.moveUnit(ctx, a.id, { newParentId: b.id, effectiveFrom: '2026-04-01' }),
        ),
      ).toBe('DOMAIN_ORG_CYCLE');
      expect(
        await codeOf(
          s.facade.moveUnit(ctx, a.id, { newParentId: c.id, effectiveFrom: '2026-04-01' }),
        ),
      ).toBe('DOMAIN_ORG_CYCLE');
      expect((await s.facade.getUnit(ctx, a.id)).parentId).toBeNull();
      expect((await s.facade.getUnit(ctx, a.id)).version).toBe(1);
      expect((await s.outbox(ctx.tenantId, a.id)).map((e) => e.payload.change)).toEqual([
        'CREATED',
      ]);
    });

    it('future-dated cycle: edge that only closes a loop after a later scheduled move is rejected', async () => {
      const { ctx, le } = await fresh();
      const a = await unit(ctx, le, 'A');
      const b = await unit(ctx, le, 'B');
      await s.facade.moveUnit(ctx, a.id, { newParentId: b.id, effectiveFrom: '2027-01-01' }); // A under B from 2027
      // B under A from 2026-12-01 is fine on 2026-12-01 (A is a root then) but loops from 2027-01-01
      expect(
        await codeOf(
          s.facade.moveUnit(ctx, b.id, { newParentId: a.id, effectiveFrom: '2026-12-01' }),
        ),
      ).toBe('DOMAIN_ORG_CYCLE');
    });

    it('no false positive: the same pair is fine when the dated edges do not overlap in time', async () => {
      const { ctx, le } = await fresh();
      const a = await unit(ctx, le, 'A');
      const b = await unit(ctx, le, 'B');
      const c = await unit(ctx, le, 'C');
      await s.facade.moveUnit(ctx, b.id, { newParentId: a.id, effectiveFrom: '2026-02-01' });
      await s.facade.moveUnit(ctx, b.id, { newParentId: c.id, effectiveFrom: '2026-03-01' }); // B leaves A
      // from 2026-03-01 A is free to sit under B
      await expect(
        s.facade.moveUnit(ctx, a.id, { newParentId: b.id, effectiveFrom: '2026-03-01' }),
      ).resolves.toMatchObject({ parentId: b.id });
    });

    it('concurrent mutually-cyclic moves serialise on the tenant advisory lock: exactly one wins', async () => {
      const { ctx, le } = await fresh();
      for (let round = 0; round < 5; round += 1) {
        const a = await unit(ctx, le, `A${String(round)}`);
        const b = await unit(ctx, le, `B${String(round)}`);
        const res = await Promise.all([
          codeOf(s.facade.moveUnit(ctx, a.id, { newParentId: b.id, effectiveFrom: '2026-04-01' })),
          codeOf(s.facade.moveUnit(ctx, b.id, { newParentId: a.id, effectiveFrom: '2026-04-01' })),
        ]);
        expect(res.filter((r) => r === 'NO_ERROR')).toHaveLength(1);
        expect(res.filter((r) => r === 'DOMAIN_ORG_CYCLE')).toHaveLength(1);
        const pa = (await s.facade.getUnit(ctx, a.id)).parentId;
        const pb = (await s.facade.getUnit(ctx, b.id)).parentId;
        expect([pa, pb].filter((x) => x !== null)).toHaveLength(1);
      }
    });

    it('structural writes take pg_advisory_xact_lock(hashtext(tenant||:org)): a held lock blocks a move; other tenants are unaffected', async () => {
      const { ctx, le } = await fresh();
      const a = await unit(ctx, le, 'A');
      const b = await unit(ctx, le, 'B');
      const other = await fresh();
      const o1 = await unit(other.ctx, other.le, 'O1');
      const o2 = await unit(other.ctx, other.le, 'O2');

      const holder = await s.appPool.connect();
      try {
        await holder.query('BEGIN');
        await holder.query(`SELECT pg_advisory_xact_lock(hashtext($1::text || ':org'))`, [
          ctx.tenantId,
        ]);
        let done = false;
        const pending = s.facade
          .moveUnit(ctx, b.id, { newParentId: a.id, effectiveFrom: '2026-04-01' })
          .then((r) => {
            done = true;
            return r;
          });
        // another tenant's structural write is not blocked by this tenant's lock
        await s.facade.moveUnit(other.ctx, o2.id, {
          newParentId: o1.id,
          effectiveFrom: '2026-04-01',
        });
        await new Promise((r) => setTimeout(r, 600));
        expect(done).toBe(false);
        await holder.query('COMMIT');
        const r = await pending;
        expect(r.parentId).toBe(a.id);
      } finally {
        holder.release();
      }
    });

    it('DB backstop: overlapping edges for one child are rejected by the EXCLUDE constraint', async () => {
      const { ctx, le } = await fresh();
      const a = await unit(ctx, le, 'A');
      const b = await unit(ctx, le, 'B');
      const c = await unit(ctx, le, 'C', { parentId: a.id });
      await expect(
        s.asTenant(ctx.tenantId, (cl) =>
          cl.query(
            `INSERT INTO app.org_unit_parents (tenant_id, child_id, parent_id, effective_from)
             VALUES ($1, $2, $3, '2026-03-01')`,
            [ctx.tenantId, c.id, b.id],
          ),
        ),
      ).rejects.toMatchObject({ code: '23P01' });
    });
  });

  describe('reads: tree, list, ancestors, descendants', () => {
    it('tree as of a date, with depth limit and rootId; sorted by code', async () => {
      const { ctx, le } = await fresh();
      const root = await s.facade.createUnit(ctx, {
        legalEntityId: le,
        kind: 'DEPARTMENT',
        code: 'R',
        name: 'root',
        effectiveFrom: '2026-01-01',
      });
      const mk = (code: string, parentId: string, effectiveFrom = '2026-01-01') =>
        s.facade.createUnit(ctx, {
          legalEntityId: le,
          kind: 'TEAM',
          code,
          name: code,
          parentId,
          effectiveFrom,
        });
      const b = await mk('B', root.id);
      const a = await mk('A', root.id);
      const g = await mk('G', a.id);
      const solo = await s.facade.createUnit(ctx, {
        legalEntityId: le,
        kind: 'DEPARTMENT',
        code: 'S',
        name: 'solo',
        effectiveFrom: '2026-01-01',
      });

      const tree = await s.facade.unitTree(ctx);
      expect(tree.map((x) => x.code)).toEqual(['R', 'S']);
      const r = tree[0]!;
      expect(r.children.map((x) => x.code)).toEqual(['A', 'B']);
      expect(r.children[0]!.children.map((x) => x.id)).toEqual([g.id]);
      expect(r.children[0]!.children[0]!.parentId).toBe(a.id);
      expect(tree[1]!.id).toBe(solo.id);
      expect(b.parentId).toBe(root.id);

      const d1 = await s.facade.unitTree(ctx, { depth: 1 });
      expect(d1.map((x) => x.code)).toEqual(['R', 'S']);
      expect(d1[0]!.children).toEqual([]);
      const d2 = await s.facade.unitTree(ctx, { depth: 2 });
      expect(d2[0]!.children.map((x) => x.code)).toEqual(['A', 'B']);
      expect(d2[0]!.children[0]!.children).toEqual([]);

      const sub = await s.facade.unitTree(ctx, { rootId: a.id });
      expect(sub).toHaveLength(1);
      expect(sub[0]!.id).toBe(a.id);
      expect(sub[0]!.children.map((x) => x.id)).toEqual([g.id]);

      // before anything existed
      expect(await s.facade.unitTree(ctx, { asOf: '2025-12-31' })).toEqual([]);
      expect(MAX_TREE_DEPTH).toBe(10);
    });

    it('tree honours moves and closures as of the date', async () => {
      const { ctx, le } = await fresh();
      const a = await unit(ctx, le, 'A');
      const b = await unit(ctx, le, 'B');
      const c = await unit(ctx, le, 'C', { parentId: a.id });
      await s.facade.moveUnit(ctx, c.id, { newParentId: b.id, effectiveFrom: '2026-04-01' });
      await s.facade.updateUnit(ctx, c.id, { effectiveTo: '2026-09-01' }, 2);
      const idsOf = (t: Awaited<ReturnType<typeof s.facade.unitTree>>) =>
        Object.fromEntries(t.map((r) => [r.id, r.children.map((x) => x.id)]));
      expect(idsOf(await s.facade.unitTree(ctx, { asOf: '2026-03-01' }))).toEqual({
        [a.id]: [c.id],
        [b.id]: [],
      });
      expect(idsOf(await s.facade.unitTree(ctx, { asOf: '2026-05-01' }))).toEqual({
        [a.id]: [],
        [b.id]: [c.id],
      });
      expect(idsOf(await s.facade.unitTree(ctx, { asOf: '2026-09-01' }))).toEqual({
        [a.id]: [],
        [b.id]: [],
      });
    });

    it('depth > 10 levels is capped by MAX_TREE_DEPTH', async () => {
      const { ctx, le } = await fresh();
      let parent: string | undefined;
      for (let i = 0; i < 12; i += 1) {
        const u = await unit(ctx, le, `L${String(i)}`, parent ? { parentId: parent } : {});
        parent = u.id;
      }
      let d = 0;
      let node = (await s.facade.unitTree(ctx))[0];
      while (node) {
        d += 1;
        node = node.children[0];
      }
      expect(d).toBe(MAX_TREE_DEPTH);
    });

    it('list: kind / legalEntityId filters, asOf activity, keyset paging', async () => {
      const { ctx, le } = await fresh();
      const le2 = await s.facade.createLegalEntity(ctx, {
        code: 'LE2',
        legalName: 'L2',
        effectiveFrom: '2025-01-01',
      });
      const d = await unit(ctx, le, 'D');
      const t = await unit(ctx, le, 'T', { kind: 'TEAM', parentId: d.id });
      const x = await unit(ctx, le2.id, 'X', { effectiveFrom: '2026-07-01' });
      const all = await s.facade.listUnits(ctx);
      expect(all.items.map((u) => u.id)).toEqual([d.id, t.id, x.id]);
      expect((await s.facade.listUnits(ctx, { kind: 'TEAM' })).items.map((u) => u.id)).toEqual([
        t.id,
      ]);
      expect(
        (await s.facade.listUnits(ctx, { legalEntityId: le2.id })).items.map((u) => u.id),
      ).toEqual([x.id]);
      expect(
        (await s.facade.listUnits(ctx, { asOf: '2026-06-30' })).items.map((u) => u.id),
      ).toEqual([d.id, t.id]);
      expect(all.items.find((u) => u.id === t.id)!.parentId).toBe(d.id);
      const p1 = await s.facade.listUnits(ctx, { limit: 2 });
      expect(p1.items).toHaveLength(2);
      const p2 = await s.facade.listUnits(ctx, { limit: 2, cursor: p1.nextCursor! });
      expect(p2.items.map((u) => u.id)).toEqual([x.id]);
      expect(p2.nextCursor).toBeNull();
    });

    it('ancestors (self first, nearest first) and descendants (self + subtree) as of a date', async () => {
      const { ctx, le } = await fresh();
      const a = await unit(ctx, le, 'A');
      const b = await unit(ctx, le, 'B', { parentId: a.id });
      const c = await unit(ctx, le, 'C', { parentId: b.id });
      const z = await unit(ctx, le, 'Z', { parentId: a.id });
      expect(await s.facade.unitAncestors(ctx, c.id)).toEqual([c.id, b.id, a.id]);
      expect(await s.facade.unitAncestors(ctx, a.id)).toEqual([a.id]);
      const desc = await s.facade.unitDescendants(ctx, a.id);
      expect(desc[0]).toBe(a.id);
      expect([...desc].sort()).toEqual([a.id, b.id, c.id, z.id].sort());
      expect(await s.facade.unitDescendants(ctx, b.id)).toEqual([b.id, c.id]);
      // as-of before edges existed: the subtree is just self
      expect(await s.facade.unitDescendants(ctx, a.id, '2025-12-31')).toEqual([a.id]);
      // after a move the ancestry follows
      await s.facade.moveUnit(ctx, c.id, { newParentId: z.id, effectiveFrom: '2026-04-01' });
      expect(await s.facade.unitAncestors(ctx, c.id)).toEqual([c.id, z.id, a.id]);
      expect(await s.facade.unitAncestors(ctx, c.id, '2026-03-31')).toEqual([c.id, b.id, a.id]);
    });

    it('reads run in read-only transactions (cannot write through the read path)', async () => {
      const { ctx, le } = await fresh();
      const u = await unit(ctx, le, 'A');
      await expect(
        s.deps.tenantTx(
          ctx,
          async (tx) =>
            tx.$executeRaw`UPDATE app.org_units SET name = 'hack' WHERE id = ${u.id}::uuid`,
          { readOnly: true },
        ),
      ).rejects.toMatchObject({ code: '25006' });
    });
  });
});
