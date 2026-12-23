// Integration (needs Docker): PgAuthzRepository and PgScopeTargetResolver on REAL PostgreSQL 16 with all
// migrations (0001..0014) and the RLS-bound `app_rw` role. Covers DB-028..030 (roles / role_permissions /
// role_assignments), DB-054..057 (ref catalog + SoD seeds), DB-031..035 (org scope targets), RLS tenant
// isolation, optimistic locking, date-effectiveness and the DB-level constraints the services rely on
// (self-grant CHECK, overlap EXCLUDE, scope-shape CHECK).
// NOT covered: Prisma's own parameter binding (pg is used with the same $n placeholders), replicas, PgBouncer.
import { uuidv7 } from '@ems/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PgAuthzRepository } from '../infrastructure/pg-authz-repository.js';
import { PgScopeTargetResolver } from '../infrastructure/pg-scope-target-resolver.js';
import { Seeder, newCtx, startStack, type Stack } from './support/pg-stack.js';

let stack: Stack;
const repo = new PgAuthzRepository();
const resolver = new PgScopeTargetResolver();
const ON = '2026-06-01';

beforeAll(async () => {
  stack = await startStack();
});
afterAll(async () => {
  await stack?.stop();
});

/** Fresh tenant + seeder + ctx. */
function tenant() {
  const ctx = newCtx();
  return { ctx, t: ctx.tenantId, seed: new Seeder(stack, ctx.tenantId) };
}
const code = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
    return undefined;
  } catch (e) {
    return (e as { code?: string }).code;
  }
};

describe('ref catalog and SoD seeds (DB-054, DB-057)', () => {
  it('loadCatalog maps columns and returns the full §13.1 catalog ordered by key', async () => {
    const { ctx } = tenant();
    const cat = await stack.tenantTx(ctx, (tx) => repo.loadCatalog(tx));
    expect(cat.length).toBeGreaterThanOrEqual(38);
    expect(cat.map((c) => c.key)).toEqual([...cat.map((c) => c.key)].sort());
    const w = cat.find((c) => c.key === 'authz.assignment.write');
    expect(w).toEqual({
      key: 'authz.assignment.write',
      module: 'authz',
      description: 'Grant and end role assignments',
      dataClassMax: 'C',
      stepUp: true,
      assignableScopes: ['TENANT', 'LEGAL_ENTITY', 'ORG_UNIT'],
    });
    expect(cat.find((c) => c.key === 'org.unit.read')?.stepUp).toBe(false);
    expect(cat.find((c) => c.key === 'data.class_b.read')?.stepUp).toBe(true);
  });

  it('loadSodRules returns SOD-001 and SOD-002 with permission_a < permission_b', async () => {
    const { ctx } = tenant();
    const rules = await stack.tenantTx(ctx, (tx) => repo.loadSodRules(tx));
    expect(rules.map((r) => r.id)).toEqual(['SOD-001', 'SOD-002']);
    expect(rules[0]).toMatchObject({
      permissionA: 'audit.event.read_ip',
      permissionB: 'authz.assignment.write',
    });
    expect(rules[1]).toMatchObject({
      permissionA: 'audit.event.verify',
      permissionB: 'workflow.definition.publish',
    });
  });
});

