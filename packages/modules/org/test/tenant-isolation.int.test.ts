// Integration (needs Docker): tenant isolation (RLS) for every org facade operation, and fail-closed on a
// missing tenant context, against real PostgreSQL 16 as the runtime role app_rw (TEST-011 / TEST-012 family).
import { uuidv7 } from '@ems/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { codeOf, startOrgStack, type OrgStack } from './support/stack.js';

describe('org tenant isolation (RLS, real SQL)', () => {
  let s: OrgStack;
  beforeAll(async () => {
    s = await startOrgStack();
  }, 180_000);
  afterAll(async () => {
    await s?.stop();
  });

  const seed = async () => {
    const ctx = s.ctx();
    const le = await s.facade.createLegalEntity(ctx, {
      code: 'LE',
      legalName: 'L',
      effectiveFrom: '2026-01-01',
    });
    const root = await s.facade.createUnit(ctx, {
      legalEntityId: le.id,
      kind: 'DEPARTMENT',
      code: 'ROOT',
      name: 'root',
      effectiveFrom: '2026-01-01',
    });
    const child = await s.facade.createUnit(ctx, {
      legalEntityId: le.id,
      kind: 'TEAM',
      code: 'CHILD',
      name: 'child',
      parentId: root.id,
      effectiveFrom: '2026-01-01',
    });
    const loc = await s.facade.createLocation(ctx, {
      legalEntityId: le.id,
      code: 'LOC',
      name: 'loc',
    });
    const cc = await s.facade.createCostCentre(ctx, {
      legalEntityId: le.id,
      code: 'CC',
      name: 'cc',
      effectiveFrom: '2026-01-01',
    });
    return { ctx, le, root, child, loc, cc };
  };

  it("tenant B sees none of tenant A's rows through any read", async () => {
    const a = await seed();
    const b = s.ctx();
    expect((await s.facade.listLegalEntities(b)).items).toEqual([]);
    expect((await s.facade.listUnits(b)).items).toEqual([]);
    expect((await s.facade.listLocations(b)).items).toEqual([]);
    expect((await s.facade.listCostCentres(b)).items).toEqual([]);
    expect(await s.facade.unitTree(b)).toEqual([]);
    expect(await s.facade.unitTree(b, { rootId: a.root.id })).toEqual([]);
    for (const read of [
      () => s.facade.getLegalEntity(b, a.le.id),
      () => s.facade.getUnit(b, a.root.id),
      () => s.facade.getLocation(b, a.loc.id),
      () => s.facade.getCostCentre(b, a.cc.id),
    ])
      expect(await codeOf(read())).toBe('NOT_FOUND_RESOURCE');
    // graph walks must not leak foreign ids even when handed one
    expect(await s.facade.unitDescendants(b, a.root.id)).toEqual([a.root.id]);
    expect(await s.facade.unitAncestors(b, a.child.id)).toEqual([a.child.id]);
    // explicit foreign filters yield nothing
    expect((await s.facade.listUnits(b, { legalEntityId: a.le.id })).items).toEqual([]);
    expect((await s.facade.listCostCentres(b, { legalEntityId: a.le.id })).items).toEqual([]);
  });

  it("tenant B cannot mutate tenant A's rows (update/move/close -> NOT_FOUND) and A is untouched", async () => {
    const a = await seed();
    const b = s.ctx();
    const mine = await s.facade.createLegalEntity(b, {
      code: 'B',
      legalName: 'B',
      effectiveFrom: '2026-01-01',
    });
    const bRoot = await s.facade.createUnit(b, {
      legalEntityId: mine.id,
      kind: 'DEPARTMENT',
      code: 'BR',
      name: 'b',
      effectiveFrom: '2026-01-01',
    });
    const results = await Promise.all([
      codeOf(s.facade.updateLegalEntity(b, a.le.id, { legalName: 'pwn' }, 1)),
      codeOf(s.facade.updateUnit(b, a.root.id, { name: 'pwn' }, 1)),
      codeOf(s.facade.updateUnit(b, a.child.id, { effectiveTo: '2026-12-01' }, 1)),
      codeOf(
        s.facade.moveUnit(b, a.child.id, { newParentId: bRoot.id, effectiveFrom: '2026-04-01' }),
      ),
      codeOf(
        s.facade.moveUnit(b, bRoot.id, { newParentId: a.root.id, effectiveFrom: '2026-04-01' }),
      ),
      codeOf(s.facade.updateLocation(b, a.loc.id, { name: 'pwn' }, 1)),
      codeOf(s.facade.updateCostCentre(b, a.cc.id, { name: 'pwn' }, 1)),
    ]);
    expect(results).toEqual(Array(7).fill('NOT_FOUND_RESOURCE'));
    expect(await s.facade.getLegalEntity(a.ctx, a.le.id)).toMatchObject({
      legalName: 'L',
      version: 1,
    });
    expect(await s.facade.getUnit(a.ctx, a.child.id)).toMatchObject({
      parentId: a.root.id,
      version: 1,
      effectiveTo: null,
    });
    expect(await s.facade.getLocation(a.ctx, a.loc.id)).toMatchObject({ name: 'loc', version: 1 });
    expect(await s.facade.getCostCentre(a.ctx, a.cc.id)).toMatchObject({ name: 'cc', version: 1 });
    // no events leaked into B's outbox view
    expect(await s.outbox(b.tenantId, a.root.id)).toEqual([]);
  });

  it('the same org codes coexist in two tenants with independent hierarchies', async () => {
    const a = await seed();
    const b = await seed();
    expect(a.root.id).not.toBe(b.root.id);
    expect((await s.facade.unitTree(a.ctx))[0]!.children.map((c) => c.id)).toEqual([a.child.id]);
    expect((await s.facade.unitTree(b.ctx))[0]!.children.map((c) => c.id)).toEqual([b.child.id]);
  });

  it('advisory lock is per tenant: concurrent moves in different tenants never block each other', async () => {
    const a = await seed();
    const b = await seed();
    const t0 = Date.now();
    const results = await Promise.all([
      codeOf(
        s.facade.moveUnit(a.ctx, a.root.id, {
          newParentId: a.root.id,
          effectiveFrom: '2026-04-01',
        }),
      ),
      codeOf(
        s.facade.moveUnit(b.ctx, b.child.id, {
          newParentId: b.root.id,
          effectiveFrom: '2026-04-01',
        }),
      ),
    ]);
    // self-move -> cycle; same-parent -> invariant; neither is a lock timeout
    expect(results).toEqual(['DOMAIN_ORG_CYCLE', 'DOMAIN_INVARIANT_VIOLATED']);
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it('raw SQL as app_rw without a tenant context sees and writes nothing (fail closed)', async () => {
    const a = await seed();
    const client = await s.appPool.connect();
    try {
      for (const t of [
        'legal_entities',
        'org_units',
        'org_unit_parents',
        'locations',
        'cost_centres',
      ]) {
        const r = await client
          .query(`SELECT count(*)::int AS n FROM app.${t}`)
          .catch((e: { code?: string }) => e);
        // either zero rows or an error (current_tenant() unset) — never a row of tenant A
        if ('rows' in r) expect(r.rows[0].n).toBe(0);
        else expect(r.code).toBeDefined();
      }
      await expect(
        client.query(
          `INSERT INTO app.cost_centres (tenant_id, id, legal_entity_id, code, name, effective_from)
           VALUES ($1, $2, $3, 'NOCTX', 'x', '2026-01-01')`,
          [a.ctx.tenantId, uuidv7(), a.le.id],
        ),
      ).rejects.toBeDefined();
    } finally {
      client.release();
    }
  });

  it("a tenant cannot insert rows stamped with another tenant's id (WITH CHECK)", async () => {
    const a = await seed();
    const b = s.ctx();
    await expect(
      s.asTenant(b.tenantId, (c) =>
        c.query(
          `INSERT INTO app.legal_entities (tenant_id, id, code, legal_name, effective_from)
           VALUES ($1, $2, 'SPOOF', 'x', '2026-01-01')`,
          [a.ctx.tenantId, uuidv7()],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('a failed write leaves no outbox/audit trace in any tenant (atomic row + audit + outbox)', async () => {
    const a = await seed();
    const outboxBefore = (await s.outbox(a.ctx.tenantId)).length;
    const auditBefore = s.audits.length;
    // duplicate code fails after the INSERT attempt
    expect(
      await codeOf(
        s.facade.createCostCentre(a.ctx, {
          legalEntityId: a.le.id,
          code: 'CC',
          name: 'dup',
          effectiveFrom: '2026-01-01',
        }),
      ),
    ).toBe('CONFLICT_DUPLICATE');
    expect((await s.outbox(a.ctx.tenantId)).length).toBe(outboxBefore);
    expect(s.audits.length).toBe(auditBefore);
  });

  it('every event carries the request correlation id and an increasing per-aggregate seq', async () => {
    const a = await seed();
    await s.facade.updateUnit(a.ctx, a.root.id, { name: 'r2' }, 1);
    await s.facade.updateUnit(a.ctx, a.root.id, { name: 'r3' }, 2);
    const ev = await s.outbox(a.ctx.tenantId, a.root.id);
    expect(ev.map((e) => e.seq)).toEqual(['1', '2', '3']);
    expect(new Set(ev.map((e) => e.correlation_id))).toEqual(new Set([a.ctx.correlationId]));
  });

  it('audit source channel follows the actor (SCIM / WORKER / API)', async () => {
    const a = await seed();
    const scim = s.ctx(a.ctx.tenantId, { actor: { type: 'SCIM', id: 'scim' } });
    const worker = s.ctx(a.ctx.tenantId, {
      source: 'SCHEDULER',
      actor: { type: 'SYSTEM', id: 'sys' },
    });
    await s.facade.updateCostCentre(scim, a.cc.id, { name: 'n1' }, 1);
    await s.facade.updateCostCentre(worker, a.cc.id, { name: 'n2' }, 2);
    const ch = s.audits
      .filter((x) => x.entry.resourceId === a.cc.id)
      .map((x) => (x.entry as { sourceChannel: string }).sourceChannel);
    expect(ch).toEqual(['API', 'SCIM', 'WORKER']);
  });
});
