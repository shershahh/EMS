// Integration (needs Docker): the whole authz module composed on REAL PostgreSQL 16 (all migrations, RLS-bound
// app_rw): AuthorizationService + RoleAdminService + AssignmentAdminService + PgAuthzRepository +
// PgScopeTargetResolver + AuthzCacheInvalidator, with the system-role copies written like provisioning PV-04.
// Audit and outbox are recording stand-ins (their own packages have their own integration tests); everything
// authz owns (SQL, SoD, scope containment, optimistic locking, last-admin, invalidation) is real.
import { ProblemError, uuidv7, type TenantContext } from '@ems/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AssignmentAdminService,
  AuthorizationService,
  AuthzCacheInvalidator,
  InMemoryAuthzVersionStore,
  PgAuthzRepository,
  PgScopeTargetResolver,
  RoleAdminService,
} from '../public/index.js';
import { RecordingAudit, RecordingOutbox } from './support/fakes.js';
import { Seeder, newCtx, startStack, type Stack } from './support/pg-stack.js';

let stack: Stack;
beforeAll(async () => {
  stack = await startStack();
});
afterAll(async () => {
  await stack?.stop();
});

const NOW = new Date('2026-06-01T12:00:00Z');

async function world() {
  const tenantId = uuidv7();
  const seed = new Seeder(stack, tenantId);
  const adminRole = await seed.systemRole('TENANT_ADMIN');
  const hrAdminRole = await seed.systemRole('HR_ADMIN');
  const auditorRole = await seed.systemRole('AUDITOR');
  const adminId = await seed.user();
  await seed.assignment({ userId: adminId, roleId: adminRole });
  const repo = new PgAuthzRepository();
  const versions = new InMemoryAuthzVersionStore();
  const authz = new AuthorizationService({
    tenantTx: stack.tenantTx,
    repo,
    versions,
    now: () => NOW,
  });
  const audit = new RecordingAudit();
  const outbox = new RecordingOutbox();
  const roles = new RoleAdminService({
    tenantTx: stack.tenantTx,
    repo,
    authz,
    audit,
    outbox,
    now: () => NOW,
  });
  const assignments = new AssignmentAdminService({
    tenantTx: stack.tenantTx,
    repo,
    authz,
    facade: authz,
    targets: new PgScopeTargetResolver(),
    audit,
    outbox,
    now: () => NOW,
  });
  const as = (id: string): TenantContext => newCtx(id, tenantId);
  return {
    tenantId,
    seed,
    repo,
    versions,
    authz,
    audit,
    outbox,
    roles,
    assignments,
    admin: as(adminId),
    adminId,
    as,
    adminRole,
    hrAdminRole,
    auditorRole,
  };
}

const problemCode = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'NO_THROW';
  } catch (e) {
    return e instanceof ProblemError ? e.code : `OTHER:${(e as Error).message}`;
  }
};