describe('roles (DB-028/029)', () => {
  it('insertRole + getRole round-trips with sorted permissions; version 1, ACTIVE, not system', async () => {
    const { ctx, t } = tenant();
    const id = uuidv7();
    await stack.tenantTx(ctx, (tx) =>
      repo.insertRole(tx, t, {
        id,
        code: 'CUSTOM_A',
        name: 'Custom A',
        permissions: ['org.unit.write', 'org.unit.read'],
      }),
    );
    const r = await stack.tenantTx(ctx, (tx) => repo.getRole(tx, t, id));
    expect(r).toEqual({
      id,
      code: 'CUSTOM_A',
      name: 'Custom A',
      isSystem: false,
      status: 'ACTIVE',
      version: 1,
      permissions: ['org.unit.read', 'org.unit.write'],
    });
  });

  it('getRole returns null for unknown ids; a role without permissions has an empty list', async () => {
    const { ctx, t, seed } = tenant();
    expect(await stack.tenantTx(ctx, (tx) => repo.getRole(tx, t, uuidv7()))).toBeNull();
    const id = await seed.role('EMPTY_ROLE', []);
    expect((await stack.tenantTx(ctx, (tx) => repo.getRole(tx, t, id)))?.permissions).toEqual([]);
  });

  it('listRoles returns every role of the tenant with aggregated permissions', async () => {
    const { ctx, t, seed } = tenant();
    await seed.role('ROLE_ONE', ['org.unit.read']);
    await seed.role('ROLE_TWO', ['org.unit.read', 'org.unit.write']);
    await seed.role('ROLE_NONE', []);
    const all = await stack.tenantTx(ctx, (tx) => repo.listRoles(tx, t));
    const byCode = Object.fromEntries(all.map((r) => [r.code, r.permissions]));
    expect(byCode).toEqual({
      ROLE_ONE: ['org.unit.read'],
      ROLE_TWO: ['org.unit.read', 'org.unit.write'],
      ROLE_NONE: [],
    });
  });

  it('insertRole rejects a permission key missing from ref.permissions (FK 23503) and rolls back the role row', async () => {
    const { ctx, t } = tenant();
    const id = uuidv7();
    const c = await code(
      stack.tenantTx(ctx, (tx) =>
        repo.insertRole(tx, t, { id, code: 'BAD_PERM', name: 'n', permissions: ['no.such.perm'] }),
      ),
    );
    expect(c).toBe('23503');
    expect(await stack.tenantTx(ctx, (tx) => repo.getRole(tx, t, id))).toBeNull();
  });

  it('duplicate role code in a tenant -> unique violation 23505; same code is fine in another tenant', async () => {
    const a = tenant();
    const b = tenant();
    const ins = (x: ReturnType<typeof tenant>) =>
      stack.tenantTx(x.ctx, (tx) =>
        repo.insertRole(tx, x.t, {
          id: uuidv7(),
          code: 'SAME_CODE',
          name: 'n',
          permissions: ['org.unit.read'],
        }),
      );
    await ins(a);
    expect(await code(ins(a))).toBe('23505');
    await expect(ins(b)).resolves.toBeUndefined();
  });

  it('role code CHECK rejects lowercase codes (23514)', async () => {
    const { ctx, t } = tenant();
    expect(
      await code(
        stack.tenantTx(ctx, (tx) =>
          repo.insertRole(tx, t, {
            id: uuidv7(),
            code: 'lower',
            name: 'n',
            permissions: ['org.unit.read'],
          }),
        ),
      ),
    ).toBe('23514');
  });

  it('updateRole: optimistic update bumps version, replaces permissions; stale version returns false and changes nothing', async () => {
    const { ctx, t, seed } = tenant();
    const id = await seed.role('EDIT_ME', ['org.unit.read']);
    const ok = await stack.tenantTx(ctx, (tx) =>
      repo.updateRole(tx, t, id, 1, { name: 'Renamed', permissions: ['org.unit.write'] }),
    );
    expect(ok).toBe(true);
    let r = await stack.tenantTx(ctx, (tx) => repo.getRole(tx, t, id));
    expect(r).toMatchObject({
      name: 'Renamed',
      version: 2,
      permissions: ['org.unit.write'],
      status: 'ACTIVE',
    });

    const stale = await stack.tenantTx(ctx, (tx) =>
      repo.updateRole(tx, t, id, 1, { name: 'Nope', permissions: ['org.unit.read'] }),
    );
    expect(stale).toBe(false);
    r = await stack.tenantTx(ctx, (tx) => repo.getRole(tx, t, id));
    expect(r).toMatchObject({ name: 'Renamed', version: 2, permissions: ['org.unit.write'] });
  });

  it('updateRole with only a name keeps the permissions; only status archives and keeps the name', async () => {
    const { ctx, t, seed } = tenant();
    const id = await seed.role('KEEP_PERMS', ['org.unit.read']);
    await stack.tenantTx(ctx, (tx) => repo.updateRole(tx, t, id, 1, { name: 'N2' }));
    expect((await stack.tenantTx(ctx, (tx) => repo.getRole(tx, t, id)))?.permissions).toEqual([
      'org.unit.read',
    ]);
    await stack.tenantTx(ctx, (tx) => repo.updateRole(tx, t, id, 2, { status: 'ARCHIVED' }));
    expect(await stack.tenantTx(ctx, (tx) => repo.getRole(tx, t, id))).toMatchObject({
      name: 'N2',
      status: 'ARCHIVED',
      version: 3,
    });
  });

  it('updateRole never changes a system role (returns false)', async () => {
    const { ctx, t, seed } = tenant();
    const id = await seed.systemRole('HR_VIEWER');
    expect(
      await stack.tenantTx(ctx, (tx) => repo.updateRole(tx, t, id, 1, { name: 'Hacked' })),
    ).toBe(false);
    expect((await stack.tenantTx(ctx, (tx) => repo.getRole(tx, t, id)))?.name).toBe('HR_VIEWER');
  });

  it('updateRole with an invalid permission rolls back the whole transaction (permissions intact)', async () => {
    const { ctx, t, seed } = tenant();
    const id = await seed.role('ATOMIC_ROLE', ['org.unit.read']);
    const c = await code(
      stack.tenantTx(ctx, (tx) =>
        repo.updateRole(tx, t, id, 1, { name: 'X', permissions: ['no.such.perm'] }),
      ),
    );
    expect(c).toBe('23503');
    expect(await stack.tenantTx(ctx, (tx) => repo.getRole(tx, t, id))).toMatchObject({
      name: 'ATOMIC_ROLE',
      version: 1,
      permissions: ['org.unit.read'],
    });
  });
});

