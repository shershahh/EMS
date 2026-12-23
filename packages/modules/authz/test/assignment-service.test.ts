// AssignmentAdminService — API-017/018/019, EVT-008 GRANTED/ENDED, no self-grant, scope authority,
// scope assignability, SoD (SOD-001, SOD-002 TENANT_ADMIN exception), last-admin guard, DB error mapping.
import { ProblemError, uuidv7 } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import {
  AssignmentAdminService,
  AuthorizationService,
  InMemoryAuthzVersionStore,
  type AssignmentRecord,
  type GrantRow,
  type RoleRecord,
} from '../public/index.js';
import {
  FakeRepo,
  FakeResolver,
  RecordingAudit,
  RecordingOutbox,
  ctxOf,
  def,
  passThroughTx,
} from './support/fakes.js';

const grantRow = (
  permissionKey: string,
  scopeType: GrantRow['scopeType'],
  scopeId: string | null,
  roleCode = 'X',
  sys = false,
): GrantRow => ({ permissionKey, scopeType, scopeId, roleCode, roleIsSystem: sys });

function setup() {
  const repo = new FakeRepo();
  repo.catalog = [
    def('org.unit.read'),
    def('authz.assignment.write', { stepUp: true }),
    def('audit.event.read_ip', { assignableScopes: ['TENANT'] }),
    def('audit.event.verify', { assignableScopes: ['TENANT'] }),
    def('workflow.definition.publish', { assignableScopes: ['TENANT'] }),
    def('authz.role.read', { assignableScopes: ['TENANT'] }),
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
    now: () => new Date('2026-06-01T00:00:00Z'),
  });
  const targets = new FakeResolver();
  const audit = new RecordingAudit();
  const outbox = new RecordingOutbox();
  const svc = new AssignmentAdminService({
    tenantTx: passThroughTx,
    repo,
    authz,
    facade: authz,
    targets,
    audit,
    outbox,
    now: () => new Date('2026-06-01T00:00:00Z'),
  });
  const actorId = uuidv7();
  const ctx = ctxOf(actorId);
  // Actor is a tenant-wide assignment administrator unless a test overrides it.
  repo.grantsByUser.set(actorId, [grantRow('authz.assignment.write', 'TENANT', null)]);
  const userId = uuidv7();
  repo.users.add(userId);
  const r: RoleRecord = {
    id: uuidv7(),
    code: 'REPORT_VIEWER',
    name: 'n',
    isSystem: false,
    status: 'ACTIVE',
    version: 1,
    permissions: ['org.unit.read'],
  };
  repo.roles = [r];
  return { repo, svc, targets, audit, outbox, ctx, actorId, userId, role: r };
}

const problem = async (p: Promise<unknown>): Promise<ProblemError> => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ProblemError) return e;
    throw e;
  }
  throw new Error('expected ProblemError, none thrown');
};

describe('API-018 grant: validation', () => {
  it.each([
    ['userId not uuid', { userId: 'nope' }, 'userId'],
    ['roleId not uuid', { roleId: 'nope' }, 'roleId'],
    ['unknown scopeType', { scopeType: 'GALAXY' as never }, 'scopeType'],
    ['TENANT with a scopeId', { scopeType: 'TENANT' as const, scopeId: uuidv7() }, 'scopeId'],
    ['SELF with a scopeId', { scopeType: 'SELF' as const, scopeId: uuidv7() }, 'scopeId'],
    ['ORG_UNIT without scopeId', { scopeType: 'ORG_UNIT' as const }, 'scopeId'],
    ['scopeId not uuid', { scopeType: 'ORG_UNIT' as const, scopeId: 'x' }, 'scopeId'],
    ['effectiveFrom bad format', { effectiveFrom: '01/06/2026' }, 'effectiveFrom'],
    ['effectiveFrom impossible date', { effectiveFrom: '2026-02-30' }, 'effectiveFrom'],
    ['effectiveTo bad', { effectiveTo: '2026-13-01' }, 'effectiveTo'],
    [
      'effectiveTo equal to effectiveFrom',
      { effectiveFrom: '2026-06-01', effectiveTo: '2026-06-01' },
      'effectiveTo',
    ],
    [
      'effectiveTo before effectiveFrom',
      { effectiveFrom: '2026-06-01', effectiveTo: '2026-05-01' },
      'effectiveTo',
    ],
  ])('%s -> VALIDATION_FAILED on %s', async (_n, over, path) => {
    const { svc, ctx, userId, role, repo } = setup();
    const e = await problem(
      svc.grant(ctx, {
        userId,
        roleId: role.id,
        scopeType: 'TENANT',
        effectiveFrom: '2026-06-01',
        ...over,
      }),
    );
    expect(e.code).toBe('VALIDATION_FAILED');
    expect(e.errors?.[0]?.path).toBe(path);
    expect(repo.assignments).toHaveLength(0);
  });

  it('no self-grant: granting to oneself -> AUTHZ_SOD_VIOLATION (case-insensitive id)', async () => {
    const { svc, ctx, actorId, role } = setup();
    for (const u of [actorId, actorId.toUpperCase()]) {
      const e = await problem(
        svc.grant(ctx, {
          userId: u,
          roleId: role.id,
          scopeType: 'TENANT',
          effectiveFrom: '2026-06-01',
        }),
      );
      expect(e.code).toBe('AUTHZ_SOD_VIOLATION');
    }
  });
});

