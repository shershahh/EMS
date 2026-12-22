// RoleAdminService — API-014/015/016, EVT-008 ROLE_CHANGED fan-out, SoD (SOD-001/002), optimistic locking.
import { ProblemError, uuidv7 } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import {
  AuthorizationService,
  InMemoryAuthzVersionStore,
  RoleAdminService,
  type RoleRecord,
} from '../public/index.js';
import {
  FakeRepo,
  RecordingAudit,
  RecordingOutbox,
  ctxOf,
  def,
  passThroughTx,
} from './support/fakes.js';

function setup() {
  const repo = new FakeRepo();
  repo.catalog = [
    def('org.unit.read'),
    def('org.unit.write'),
    def('audit.event.read_ip', { module: 'audit', assignableScopes: ['TENANT'] }),
    def('authz.assignment.write', { module: 'authz', stepUp: true }),
    def('audit.event.verify', { module: 'audit' }),
    def('workflow.definition.publish', { module: 'workflow' }),
  ];
  repo.sod = [
    {
      id: 'SOD-001',
      permissionA: 'audit.event.read_ip',
      permissionB: 'authz.assignment.write',
      description: '',
    },
    {
      id: 'SOD-002',
      permissionA: 'audit.event.verify',
      permissionB: 'workflow.definition.publish',
      description: '',
    },
  ];
  const authz = new AuthorizationService({
    tenantTx: passThroughTx,
    repo,
    versions: new InMemoryAuthzVersionStore(),
  });
  const audit = new RecordingAudit();
  const outbox = new RecordingOutbox();
  const svc = new RoleAdminService({
    tenantTx: passThroughTx,
    repo,
    authz,
    audit,
    outbox,
    now: () => new Date('2026-06-01T00:00:00Z'),
  });
  return { repo, svc, audit, outbox, ctx: ctxOf() };
}

const role = (over: Partial<RoleRecord> = {}): RoleRecord => ({
  id: uuidv7(),
  code: 'CUSTOM_ONE',
  name: 'Custom',
  isSystem: false,
  status: 'ACTIVE',
  version: 1,
  permissions: ['org.unit.read'],
  ...over,
});

const problem = async (p: Promise<unknown>): Promise<ProblemError> => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ProblemError) return e;
    throw e;
  }
  throw new Error('expected ProblemError, none thrown');
};

describe('API-014 listPermissions', () => {
  it('returns the catalog sorted by key and filters by module', async () => {
    const { svc, ctx } = setup();
    const all = await svc.listPermissions(ctx);
    expect(all.map((p) => p.key)).toEqual([...all.map((p) => p.key)].sort());
    expect((await svc.listPermissions(ctx, 'audit')).map((p) => p.key)).toEqual([
      'audit.event.read_ip',
      'audit.event.verify',
    ]);
    expect(await svc.listPermissions(ctx, 'nope')).toEqual([]);
  });
});

describe('API-015 createRole', () => {
  it('creates a custom ACTIVE role v1 with sorted de-duplicated permissions, audited', async () => {
    const { svc, repo, audit, ctx } = setup();
    const r = await svc.createRole(ctx, {
      code: 'PAYROLL_VIEW',
      name: '  Payroll viewer ',
      permissions: ['org.unit.write', 'org.unit.read', 'org.unit.read'],
    });
    expect(r).toMatchObject({
      code: 'PAYROLL_VIEW',
      name: 'Payroll viewer',
      isSystem: false,
      status: 'ACTIVE',
      version: 1,
      permissions: ['org.unit.read', 'org.unit.write'],
    });
    expect(repo.roles).toHaveLength(1);
    expect(audit.entries).toEqual([
      { action: 'authz.role.create', resourceType: 'role', resourceId: r.id, sourceChannel: 'API' },
    ]);
  });

  it.each(['lower', 'A', '1ABC', 'HAS SPACE', 'X'.repeat(42), ''])(
    'rejects invalid code %j',
    async (code) => {
      const { svc, ctx } = setup();
      const e = await problem(
        svc.createRole(ctx, { code, name: 'n', permissions: ['org.unit.read'] }),
      );
      expect(e.code).toBe('VALIDATION_FAILED');
      expect(e.errors?.[0]?.path).toBe('code');
    },
  );

  it.each(['', '   ', 'x'.repeat(201)])('rejects invalid name %j', async (name) => {
    const { svc, ctx } = setup();
    const e = await problem(
      svc.createRole(ctx, { code: 'OKAY', name, permissions: ['org.unit.read'] }),
    );
    expect(e.code).toBe('VALIDATION_FAILED');
  });

  it('rejects an empty permission set', async () => {
    const { svc, ctx } = setup();
    expect(
      (await problem(svc.createRole(ctx, { code: 'OKAY', name: 'n', permissions: [] }))).code,
    ).toBe('VALIDATION_FAILED');
  });

  it('rejects permissions outside the catalog (including grammar-invalid) listing each', async () => {
    const { svc, ctx, repo } = setup();
    const e = await problem(
      svc.createRole(ctx, {
        code: 'OKAY',
        name: 'n',
        permissions: ['org.unit.read', 'made.up.perm', 'BAD'],
      }),
    );
    expect(e.code).toBe('VALIDATION_FAILED');
    expect(e.errors?.map((x) => x.message)).toEqual([
      'Unknown permission made.up.perm',
      'Unknown permission BAD',
    ]);
    expect(repo.roles).toHaveLength(0);
  });

  it('rejects a role holding both sides of SOD-001 with AUTHZ_SOD_VIOLATION', async () => {
    const { svc, ctx, repo } = setup();
    const e = await problem(
      svc.createRole(ctx, {
        code: 'SUPER',
        name: 'n',
        permissions: ['audit.event.read_ip', 'authz.assignment.write'],
      }),
    );
    expect(e.code).toBe('AUTHZ_SOD_VIOLATION');
    expect(e.detail).toContain('SOD-001');
    expect(repo.roles).toHaveLength(0);
  });

  it('a custom role cannot hold SOD-002 either (the TENANT_ADMIN exception is for system roles only)', async () => {
    const { svc, ctx } = setup();
    const e = await problem(
      svc.createRole(ctx, {
        code: 'PUBLISHER',
        name: 'n',
        permissions: ['audit.event.verify', 'workflow.definition.publish'],
      }),
    );
    expect(e.code).toBe('AUTHZ_SOD_VIOLATION');
  });

  it('duplicate code (unique violation 23505) -> CONFLICT_DUPLICATE', async () => {
    const { svc, ctx } = setup();
    const input = { code: 'DUP_ROLE', name: 'n', permissions: ['org.unit.read'] };
    await svc.createRole(ctx, input);
    expect((await problem(svc.createRole(ctx, input))).code).toBe('CONFLICT_DUPLICATE');
  });
});