describe('tenant isolation (RLS) on authz tables', () => {
  it('tenant B cannot read tenant A roles/assignments even when passing A tenant id', async () => {
    const a = tenant();
    const b = tenant();
    const user = await a.seed.user();
    const roleId = await a.seed.role('A_ONLY', ['org.unit.read']);
    const asg = await a.seed.assignment({ userId: user, roleId });

    expect(await stack.tenantTx(b.ctx, (tx) => repo.getRole(tx, a.t, roleId))).toBeNull();
    expect(await stack.tenantTx(b.ctx, (tx) => repo.listRoles(tx, a.t))).toEqual([]);
    expect(await stack.tenantTx(b.ctx, (tx) => repo.getAssignment(tx, a.t, asg))).toBeNull();
    expect(await stack.tenantTx(b.ctx, (tx) => repo.loadGrants(tx, a.t, user, ON))).toEqual([]);
    expect(await stack.tenantTx(b.ctx, (tx) => repo.userExists(tx, a.t, user))).toBe(false);
  });

  it('tenant B cannot write rows for tenant A (RLS WITH CHECK, 42501)', async () => {
    const a = tenant();
    const b = tenant();
    const c = await code(
      stack.tenantTx(b.ctx, (tx) =>
        repo.insertRole(tx, a.t, {
          id: uuidv7(),
          code: 'INTRUDER',
          name: 'n',
          permissions: ['org.unit.read'],
        }),
      ),
    );
    expect(c).toBe('42501');
  });

  it('with no tenant context bound, no authz rows are visible (fail closed)', async () => {
    const a = tenant();
    await a.seed.role('VISIBLE_ONLY_IN_CTX', ['org.unit.read']);
    const { rows } = await stack.appRw.query('SELECT count(*)::int AS n FROM app.roles');
    expect(rows[0].n).toBe(0);
  });

  it('updateRole of another tenant role affects nothing', async () => {
    const a = tenant();
    const b = tenant();
    const id = await a.seed.role('A_ROLE_X', ['org.unit.read']);
    expect(
      await stack.tenantTx(b.ctx, (tx) => repo.updateRole(tx, a.t, id, 1, { name: 'pwn' })),
    ).toBe(false);
    expect((await stack.tenantTx(a.ctx, (tx) => repo.getRole(tx, a.t, id)))?.name).toBe('A_ROLE_X');
  });
});