describe('API-018 grant: authorization of the grantor and targets', () => {
  const base = (s: ReturnType<typeof setup>) => ({
    userId: s.userId,
    roleId: s.role.id,
    scopeType: 'TENANT' as const,
    effectiveFrom: '2026-06-01',
  });

  it('unknown user -> NOT_FOUND_RESOURCE', async () => {
    const s = setup();
    s.repo.users.clear();
    expect((await problem(s.svc.grant(s.ctx, base(s)))).code).toBe('NOT_FOUND_RESOURCE');
  });
  it('unknown or archived role -> NOT_FOUND_RESOURCE', async () => {
    const s = setup();
    expect((await problem(s.svc.grant(s.ctx, { ...base(s), roleId: uuidv7() }))).code).toBe(
      'NOT_FOUND_RESOURCE',
    );
    s.repo.roles = [{ ...s.role, status: 'ARCHIVED' }];
    expect((await problem(s.svc.grant(s.ctx, base(s)))).code).toBe('NOT_FOUND_RESOURCE');
  });
  it('grantor without authz.assignment.write -> AUTHZ_FORBIDDEN, nothing written', async () => {
    const s = setup();
    s.repo.grantsByUser.set(s.actorId, []);
    expect((await problem(s.svc.grant(s.ctx, base(s)))).code).toBe('AUTHZ_FORBIDDEN');
    expect(s.repo.assignments).toHaveLength(0);
    expect(s.outbox.events).toHaveLength(0);
  });
  it('an ORG_UNIT-scoped grantor cannot grant TENANT scope (no privilege escalation)', async () => {
    const s = setup();
    s.repo.grantsByUser.set(s.actorId, [grantRow('authz.assignment.write', 'ORG_UNIT', uuidv7())]);
    expect((await problem(s.svc.grant(s.ctx, base(s)))).code).toBe('AUTHZ_FORBIDDEN');
  });
  it('an ORG_UNIT grantor may grant inside its subtree but not in a sibling unit', async () => {
    const s = setup();
    const mine = uuidv7();
    const child = uuidv7();
    const sibling = uuidv7();
    s.repo.grantsByUser.set(s.actorId, [grantRow('authz.assignment.write', 'ORG_UNIT', mine)]);
    s.targets.known.set(child, { orgUnitIds: [child, mine] });
    s.targets.known.set(sibling, { orgUnitIds: [sibling] });
    const ok = await s.svc.grant(s.ctx, { ...base(s), scopeType: 'ORG_UNIT', scopeId: child });
    expect(ok.scopeId).toBe(child);
    const other = uuidv7();
    s.repo.users.add(other);
    const e = await problem(
      s.svc.grant(s.ctx, { ...base(s), scopeType: 'ORG_UNIT', scopeId: sibling, userId: other }),
    );
    expect(e.code).toBe('AUTHZ_FORBIDDEN');
  });
  it('scope target that does not exist -> VALIDATION_FAILED on scopeId', async () => {
    const s = setup();
    const e = await problem(
      s.svc.grant(s.ctx, { ...base(s), scopeType: 'ORG_UNIT', scopeId: uuidv7() }),
    );
    expect(e.code).toBe('VALIDATION_FAILED');
    expect(e.errors?.[0]).toMatchObject({ path: 'scopeId', code: 'not_found' });
  });
  it('scope not assignable for the role permissions -> DOMAIN_INVARIANT_VIOLATED scope_not_assignable', async () => {
    const s = setup();
    s.repo.roles = [{ ...s.role, permissions: ['authz.role.read'] }]; // TENANT-only permission
    const unit = uuidv7();
    s.targets.known.set(unit, { orgUnitIds: [unit] });
    const e = await problem(
      s.svc.grant(s.ctx, { ...base(s), scopeType: 'ORG_UNIT', scopeId: unit }),
    );
    expect(e.code).toBe('DOMAIN_INVARIANT_VIOLATED');
    expect(e.title).toContain('scope_not_assignable');
  });
  it('a role with no permissions is not assignable anywhere (fail closed)', async () => {
    const s = setup();
    s.repo.roles = [{ ...s.role, permissions: [] }];
    expect((await problem(s.svc.grant(s.ctx, base(s)))).code).toBe('DOMAIN_INVARIANT_VIOLATED');
  });
});