describe('AuthorizationService on real data (LLD §5.4.3, §13.1 matrix)', () => {
  it('TENANT_ADMIN: allowed with step-up flag for authz.assignment.write; hasSystemRole true; no audit.event.read_ip', async () => {
    const w = await world();
    const res = { scopeAttributes: {} };
    expect(await w.authz.check(w.admin, 'authz.assignment.write', res)).toMatchObject({
      allowed: true,
      reason: 'GRANTED',
      stepUpRequired: true,
    });
    expect(await w.authz.check(w.admin, 'org.unit.read', res)).toMatchObject({
      allowed: true,
      stepUpRequired: false,
    });
    expect((await w.authz.check(w.admin, 'audit.event.read_ip', res)).reason).toBe('NO_GRANT');
    expect((await w.authz.check(w.admin, 'not.in.catalog', res)).reason).toBe('UNKNOWN_PERMISSION');
    expect(await w.authz.hasSystemRole(w.admin, 'TENANT_ADMIN')).toBe(true);
    expect(await w.authz.hasSystemRole(w.admin, 'AUDITOR')).toBe(false);
  });

  it('a user with no assignment is denied everything', async () => {
    const w = await world();
    const nobody = w.as(await w.seed.user());
    expect((await w.authz.check(nobody, 'org.unit.read', { scopeAttributes: {} })).allowed).toBe(
      false,
    );
    expect(await w.authz.scopesFor(nobody, nobody.actor.id, 'org.unit.read')).toEqual([]);
  });

  it('scoped grant: LEGAL_ENTITY grant covers its own entity and not another', async () => {
    const w = await world();
    const le1 = await w.seed.legalEntity();
    const le2 = await w.seed.legalEntity();
    const user = await w.seed.user();
    await w.seed.assignment({
      userId: user,
      roleId: w.hrAdminRole,
      scopeType: 'LEGAL_ENTITY',
      scopeId: le1,
    });
    const ctx = w.as(user);
    expect(
      (await w.authz.check(ctx, 'org.unit.read', { scopeAttributes: { legalEntityId: le1 } }))
        .allowed,
    ).toBe(true);
    expect(
      (await w.authz.check(ctx, 'org.unit.read', { scopeAttributes: { legalEntityId: le2 } }))
        .reason,
    ).toBe('OUT_OF_SCOPE');
    expect((await w.authz.check(ctx, 'org.unit.read', { scopeAttributes: {} })).reason).toBe(
      'OUT_OF_SCOPE',
    );
    expect(await w.authz.scopesFor(ctx, user, 'org.unit.read')).toEqual([
      { type: 'LEGAL_ENTITY', id: le1 },
    ]);
    expect(await w.authz.hasSystemRole(ctx, 'HR_ADMIN')).toBe(false); // system role but not at TENANT scope
  });

  it('tenant isolation: a user of tenant A holds nothing in tenant B even with the same user id', async () => {
    const a = await world();
    const b = await world();
    const ctxInB = newCtx(a.adminId, b.tenantId);
    expect((await b.authz.check(ctxInB, 'org.unit.read', { scopeAttributes: {} })).allowed).toBe(
      false,
    );
  });

  it('JOB-024: DB revocation becomes visible only after the version bump (cache) and then denies', async () => {
    const w = await world();
    const user = await w.seed.user();
    const asg = await w.seed.assignment({ userId: user, roleId: w.hrAdminRole });
    const ctx = w.as(user);
    const res = { scopeAttributes: {} };
    expect((await w.authz.check(ctx, 'org.unit.read', res)).allowed).toBe(true);

    await w.assignments.end(w.admin, asg, '2026-06-01'); // effective_to exclusive => already inactive today
    expect((await w.authz.check(ctx, 'org.unit.read', res)).allowed).toBe(true); // stale cache within TTL
    await new AuthzCacheInvalidator(w.versions, w.authz).handle(w.tenantId);
    expect((await w.authz.check(ctx, 'org.unit.read', res)).allowed).toBe(false);
  });
});