describe('role_assignments (DB-030): grants, listing, ending', () => {
  it('loadGrants honours effective dating: active, not-yet-effective, ended (exclusive end), archived role', async () => {
    const { ctx, t, seed } = tenant();
    const user = await seed.user();
    const active = await seed.role('R_ACTIVE', ['org.unit.read']);
    const future = await seed.role('R_FUTURE', ['org.unit.write']);
    const ended = await seed.role('R_ENDED', ['identity.user.read']);
    const endsToday = await seed.role('R_ENDS_ON', ['org.entity.read']);
    const archived = await seed.role('R_ARCH', ['org.location.read'], { status: 'ARCHIVED' });
    await seed.assignment({ userId: user, roleId: active, from: '2026-01-01' });
    await seed.assignment({ userId: user, roleId: future, from: '2026-06-02' });
    await seed.assignment({ userId: user, roleId: ended, from: '2025-01-01', to: '2026-05-31' });
    await seed.assignment({ userId: user, roleId: endsToday, from: '2025-01-01', to: ON });
    await seed.assignment({ userId: user, roleId: archived });

    const rows = await stack.tenantTx(ctx, (tx) => repo.loadGrants(tx, t, user, ON));
    expect(rows).toEqual([
      {
        permissionKey: 'org.unit.read',
        scopeType: 'TENANT',
        scopeId: null,
        roleCode: 'R_ACTIVE',
        roleIsSystem: false,
      },
    ]);
    const tomorrow = await stack.tenantTx(ctx, (tx) => repo.loadGrants(tx, t, user, '2026-06-02'));
    expect(tomorrow.map((r) => r.permissionKey).sort()).toEqual([
      'org.unit.read',
      'org.unit.write',
    ]);
  });

  it('loadGrants returns one row per (assignment x permission), scope ids as text, system flag, only for that user', async () => {
    const { ctx, t, seed } = tenant();
    const le = await seed.legalEntity();
    const u1 = await seed.user();
    const u2 = await seed.user();
    const role = await seed.role('R_MULTI', ['org.unit.read', 'org.unit.write']);
    await seed.assignment({ userId: u1, roleId: role, scopeType: 'LEGAL_ENTITY', scopeId: le });
    await seed.assignment({ userId: u2, roleId: role });
    const sys = await seed.systemRole('HR_VIEWER');
    await seed.assignment({ userId: u1, roleId: sys });

    const rows = await stack.tenantTx(ctx, (tx) => repo.loadGrants(tx, t, u1, ON));
    const multi = rows.filter((r) => r.roleCode === 'R_MULTI');
    expect(multi).toHaveLength(2);
    expect(
      multi.every((r) => r.scopeType === 'LEGAL_ENTITY' && r.scopeId === le && !r.roleIsSystem),
    ).toBe(true);
    const hr = rows.filter((r) => r.roleCode === 'HR_VIEWER');
    expect(hr.length).toBeGreaterThan(0);
    expect(hr.every((r) => r.roleIsSystem && r.scopeType === 'TENANT' && r.scopeId === null)).toBe(
      true,
    );
  });

  it('insertAssignment + getAssignment return ISO dates, role code, grantedBy, source ADMIN, version 1', async () => {
    const { ctx, t, seed } = tenant();
    const user = await seed.user();
    const role = await seed.role('R_GET', ['org.unit.read']);
    const grantor = await seed.user();
    const id = uuidv7();
    await stack.tenantTx(ctx, (tx) =>
      repo.insertAssignment(tx, t, {
        id,
        userId: user,
        roleId: role,
        scopeType: 'TENANT',
        scopeId: null,
        effectiveFrom: '2026-03-04',
        effectiveTo: '2027-03-04',
        grantedBy: grantor,
      }),
    );
    expect(await stack.tenantTx(ctx, (tx) => repo.getAssignment(tx, t, id))).toEqual({
      id,
      userId: user,
      roleId: role,
      roleCode: 'R_GET',
      scopeType: 'TENANT',
      scopeId: null,
      effectiveFrom: '2026-03-04',
      effectiveTo: '2027-03-04',
      grantedBy: grantor,
      source: 'ADMIN',
      version: 1,
    });
    expect(await stack.tenantTx(ctx, (tx) => repo.getAssignment(tx, t, uuidv7()))).toBeNull();
  });

  it('DB backstops: self-grant 23514, overlap 23P01, scope shape 23514, end<=start 23514, unknown user 23503', async () => {
    const { ctx, t, seed } = tenant();
    const user = await seed.user();
    const role = await seed.role('R_BACK', ['org.unit.read']);
    const grantor = await seed.user();
    const base = {
      roleId: role,
      scopeType: 'TENANT' as 'TENANT' | 'ORG_UNIT',
      scopeId: null as string | null,
      effectiveFrom: '2026-01-01',
      effectiveTo: null as string | null,
      grantedBy: grantor,
      userId: user,
    };
    const ins = (over: Partial<typeof base>) =>
      stack.tenantTx(ctx, (tx) => repo.insertAssignment(tx, t, { id: uuidv7(), ...base, ...over }));

    expect(await code(ins({ grantedBy: user }))).toBe('23514'); // granted_by <> user_account_id
    await ins({});
    expect(await code(ins({ effectiveFrom: '2026-02-01' }))).toBe('23P01'); // overlaps the open-ended one
    expect(
      await code(
        ins({ scopeType: 'ORG_UNIT', roleId: await seed.role('R_BACK2', ['org.unit.read']) }),
      ),
    ).toBe('23514'); // ORG_UNIT without id
    expect(
      await code(
        ins({ effectiveTo: '2026-01-01', roleId: await seed.role('R_BACK3', ['org.unit.read']) }),
      ),
    ).toBe('23514');
    expect(
      await code(ins({ userId: uuidv7(), roleId: await seed.role('R_BACK4', ['org.unit.read']) })),
    ).toBe('23503');
  });

  it('adjacent (non-overlapping) periods for the same role/scope are allowed: [from,to) semantics', async () => {
    const { ctx, t, seed } = tenant();
    const user = await seed.user();
    const role = await seed.role('R_ADJ', ['org.unit.read']);
    await seed.assignment({ userId: user, roleId: role, from: '2026-01-01', to: '2026-03-01' });
    await expect(
      stack.tenantTx(ctx, (tx) =>
        repo.insertAssignment(tx, t, {
          id: uuidv7(),
          userId: user,
          roleId: role,
          scopeType: 'TENANT',
          scopeId: null,
          effectiveFrom: '2026-03-01',
          effectiveTo: null,
          grantedBy: 'SYSTEM',
        }),
      ),
    ).resolves.toBeUndefined();
  });

  it('listAssignments filters by user/role/activeOn and paginates by id with a cursor', async () => {
    const { ctx, t, seed } = tenant();
    const u1 = await seed.user();
    const u2 = await seed.user();
    const r1 = await seed.role('R_L1', ['org.unit.read']);
    const r2 = await seed.role('R_L2', ['org.unit.read']);
    const a1 = await seed.assignment({ userId: u1, roleId: r1 });
    const a2 = await seed.assignment({ userId: u1, roleId: r2, from: '2026-07-01' });
    const a3 = await seed.assignment({
      userId: u2,
      roleId: r1,
      from: '2025-01-01',
      to: '2026-01-01',
    });
    const list = (
      f: Parameters<typeof repo.listAssignments>[2],
      after: string | null = null,
      limit = 50,
    ) => stack.tenantTx(ctx, (tx) => repo.listAssignments(tx, t, f, after, limit));

    expect((await list({})).map((a) => a.id)).toEqual([a1, a2, a3].sort());
    expect((await list({ userId: u1 })).map((a) => a.id).sort()).toEqual([a1, a2].sort());
    expect((await list({ roleId: r1 })).map((a) => a.id).sort()).toEqual([a1, a3].sort());
    expect((await list({ activeOn: ON })).map((a) => a.id)).toEqual([a1]);
    expect((await list({ activeOn: '2025-06-01' })).map((a) => a.id)).toEqual([a3]);
    expect((await list({ userId: u1, roleId: r2 })).map((a) => a.id)).toEqual([a2]);

    const sorted = [a1, a2, a3].sort();
    const page1 = await list({}, null, 2);
    expect(page1.map((a) => a.id)).toEqual(sorted.slice(0, 2));
    const page2 = await list({}, page1[1]?.id ?? null, 2);
    expect(page2.map((a) => a.id)).toEqual(sorted.slice(2));
  });

  it('endAssignment: CAS on version; sets effective_to and bumps version; stale version returns false', async () => {
    const { ctx, t, seed } = tenant();
    const user = await seed.user();
    const role = await seed.role('R_END', ['org.unit.read']);
    const id = await seed.assignment({ userId: user, roleId: role });
    expect(await stack.tenantTx(ctx, (tx) => repo.endAssignment(tx, t, id, '2026-12-31', 7))).toBe(
      false,
    );
    expect(await stack.tenantTx(ctx, (tx) => repo.endAssignment(tx, t, id, '2026-12-31', 1))).toBe(
      true,
    );
    expect(await stack.tenantTx(ctx, (tx) => repo.getAssignment(tx, t, id))).toMatchObject({
      effectiveTo: '2026-12-31',
      version: 2,
    });
    expect(await stack.tenantTx(ctx, (tx) => repo.endAssignment(tx, t, id, '2026-11-30', 1))).toBe(
      false,
    );
  });

  it('endAssignment to a date not after effective_from violates the CHECK (23514) and rolls back', async () => {
    const { ctx, t, seed } = tenant();
    const user = await seed.user();
    const role = await seed.role('R_END2', ['org.unit.read']);
    const id = await seed.assignment({ userId: user, roleId: role, from: '2026-05-01' });
    expect(
      await code(stack.tenantTx(ctx, (tx) => repo.endAssignment(tx, t, id, '2026-05-01', 1))),
    ).toBe('23514');
    expect(
      (await stack.tenantTx(ctx, (tx) => repo.getAssignment(tx, t, id)))?.effectiveTo,
    ).toBeNull();
  });

  it('role usage counters: active-or-future count vs active-now list', async () => {
    const { ctx, t, seed } = tenant();
    const u1 = await seed.user();
    const u2 = await seed.user();
    const u3 = await seed.user();
    const role = await seed.role('R_COUNT', ['org.unit.read']);
    const act = await seed.assignment({ userId: u1, roleId: role });
    await seed.assignment({ userId: u2, roleId: role, from: '2026-09-01' }); // future
    await seed.assignment({ userId: u3, roleId: role, from: '2025-01-01', to: '2026-01-01' }); // ended
    expect(
      await stack.tenantTx(ctx, (tx) => repo.countActiveOrFutureAssignmentsOfRole(tx, t, role, ON)),
    ).toBe(2);
    expect(
      await stack.tenantTx(ctx, (tx) => repo.activeAssignmentsOfRole(tx, t, role, ON)),
    ).toEqual([{ assignmentId: act, userId: u1 }]);
  });

  it('userExists: ACTIVE/INVITED/SUSPENDED true, DEACTIVATED false, unknown false', async () => {
    const { ctx, t, seed } = tenant();
    const ids = {
      active: await seed.user('ACTIVE'),
      invited: await seed.user('INVITED'),
      suspended: await seed.user('SUSPENDED'),
      deactivated: await seed.user('DEACTIVATED'),
    };
    const ex = (id: string) => stack.tenantTx(ctx, (tx) => repo.userExists(tx, t, id));
    expect([
      await ex(ids.active),
      await ex(ids.invited),
      await ex(ids.suspended),
      await ex(ids.deactivated),
      await ex(uuidv7()),
    ]).toEqual([true, true, true, false, false]);
  });
});