describe('API-018 grant: separation of duties', () => {
  it('SOD-001: user already holding audit.event.read_ip cannot be given authz.assignment.write', async () => {
    const s = setup();
    s.repo.grantsByUser.set(s.userId, [grantRow('audit.event.read_ip', 'TENANT', null, 'AUDITOR')]);
    s.repo.roles = [{ ...s.role, code: 'ASSIGNER', permissions: ['authz.assignment.write'] }];
    const e = await problem(
      s.svc.grant(s.ctx, {
        userId: s.userId,
        roleId: s.role.id,
        scopeType: 'TENANT',
        effectiveFrom: '2026-06-01',
      }),
    );
    expect(e.code).toBe('AUTHZ_SOD_VIOLATION');
    expect(e.detail).toContain('SOD-001');
    expect(s.repo.assignments).toHaveLength(0);
  });
  it('SOD-002 combined across two roles is rejected for a non-admin', async () => {
    const s = setup();
    s.repo.grantsByUser.set(s.userId, [grantRow('audit.event.verify', 'TENANT', null, 'AUDITOR')]);
    s.repo.roles = [{ ...s.role, code: 'PUBLISHER', permissions: ['workflow.definition.publish'] }];
    const e = await problem(
      s.svc.grant(s.ctx, {
        userId: s.userId,
        roleId: s.role.id,
        scopeType: 'TENANT',
        effectiveFrom: '2026-06-01',
      }),
    );
    expect(e.code).toBe('AUTHZ_SOD_VIOLATION');
    expect(e.detail).toContain('SOD-002');
  });
  it('SOD-002 is allowed when the new role is TENANT_ADMIN', async () => {
    const s = setup();
    s.repo.grantsByUser.set(s.userId, [grantRow('audit.event.verify', 'TENANT', null, 'AUDITOR')]);
    s.repo.roles = [
      {
        ...s.role,
        code: 'TENANT_ADMIN',
        isSystem: true,
        permissions: ['workflow.definition.publish', 'audit.event.verify'],
      },
    ];
    const a = await s.svc.grant(s.ctx, {
      userId: s.userId,
      roleId: s.role.id,
      scopeType: 'TENANT',
      effectiveFrom: '2026-06-01',
    });
    expect(a.roleCode).toBe('TENANT_ADMIN');
  });
  it('SOD-002 is allowed when the user already holds the system TENANT_ADMIN role', async () => {
    const s = setup();
    s.repo.grantsByUser.set(s.userId, [
      grantRow('audit.event.verify', 'TENANT', null, 'TENANT_ADMIN', true),
    ]);
    s.repo.roles = [{ ...s.role, code: 'PUBLISHER', permissions: ['workflow.definition.publish'] }];
    await expect(
      s.svc.grant(s.ctx, {
        userId: s.userId,
        roleId: s.role.id,
        scopeType: 'TENANT',
        effectiveFrom: '2026-06-01',
      }),
    ).resolves.toBeDefined();
  });
  it('the TENANT_ADMIN exception does not extend to SOD-001', async () => {
    const s = setup();
    s.repo.grantsByUser.set(s.userId, [
      grantRow('audit.event.read_ip', 'TENANT', null, 'TENANT_ADMIN', true),
    ]);
    s.repo.roles = [{ ...s.role, code: 'ASSIGNER', permissions: ['authz.assignment.write'] }];
    const e = await problem(
      s.svc.grant(s.ctx, {
        userId: s.userId,
        roleId: s.role.id,
        scopeType: 'TENANT',
        effectiveFrom: '2026-06-01',
      }),
    );
    expect(e.code).toBe('AUTHZ_SOD_VIOLATION');
  });
  it('a custom role named TENANT_ADMIN-like but not system does not get the exception (user side)', async () => {
    const s = setup();
    s.repo.grantsByUser.set(s.userId, [
      grantRow('audit.event.verify', 'TENANT', null, 'TENANT_ADMIN', false),
    ]);
    s.repo.roles = [{ ...s.role, code: 'PUBLISHER', permissions: ['workflow.definition.publish'] }];
    const e = await problem(
      s.svc.grant(s.ctx, {
        userId: s.userId,
        roleId: s.role.id,
        scopeType: 'TENANT',
        effectiveFrom: '2026-06-01',
      }),
    );
    expect(e.code).toBe('AUTHZ_SOD_VIOLATION');
  });
});