describe('API-015/016 reads', () => {
  it('lists sorted by code with status filter and keyset pagination; limit clamped', async () => {
    const { svc, repo, ctx } = setup();
    repo.roles = ['C_ROLE', 'A_ROLE', 'B_ROLE', 'D_ROLE'].map((code) => role({ code }));
    repo.roles[3] = role({ code: 'D_ROLE', status: 'ARCHIVED' });
    const p1 = await svc.listRoles(ctx, { limit: 2 });
    expect(p1.items.map((r) => r.code)).toEqual(['A_ROLE', 'B_ROLE']);
    expect(p1.nextCursor).toBe('B_ROLE');
    const p2 = await svc.listRoles(ctx, { limit: 2, cursor: p1.nextCursor ?? '' });
    expect(p2.items.map((r) => r.code)).toEqual(['C_ROLE', 'D_ROLE']);
    expect(p2.nextCursor).toBeNull();
    expect((await svc.listRoles(ctx, { status: 'ARCHIVED' })).items.map((r) => r.code)).toEqual([
      'D_ROLE',
    ]);
    expect((await svc.listRoles(ctx, { limit: 0 })).items).toHaveLength(1); // clamped to >= 1
    expect((await svc.listRoles(ctx, { limit: 9999 })).items).toHaveLength(4); // clamped to <= 200
  });

  it('getRole returns the role or NOT_FOUND_RESOURCE', async () => {
    const { svc, repo, ctx } = setup();
    const r = role();
    repo.roles = [r];
    expect(await svc.getRole(ctx, r.id)).toEqual(r);
    expect((await problem(svc.getRole(ctx, uuidv7()))).code).toBe('NOT_FOUND_RESOURCE');
  });
});