describe('countOtherTenantAdmins', () => {
  it('counts distinct ACTIVE users with an in-window TENANT-scope system TENANT_ADMIN, excluding one assignment', async () => {
    const { ctx, t, seed } = tenant();
    const admin = await seed.systemRole('TENANT_ADMIN');
    const hr = await seed.systemRole('HR_ADMIN');
    const customAdmin = await seed.role('TENANT_ADMIN_LIKE', ['org.unit.read']);
    const u1 = await seed.user();
    const u2 = await seed.user();
    const suspended = await seed.user('SUSPENDED');
    const notAdmin = await seed.user();
    const a1 = await seed.assignment({ userId: u1, roleId: admin });
    const a2 = await seed.assignment({ userId: u2, roleId: admin });
    await seed.assignment({ userId: suspended, roleId: admin });
    await seed.assignment({ userId: notAdmin, roleId: hr });
    await seed.assignment({ userId: notAdmin, roleId: customAdmin });

    const count = (excl: string | null, on = ON) =>
      stack.tenantTx(ctx, (tx) => repo.countOtherTenantAdmins(tx, t, excl, on));
    expect(await count(null)).toBe(2); // suspended user and non-admin roles excluded
    expect(await count(a1)).toBe(1);
    expect(await count(a2)).toBe(1);
    expect(await count(a1, '2024-01-01')).toBe(0); // nobody effective back then (assignments start 2026-01-01)
  });

  it('does not count an admin whose assignment has ended on the evaluation date, nor org-scoped TENANT_ADMIN', async () => {
    const { ctx, t, seed } = tenant();
    const admin = await seed.systemRole('TENANT_ADMIN');
    const le = await seed.legalEntity();
    const u1 = await seed.user();
    const u2 = await seed.user();
    await seed.assignment({ userId: u1, roleId: admin, to: ON });
    await seed.assignment({ userId: u2, roleId: admin, scopeType: 'LEGAL_ENTITY', scopeId: le });
    expect(await stack.tenantTx(ctx, (tx) => repo.countOtherTenantAdmins(tx, t, null, ON))).toBe(0);
  });

  it('the same admin holding two overlapping-role assignments counts once (DISTINCT user)', async () => {
    const { ctx, t, seed } = tenant();
    const admin = await seed.systemRole('TENANT_ADMIN');
    const u1 = await seed.user();
    await seed.assignment({ userId: u1, roleId: admin, from: '2026-01-01', to: '2026-03-01' });
    await seed.assignment({ userId: u1, roleId: admin, from: '2026-03-01' });
    expect(await stack.tenantTx(ctx, (tx) => repo.countOtherTenantAdmins(tx, t, null, ON))).toBe(1);
  });
});