describe('API-018 grant: success and DB error mapping', () => {
  const input = (s: ReturnType<typeof setup>) => ({
    userId: s.userId,
    roleId: s.role.id,
    scopeType: 'TENANT' as const,
    effectiveFrom: '2026-06-01',
    effectiveTo: '2027-06-01',
  });

  it('creates the assignment, records grantedBy = actor, emits EVT-008 GRANTED and audits', async () => {
    const s = setup();
    const a = await s.svc.grant(s.ctx, input(s));
    expect(a).toMatchObject({
      userId: s.userId,
      roleId: s.role.id,
      scopeType: 'TENANT',
      scopeId: null,
      effectiveFrom: '2026-06-01',
      effectiveTo: '2027-06-01',
      grantedBy: s.actorId,
      version: 1,
    });
    expect(s.outbox.events).toEqual([
      {
        aggregateType: 'role_assignment',
        aggregateId: a.id,
        eventType: 'authz.role_assignment.changed',
        eventVersion: 1,
        payload: { userId: s.userId, assignmentId: a.id, change: 'GRANTED', roleId: s.role.id },
      },
    ]);
    expect(s.audit.entries).toEqual([
      {
        action: 'authz.assignment.grant',
        resourceType: 'role_assignment',
        resourceId: a.id,
        sourceChannel: 'API',
      },
    ]);
  });

  it.each([
    ['23P01', 'CONFLICT_DUPLICATE'],
    ['23514', 'AUTHZ_SOD_VIOLATION'],
    ['23503', 'NOT_FOUND_RESOURCE'],
  ])('DB error %s maps to %s', async (sqlState, expected) => {
    const s = setup();
    s.repo.insertAssignmentError = Object.assign(new Error('db'), { code: sqlState });
    expect((await problem(s.svc.grant(s.ctx, input(s)))).code).toBe(expected);
  });

  it('unrecognised DB errors propagate unchanged', async () => {
    const s = setup();
    const boom = Object.assign(new Error('disk full'), { code: '53100' });
    s.repo.insertAssignmentError = boom;
    await expect(s.svc.grant(s.ctx, input(s))).rejects.toBe(boom);
  });
});

describe('API-017 list', () => {
  it('validates uuid filters/cursor and dates, paginates by id', async () => {
    const s = setup();
    for (const bad of [{ userId: 'x' }, { roleId: 'x' }, { cursor: 'x' }, { activeOn: '2026-1-1' }])
      expect((await problem(s.svc.list(s.ctx, bad))).code).toBe('VALIDATION_FAILED');

    const mk = (): AssignmentRecord => ({
      id: uuidv7(),
      userId: s.userId,
      roleId: s.role.id,
      roleCode: s.role.code,
      scopeType: 'TENANT',
      scopeId: null,
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
      grantedBy: 'x',
      source: 'ADMIN',
      version: 1,
    });
    s.repo.assignments = [mk(), mk(), mk()];
    const p1 = await s.svc.list(s.ctx, { limit: 2 });
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).toBe(p1.items[1]?.id);
    const p2 = await s.svc.list(s.ctx, { limit: 2, cursor: p1.nextCursor ?? '' });
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
  });
});