describe('RoleAdminService on real data (API-014..016, EVT-008)', () => {
  it('API-014 catalog; API-015 create persists and is readable; duplicate code -> CONFLICT_DUPLICATE', async () => {
    const w = await world();
    expect((await w.roles.listPermissions(w.admin, 'authz')).map((p) => p.key)).toEqual([
      'authz.assignment.read',
      'authz.assignment.write',
      'authz.role.read',
      'authz.role.write',
    ]);
    const r = await w.roles.createRole(w.admin, {
      code: 'PAYROLL_READ',
      name: 'Payroll',
      permissions: ['org.unit.read', 'org.entity.read'],
    });
    expect(await w.roles.getRole(w.admin, r.id)).toEqual(r);
    expect(w.audit.entries.at(-1)).toMatchObject({ action: 'authz.role.create', resourceId: r.id });
    expect(
      await problemCode(
        w.roles.createRole(w.admin, {
          code: 'PAYROLL_READ',
          name: 'Again',
          permissions: ['org.unit.read'],
        }),
      ),
    ).toBe('CONFLICT_DUPLICATE');
    const page = await w.roles.listRoles(w.admin, { status: 'ACTIVE' });
    expect(page.items.map((x) => x.code)).toEqual([
      'AUDITOR',
      'HR_ADMIN',
      'PAYROLL_READ',
      'TENANT_ADMIN',
    ]);
  });

  it('SoD at role level: a custom role with SOD-001 pair is rejected, nothing persisted', async () => {
    const w = await world();
    expect(
      await problemCode(
        w.roles.createRole(w.admin, {
          code: 'FORENSIC_ADMIN',
          name: 'x',
          permissions: ['audit.event.read_ip', 'authz.assignment.write'],
        }),
      ),
    ).toBe('AUTHZ_SOD_VIOLATION');
    expect((await w.roles.listRoles(w.admin)).items.some((r) => r.code === 'FORENSIC_ADMIN')).toBe(
      false,
    );
  });

  it('system roles are immutable through the API', async () => {
    const w = await world();
    expect(await problemCode(w.roles.updateRole(w.admin, w.hrAdminRole, 1, { name: 'x' }))).toBe(
      'DOMAIN_INVARIANT_VIOLATED',
    );
    expect(await problemCode(w.roles.archiveRole(w.admin, w.hrAdminRole, 1))).toBe(
      'DOMAIN_INVARIANT_VIOLATED',
    );
  });

  it('update with If-Match: success bumps version; stale version -> CONFLICT_VERSION_MISMATCH', async () => {
    const w = await world();
    const r = await w.roles.createRole(w.admin, {
      code: 'EDITABLE',
      name: 'n',
      permissions: ['org.unit.read'],
    });
    const v2 = await w.roles.updateRole(w.admin, r.id, 1, { name: 'New name' });
    expect(v2).toMatchObject({ name: 'New name', version: 2 });
    expect(await problemCode(w.roles.updateRole(w.admin, r.id, 1, { name: 'Lost update' }))).toBe(
      'CONFLICT_VERSION_MISMATCH',
    );
    expect((await w.roles.getRole(w.admin, r.id)).name).toBe('New name');
  });

  it('permission change emits EVT-008 ROLE_CHANGED for each active assignment only (not ended/future)', async () => {
    const w = await world();
    const r = await w.roles.createRole(w.admin, {
      code: 'FANOUT',
      name: 'n',
      permissions: ['org.unit.read'],
    });
    const u1 = await w.seed.user();
    const u2 = await w.seed.user();
    const u3 = await w.seed.user();
    const a1 = await w.seed.assignment({ userId: u1, roleId: r.id });
    const a2 = await w.seed.assignment({ userId: u2, roleId: r.id, from: '2026-01-01' });
    await w.seed.assignment({ userId: u3, roleId: r.id, from: '2026-09-01' }); // future
    await w.seed.assignment({
      userId: await w.seed.user(),
      roleId: r.id,
      from: '2025-01-01',
      to: '2026-01-01',
    }); // ended
    const before = w.outbox.events.length;
    await w.roles.updateRole(w.admin, r.id, 1, { permissions: ['org.unit.write'] });
    const emitted = w.outbox.events.slice(before);
    expect(emitted.map((e) => e.aggregateId).sort()).toEqual([a1, a2].sort());
    expect(emitted.every((e) => (e.payload as { change: string }).change === 'ROLE_CHANGED')).toBe(
      true,
    );
    expect((await w.roles.getRole(w.admin, r.id)).permissions).toEqual(['org.unit.write']);
  });

  it('archive is blocked while a future-dated assignment exists, even after it is end-dated to a later date', async () => {
    const w = await world();
    const r = await w.roles.createRole(w.admin, {
      code: 'ARCHIVABLE',
      name: 'n',
      permissions: ['org.unit.read'],
    });
    const user = await w.seed.user();
    await w.seed.assignment({ userId: user, roleId: r.id, from: '2025-01-01', to: '2026-01-01' });
    const future = await w.seed.assignment({ userId: user, roleId: r.id, from: '2026-09-01' });
    expect(await problemCode(w.roles.archiveRole(w.admin, r.id, 1))).toBe('CONFLICT_STATE');
    await w.assignments.end(w.admin, future, '2026-10-01');
    expect(await problemCode(w.roles.archiveRole(w.admin, r.id, 1))).toBe('CONFLICT_STATE'); // still future-dated until 2026-10-01
  });

  it('archive of an unassigned role succeeds, hides it from grants, and a repeat is a no-op', async () => {
    const w = await world();
    const r = await w.roles.createRole(w.admin, {
      code: 'UNUSED_ONE',
      name: 'n',
      permissions: ['org.unit.read'],
    });
    await w.roles.archiveRole(w.admin, r.id, 1);
    expect((await w.roles.getRole(w.admin, r.id)).status).toBe('ARCHIVED');
    await expect(w.roles.archiveRole(w.admin, r.id, 1)).resolves.toBeUndefined();
    expect(await problemCode(w.roles.updateRole(w.admin, r.id, 2, { name: 'x' }))).toBe(
      'CONFLICT_STATE',
    );
  });

  it('roles of other tenants are invisible: getRole -> NOT_FOUND_RESOURCE', async () => {
    const a = await world();
    const b = await world();
    const r = await a.roles.createRole(a.admin, {
      code: 'A_PRIVATE',
      name: 'n',
      permissions: ['org.unit.read'],
    });
    expect(await problemCode(b.roles.getRole(b.admin, r.id))).toBe('NOT_FOUND_RESOURCE');
  });
});