describe('PgScopeTargetResolver (DB-031..035)', () => {
  it('TENANT/SELF/REPORTS need no lookup and resolve to empty attributes', async () => {
    const { ctx, t } = tenant();
    for (const type of ['TENANT', 'SELF', 'REPORTS'] as const)
      expect(
        await stack.tenantTx(ctx, (tx) => resolver.attributesOf(tx, t, type, uuidv7(), ON)),
      ).toEqual({});
  });

  it('LEGAL_ENTITY / LOCATION / COST_CENTRE resolve existing targets and null for unknown ids', async () => {
    const { ctx, t, seed } = tenant();
    const le = await seed.legalEntity();
    const loc = await seed.location(le);
    const cc = await seed.costCentre(le);
    const r = (type: Parameters<typeof resolver.attributesOf>[2], id: string) =>
      stack.tenantTx(ctx, (tx) => resolver.attributesOf(tx, t, type, id, ON));
    expect(await r('LEGAL_ENTITY', le)).toEqual({ legalEntityId: le });
    expect(await r('LOCATION', loc)).toEqual({ locationId: loc, legalEntityId: le });
    expect(await r('COST_CENTRE', cc)).toEqual({ costCentreId: cc, legalEntityId: le });
    for (const type of ['LEGAL_ENTITY', 'LOCATION', 'COST_CENTRE', 'ORG_UNIT'] as const)
      expect(await r(type, uuidv7())).toBeNull();
    // a location id is not a legal entity id
    expect(await r('LEGAL_ENTITY', loc)).toBeNull();
  });

  it('targets of another tenant resolve to null (RLS)', async () => {
    const a = tenant();
    const b = tenant();
    const le = await a.seed.legalEntity();
    const ou = await a.seed.orgUnit(le);
    expect(
      await stack.tenantTx(b.ctx, (tx) => resolver.attributesOf(tx, a.t, 'LEGAL_ENTITY', le, ON)),
    ).toBeNull();
    expect(
      await stack.tenantTx(b.ctx, (tx) => resolver.attributesOf(tx, a.t, 'ORG_UNIT', ou, ON)),
    ).toBeNull();
    expect(
      await stack.tenantTx(b.ctx, (tx) => resolver.attributesOf(tx, b.t, 'LEGAL_ENTITY', le, ON)),
    ).toBeNull();
  });

  it('ORG_UNIT returns the unit and its ancestors (self first) with its legal entity', async () => {
    const { ctx, t, seed } = tenant();
    const le = await seed.legalEntity();
    const root = await seed.orgUnit(le);
    const mid = await seed.orgUnit(le);
    const leaf = await seed.orgUnit(le);
    await seed.orgParent(mid, root);
    await seed.orgParent(leaf, mid);
    const a = await stack.tenantTx(ctx, (tx) => resolver.attributesOf(tx, t, 'ORG_UNIT', leaf, ON));
    expect(a).toEqual({ orgUnitIds: [leaf, mid, root], legalEntityId: le });
    expect(
      (await stack.tenantTx(ctx, (tx) => resolver.attributesOf(tx, t, 'ORG_UNIT', root, ON)))
        ?.orgUnitIds,
    ).toEqual([root]);
  });

  it('ancestor edges are date-effective: before start and after end the parent is not an ancestor', async () => {
    const { ctx, t, seed } = tenant();
    const le = await seed.legalEntity();
    const oldParent = await seed.orgUnit(le);
    const newParent = await seed.orgUnit(le);
    const child = await seed.orgUnit(le);
    await seed.orgParent(child, oldParent, '2020-01-01', '2026-03-01');
    await seed.orgParent(child, newParent, '2026-03-01');
    const at = (d: string) =>
      stack.tenantTx(ctx, (tx) => resolver.attributesOf(tx, t, 'ORG_UNIT', child, d));
    expect((await at('2026-02-28'))?.orgUnitIds).toEqual([child, oldParent]);
    expect((await at('2026-03-01'))?.orgUnitIds).toEqual([child, newParent]);
    expect((await at('2019-01-01'))?.orgUnitIds).toEqual([child]);
  });

  it('a hierarchy cycle (corrupt data) terminates at the depth cap instead of looping forever', async () => {
    const { ctx, t, seed } = tenant();
    const le = await seed.legalEntity();
    const x = await seed.orgUnit(le);
    const y = await seed.orgUnit(le);
    await seed.orgParent(x, y);
    await seed.orgParent(y, x);
    const a = await stack.tenantTx(ctx, (tx) => resolver.attributesOf(tx, t, 'ORG_UNIT', x, ON));
    expect(a?.orgUnitIds).toBeDefined();
    expect(a?.orgUnitIds?.length).toBeLessThanOrEqual(65);
    expect(new Set(a?.orgUnitIds)).toEqual(new Set([x, y]));
  });
});