describe('API-019 end', () => {
  function withAssignment(over: Partial<AssignmentRecord> = {}) {
    const s = setup();
    const a: AssignmentRecord = {
      id: uuidv7(),
      userId: s.userId,
      roleId: s.role.id,
      roleCode: s.role.code,
      scopeType: 'TENANT',
      scopeId: null,
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
      grantedBy: s.actorId,
      source: 'ADMIN',
      version: 1,
      ...over,
    };
    s.repo.assignments = [a];
    return { ...s, a };
  }

  it('ends the assignment, bumps version, emits ENDED and audits', async () => {
    const s = withAssignment();
    const out = await s.svc.end(s.ctx, s.a.id, '2026-12-31');
    expect(out).toMatchObject({ effectiveTo: '2026-12-31', version: 2 });
    expect(s.outbox.events[0]?.payload).toMatchObject({ change: 'ENDED', assignmentId: s.a.id });
    expect(s.audit.entries[0]?.action).toBe('authz.assignment.end');
  });
  it('non-uuid id and unknown id -> NOT_FOUND_RESOURCE; bad date -> VALIDATION_FAILED', async () => {
    const s = withAssignment();
    expect((await problem(s.svc.end(s.ctx, 'nope', '2026-12-31'))).code).toBe('NOT_FOUND_RESOURCE');
    expect((await problem(s.svc.end(s.ctx, uuidv7(), '2026-12-31'))).code).toBe(
      'NOT_FOUND_RESOURCE',
    );
    expect((await problem(s.svc.end(s.ctx, s.a.id, '31-12-2026'))).code).toBe('VALIDATION_FAILED');
  });
  it('stale expected version -> CONFLICT_VERSION_MISMATCH (absent version means "whatever is current")', async () => {
    const s = withAssignment({ version: 4 });
    expect((await problem(s.svc.end(s.ctx, s.a.id, '2026-12-31', 3))).code).toBe(
      'CONFLICT_VERSION_MISMATCH',
    );
    await expect(s.svc.end(s.ctx, s.a.id, '2026-12-31')).resolves.toBeDefined();
  });
  it('effectiveTo must be after effectiveFrom', async () => {
    const s = withAssignment();
    expect((await problem(s.svc.end(s.ctx, s.a.id, '2026-01-01'))).code).toBe('VALIDATION_FAILED');
  });
  it('cannot extend or re-end to a later date (CONFLICT_STATE)', async () => {
    const s = withAssignment({ effectiveTo: '2026-09-01' });
    expect((await problem(s.svc.end(s.ctx, s.a.id, '2026-09-01'))).code).toBe('CONFLICT_STATE');
    expect((await problem(s.svc.end(s.ctx, s.a.id, '2027-01-01'))).code).toBe('CONFLICT_STATE');
    await expect(s.svc.end(s.ctx, s.a.id, '2026-08-01')).resolves.toBeDefined();
  });
  it('actor without authority over the assignment scope -> AUTHZ_FORBIDDEN', async () => {
    const s = withAssignment();
    s.repo.grantsByUser.set(s.actorId, []);
    expect((await problem(s.svc.end(s.ctx, s.a.id, '2026-12-31'))).code).toBe('AUTHZ_FORBIDDEN');
    expect(s.repo.assignments[0]?.effectiveTo).toBeNull();
  });
  it('ending the last active TENANT_ADMIN -> DOMAIN_LAST_ADMIN; allowed when another admin exists', async () => {
    const s = withAssignment({ roleCode: 'TENANT_ADMIN' });
    s.repo.otherAdmins = 0;
    expect((await problem(s.svc.end(s.ctx, s.a.id, '2026-12-31'))).code).toBe('DOMAIN_LAST_ADMIN');
    expect(s.outbox.events).toHaveLength(0);
    s.repo.otherAdmins = 1;
    await expect(s.svc.end(s.ctx, s.a.id, '2026-12-31')).resolves.toBeDefined();
  });
  it('last-admin guard does not apply to a non-TENANT-scope TENANT_ADMIN-coded assignment or other roles', async () => {
    const s = withAssignment({ roleCode: 'HR_ADMIN' });
    s.repo.otherAdmins = 0;
    await expect(s.svc.end(s.ctx, s.a.id, '2026-12-31')).resolves.toBeDefined();
  });
});