describe('API-016 updateRole', () => {
  it('requires name or permissions', async () => {
    const { svc, ctx } = setup();
    expect((await problem(svc.updateRole(ctx, uuidv7(), 1, {}))).code).toBe('VALIDATION_FAILED');
  });

  it('renames without emitting events; bumps version; audited', async () => {
    const { svc, repo, outbox, audit, ctx } = setup();
    const r = role();
    repo.roles = [r];
    const out = await svc.updateRole(ctx, r.id, 1, { name: 'Renamed' });
    expect(out).toMatchObject({ name: 'Renamed', version: 2 });
    expect(outbox.events).toHaveLength(0);
    expect(audit.entries[0]?.action).toBe('authz.role.update');
  });

  it('permission change emits one EVT-008 ROLE_CHANGED per affected active assignment', async () => {
    const { svc, repo, outbox, ctx } = setup();
    const r = role();
    repo.roles = [r];
    const mk = (userId: string) => ({
      id: uuidv7(),
      userId,
      roleId: r.id,
      roleCode: r.code,
      scopeType: 'TENANT' as const,
      scopeId: null,
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
      grantedBy: 'x',
      source: 'ADMIN' as const,
      version: 1,
    });
    repo.assignments = [mk(uuidv7()), mk(uuidv7())];
    await svc.updateRole(ctx, r.id, 1, { permissions: ['org.unit.write'] });
    expect(outbox.events).toHaveLength(2);
    for (const [i, e] of outbox.events.entries()) {
      expect(e).toMatchObject({
        aggregateType: 'role_assignment',
        eventType: 'authz.role_assignment.changed',
        eventVersion: 1,
        payload: { change: 'ROLE_CHANGED', roleId: r.id },
      });
      expect(e.aggregateId).toBe(repo.assignments[i]?.id);
    }
  });

  it('system roles are immutable (DOMAIN_INVARIANT_VIOLATED, rule system_role_immutable)', async () => {
    const { svc, repo, ctx } = setup();
    const r = role({ isSystem: true, code: 'TENANT_ADMIN' });
    repo.roles = [r];
    const e = await problem(svc.updateRole(ctx, r.id, 1, { name: 'x' }));
    expect(e.code).toBe('DOMAIN_INVARIANT_VIOLATED');
    expect(e.title).toContain('system_role_immutable');
  });

  it('stale If-Match version -> CONFLICT_VERSION_MISMATCH and nothing is changed or emitted', async () => {
    const { svc, repo, outbox, ctx } = setup();
    const r = role({ version: 3 });
    repo.roles = [r];
    expect(
      (await problem(svc.updateRole(ctx, r.id, 2, { permissions: ['org.unit.write'] }))).code,
    ).toBe('CONFLICT_VERSION_MISMATCH');
    expect(repo.roles[0]).toEqual(r);
    expect(outbox.events).toHaveLength(0);
  });

  it('archived role -> CONFLICT_STATE; unknown role -> NOT_FOUND_RESOURCE', async () => {
    const { svc, repo, ctx } = setup();
    const r = role({ status: 'ARCHIVED' });
    repo.roles = [r];
    expect((await problem(svc.updateRole(ctx, r.id, 1, { name: 'x' }))).code).toBe(
      'CONFLICT_STATE',
    );
    expect((await problem(svc.updateRole(ctx, uuidv7(), 1, { name: 'x' }))).code).toBe(
      'NOT_FOUND_RESOURCE',
    );
  });

  it('SoD-violating permission set is rejected on update', async () => {
    const { svc, repo, ctx } = setup();
    const r = role();
    repo.roles = [r];
    const e = await problem(
      svc.updateRole(ctx, r.id, 1, {
        permissions: ['audit.event.read_ip', 'authz.assignment.write'],
      }),
    );
    expect(e.code).toBe('AUTHZ_SOD_VIOLATION');
  });
});

describe('API-016 archiveRole', () => {
  it('archives an unassigned custom role (audited)', async () => {
    const { svc, repo, audit, ctx } = setup();
    const r = role();
    repo.roles = [r];
    await svc.archiveRole(ctx, r.id, 1);
    expect(repo.roles[0]).toMatchObject({ status: 'ARCHIVED', version: 2 });
    expect(audit.entries[0]?.action).toBe('authz.role.archive');
  });

  it('blocked while assigned (CONFLICT_STATE)', async () => {
    const { svc, repo, ctx } = setup();
    const r = role();
    repo.roles = [r];
    repo.assignments = [
      {
        id: uuidv7(),
        userId: uuidv7(),
        roleId: r.id,
        roleCode: r.code,
        scopeType: 'TENANT',
        scopeId: null,
        effectiveFrom: '2026-01-01',
        effectiveTo: null,
        grantedBy: 'x',
        source: 'ADMIN',
        version: 1,
      },
    ];
    expect((await problem(svc.archiveRole(ctx, r.id, 1))).code).toBe('CONFLICT_STATE');
    expect(repo.roles[0]?.status).toBe('ACTIVE');
  });

  it('is idempotent for an already archived role, even with a stale version', async () => {
    const { svc, repo, audit, ctx } = setup();
    const r = role({ status: 'ARCHIVED', version: 5 });
    repo.roles = [r];
    await svc.archiveRole(ctx, r.id, 1);
    expect(audit.entries).toHaveLength(0);
  });

  it('system role cannot be archived; stale version rejected; unknown role 404', async () => {
    const { svc, repo, ctx } = setup();
    const sys = role({ isSystem: true });
    const cust = role({ code: 'OTHER_ONE', version: 2 });
    repo.roles = [sys, cust];
    expect((await problem(svc.archiveRole(ctx, sys.id, 1))).code).toBe('DOMAIN_INVARIANT_VIOLATED');
    expect((await problem(svc.archiveRole(ctx, cust.id, 1))).code).toBe(
      'CONFLICT_VERSION_MISMATCH',
    );
    expect((await problem(svc.archiveRole(ctx, uuidv7(), 1))).code).toBe('NOT_FOUND_RESOURCE');
  });
});