describe('AssignmentAdminService on real data (API-017..019)', () => {
  it('grants a role at TENANT scope: persisted, EVT-008 GRANTED emitted, audited, effective for authorization', async () => {
    const w = await world();
    const user = await w.seed.user();
    const a = await w.assignments.grant(w.admin, {
      userId: user,
      roleId: w.hrAdminRole,
      scopeType: 'TENANT',
      effectiveFrom: '2026-06-01',
    });
    expect(a).toMatchObject({
      userId: user,
      roleCode: 'HR_ADMIN',
      scopeType: 'TENANT',
      scopeId: null,
      grantedBy: w.adminId,
      source: 'ADMIN',
      version: 1,
    });
    expect(w.outbox.events.at(-1)).toMatchObject({
      aggregateId: a.id,
      payload: { change: 'GRANTED', userId: user },
    });
    expect(w.audit.entries.at(-1)).toMatchObject({
      action: 'authz.assignment.grant',
      resourceId: a.id,
    });
    expect(
      (await w.authz.check(w.as(user), 'org.unit.read', { scopeAttributes: {} })).allowed,
    ).toBe(true);
  });

  it('grant with an ORG_UNIT scope resolves the target through the org tables', async () => {
    const w = await world();
    const le = await w.seed.legalEntity();
    const unit = await w.seed.orgUnit(le);
    const user = await w.seed.user();
    const r = await w.roles.createRole(w.admin, {
      code: 'UNIT_READER',
      name: 'n',
      permissions: ['org.unit.read'],
    });
    const a = await w.assignments.grant(w.admin, {
      userId: user,
      roleId: r.id,
      scopeType: 'ORG_UNIT',
      scopeId: unit,
      effectiveFrom: '2026-06-01',
    });
    expect(a.scopeId).toBe(unit);
    expect(
      await problemCode(
        w.assignments.grant(w.admin, {
          userId: user,
          roleId: r.id,
          scopeType: 'ORG_UNIT',
          scopeId: uuidv7(),
          effectiveFrom: '2026-06-01',
        }),
      ),
    ).toBe('VALIDATION_FAILED');
  });

  it('an ORG_UNIT-scoped grantor can grant within the subtree only (scope authority), never tenant-wide', async () => {
    const w = await world();
    const le = await w.seed.legalEntity();
    const parent = await w.seed.orgUnit(le);
    const child = await w.seed.orgUnit(le);
    const other = await w.seed.orgUnit(le);
    await w.seed.orgParent(child, parent);
    const grantor = await w.seed.user();
    await w.seed.assignment({
      userId: grantor,
      roleId: w.hrAdminRole,
      scopeType: 'ORG_UNIT',
      scopeId: parent,
    });
    const g = w.as(grantor);
    const r = await w.roles.createRole(w.admin, {
      code: 'UNIT_VIEWER',
      name: 'n',
      permissions: ['org.unit.read'],
    });
    const t1 = await w.seed.user();
    const t2 = await w.seed.user();
    const t3 = await w.seed.user();
    await expect(
      w.assignments.grant(g, {
        userId: t1,
        roleId: r.id,
        scopeType: 'ORG_UNIT',
        scopeId: child,
        effectiveFrom: '2026-06-01',
      }),
    ).resolves.toBeDefined();
    expect(
      await problemCode(
        w.assignments.grant(g, {
          userId: t2,
          roleId: r.id,
          scopeType: 'ORG_UNIT',
          scopeId: other,
          effectiveFrom: '2026-06-01',
        }),
      ),
    ).toBe('AUTHZ_FORBIDDEN');
    expect(
      await problemCode(
        w.assignments.grant(g, {
          userId: t3,
          roleId: r.id,
          scopeType: 'TENANT',
          effectiveFrom: '2026-06-01',
        }),
      ),
    ).toBe('AUTHZ_FORBIDDEN');
  });

  it('negative: self-grant, user of another tenant, unknown role, grantor without permission', async () => {
    const w = await world();
    const other = await world();
    const foreignUser = await other.seed.user();
    expect(
      await problemCode(
        w.assignments.grant(w.admin, {
          userId: w.adminId,
          roleId: w.hrAdminRole,
          scopeType: 'TENANT',
          effectiveFrom: '2026-06-01',
        }),
      ),
    ).toBe('AUTHZ_SOD_VIOLATION');
    expect(
      await problemCode(
        w.assignments.grant(w.admin, {
          userId: foreignUser,
          roleId: w.hrAdminRole,
          scopeType: 'TENANT',
          effectiveFrom: '2026-06-01',
        }),
      ),
    ).toBe('NOT_FOUND_RESOURCE');
    const user = await w.seed.user();
    expect(
      await problemCode(
        w.assignments.grant(w.admin, {
          userId: user,
          roleId: uuidv7(),
          scopeType: 'TENANT',
          effectiveFrom: '2026-06-01',
        }),
      ),
    ).toBe('NOT_FOUND_RESOURCE');
    const powerless = w.as(await w.seed.user());
    expect(
      await problemCode(
        w.assignments.grant(powerless, {
          userId: user,
          roleId: w.hrAdminRole,
          scopeType: 'TENANT',
          effectiveFrom: '2026-06-01',
        }),
      ),
    ).toBe('AUTHZ_FORBIDDEN');
  });

  it('scope assignability: TENANT-only role cannot be granted at ORG_UNIT scope', async () => {
    const w = await world();
    const le = await w.seed.legalEntity();
    const unit = await w.seed.orgUnit(le);
    const user = await w.seed.user();
    const r = await w.roles.createRole(w.admin, {
      code: 'TENANT_ONLY',
      name: 'n',
      permissions: ['authz.role.read'],
    }); // assignable: TENANT
    expect(
      await problemCode(
        w.assignments.grant(w.admin, {
          userId: user,
          roleId: r.id,
          scopeType: 'ORG_UNIT',
          scopeId: unit,
          effectiveFrom: '2026-06-01',
        }),
      ),
    ).toBe('DOMAIN_INVARIANT_VIOLATED');
  });

  it('SoD SOD-001 across roles: AUDITOR holder cannot also be granted a role with authz.assignment.write', async () => {
    const w = await world();
    const user = await w.seed.user();
    await w.seed.assignment({ userId: user, roleId: w.auditorRole });
    expect(
      await problemCode(
        w.assignments.grant(w.admin, {
          userId: user,
          roleId: w.hrAdminRole,
          scopeType: 'TENANT',
          effectiveFrom: '2026-06-01',
        }),
      ),
    ).toBe('AUTHZ_SOD_VIOLATION');
  });

  it('SoD SOD-002 exception: WORKFLOW_DESIGNER + AUDITOR (publish + verify) is rejected; TENANT_ADMIN holds both legitimately', async () => {
    const w = await world();
    const designer = await w.seed.systemRole('WORKFLOW_DESIGNER');
    const user = await w.seed.user();
    await w.seed.assignment({ userId: user, roleId: w.auditorRole });
    expect(
      await problemCode(
        w.assignments.grant(w.admin, {
          userId: user,
          roleId: designer,
          scopeType: 'TENANT',
          effectiveFrom: '2026-06-01',
        }),
      ),
    ).toBe('AUTHZ_SOD_VIOLATION');
    // TENANT_ADMIN carries both sides of SOD-002 (matrix) and is exempt:
    const second = await w.seed.user();
    await expect(
      w.assignments.grant(w.admin, {
        userId: second,
        roleId: w.adminRole,
        scopeType: 'TENANT',
        effectiveFrom: '2026-06-01',
      }),
    ).resolves.toBeDefined();
  });

  it('overlapping assignment of the same role+scope -> CONFLICT_DUPLICATE (DB exclusion constraint), nothing emitted', async () => {
    const w = await world();
    const user = await w.seed.user();
    await w.assignments.grant(w.admin, {
      userId: user,
      roleId: w.hrAdminRole,
      scopeType: 'TENANT',
      effectiveFrom: '2026-06-01',
    });
    const before = w.outbox.events.length;
    expect(
      await problemCode(
        w.assignments.grant(w.admin, {
          userId: user,
          roleId: w.hrAdminRole,
          scopeType: 'TENANT',
          effectiveFrom: '2026-08-01',
        }),
      ),
    ).toBe('CONFLICT_DUPLICATE');
    expect(w.outbox.events.length).toBe(before);
  });

  it('end (API-019): sets effective_to, bumps version, emits ENDED; stale version and re-extension are rejected', async () => {
    const w = await world();
    const user = await w.seed.user();
    const a = await w.assignments.grant(w.admin, {
      userId: user,
      roleId: w.hrAdminRole,
      scopeType: 'TENANT',
      effectiveFrom: '2026-06-01',
    });
    expect(await problemCode(w.assignments.end(w.admin, a.id, '2026-12-31', 9))).toBe(
      'CONFLICT_VERSION_MISMATCH',
    );
    const ended = await w.assignments.end(w.admin, a.id, '2026-12-31', 1);
    expect(ended).toMatchObject({ effectiveTo: '2026-12-31', version: 2 });
    expect(w.outbox.events.at(-1)).toMatchObject({
      payload: { change: 'ENDED', assignmentId: a.id },
    });
    expect(await problemCode(w.assignments.end(w.admin, a.id, '2027-06-01'))).toBe(
      'CONFLICT_STATE',
    );
    expect(await problemCode(w.assignments.end(w.admin, uuidv7(), '2026-12-31'))).toBe(
      'NOT_FOUND_RESOURCE',
    );
  });

  it('last active TENANT_ADMIN cannot be ended (DOMAIN_LAST_ADMIN); with a second admin it can', async () => {
    const w = await world();
    const adminAsg = (await w.assignments.list(w.admin, { userId: w.adminId })).items[0];
    expect(adminAsg?.roleCode).toBe('TENANT_ADMIN');
    expect(await problemCode(w.assignments.end(w.admin, adminAsg?.id ?? '', '2026-12-31'))).toBe(
      'DOMAIN_LAST_ADMIN',
    );

    const second = await w.seed.user();
    await w.assignments.grant(w.admin, {
      userId: second,
      roleId: w.adminRole,
      scopeType: 'TENANT',
      effectiveFrom: '2026-06-01',
    });
    await expect(
      w.assignments.end(w.admin, adminAsg?.id ?? '', '2026-12-31'),
    ).resolves.toMatchObject({ effectiveTo: '2026-12-31' });
  });

  it('a SUSPENDED second admin does not count towards the last-admin guard', async () => {
    const w = await world();
    const suspended = await w.seed.user('SUSPENDED');
    await w.seed.assignment({ userId: suspended, roleId: w.adminRole });
    const adminAsg = (await w.assignments.list(w.admin, { userId: w.adminId })).items[0];
    expect(await problemCode(w.assignments.end(w.admin, adminAsg?.id ?? '', '2026-12-31'))).toBe(
      'DOMAIN_LAST_ADMIN',
    );
  });

  it('API-017 list: filters and cursor pagination over real rows; other tenant rows never appear', async () => {
    const w = await world();
    const other = await world();
    const user = await w.seed.user();
    const r1 = await w.roles.createRole(w.admin, {
      code: 'LIST_A',
      name: 'n',
      permissions: ['org.unit.read'],
    });
    const r2 = await w.roles.createRole(w.admin, {
      code: 'LIST_B',
      name: 'n',
      permissions: ['org.unit.write'],
    });
    await w.assignments.grant(w.admin, {
      userId: user,
      roleId: r1.id,
      scopeType: 'TENANT',
      effectiveFrom: '2026-06-01',
    });
    await w.assignments.grant(w.admin, {
      userId: user,
      roleId: r2.id,
      scopeType: 'TENANT',
      effectiveFrom: '2026-06-01',
    });
    const all = await w.assignments.list(w.admin, { userId: user, limit: 1 });
    expect(all.items).toHaveLength(1);
    expect(all.nextCursor).toBe(all.items[0]?.id);
    const rest = await w.assignments.list(w.admin, {
      userId: user,
      limit: 1,
      cursor: all.nextCursor ?? '',
    });
    expect(rest.items).toHaveLength(1);
    expect(rest.nextCursor).toBeNull();
    expect(rest.items[0]?.id).not.toBe(all.items[0]?.id);
    expect((await w.assignments.list(w.admin, { roleId: r1.id })).items).toHaveLength(1);
    const foreign = await other.assignments.list(other.admin, {});
    expect(foreign.items.every((x) => x.userId !== user)).toBe(true);
  });
});
