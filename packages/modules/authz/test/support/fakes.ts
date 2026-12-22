// Test doubles for the unit suites: an in-memory AuthzRepository (behaves like the SQL adapter's contract),
// a pass-through tenantTx, recording audit/outbox ports. No mocking framework: plain classes.
import { toTenantId, uuidv7, type TenantContext } from '@ems/kernel';

import type {
  AssignmentFilter,
  AssignmentRecord,
  AuthzAuditEntry,
  AuthzAuditPort,
  AuthzOutboxEvent,
  AuthzOutboxPort,
  AuthzRepository,
  AuthzTenantTx,
  AuthzTx,
  GrantRow,
  NewAssignment,
  PermissionDef,
  RoleRecord,
  ScopeAttributes,
  ScopeTargetResolver,
  ScopeType,
  SodRule,
} from '../../ports/index.js';

export const ctxOf = (
  actorId: string = uuidv7(),
  over: { tenantId?: string; actorType?: TenantContext['actor']['type'] } = {},
): TenantContext => ({
  tenantId: toTenantId(over.tenantId ?? uuidv7()),
  actor: { type: over.actorType ?? 'USER', id: actorId },
  source: 'JWT',
  correlationId: uuidv7(),
  requestId: uuidv7(),
});

export const fakeTx: AuthzTx = {
  $queryRaw: () => Promise.reject(new Error('fake tx: raw SQL not available in unit tests')),
  $executeRaw: () => Promise.reject(new Error('fake tx: raw SQL not available in unit tests')),
  afterCommit: () => undefined,
};
export const passThroughTx: AuthzTenantTx = (_ctx, fn) => fn(fakeTx);

export const def = (key: string, over: Partial<PermissionDef> = {}): PermissionDef => ({
  key,
  module: key.split('.')[0] ?? 'x',
  description: key,
  dataClassMax: 'C',
  stepUp: false,
  assignableScopes: ['TENANT', 'LEGAL_ENTITY', 'ORG_UNIT'],
  ...over,
});

export class RecordingAudit implements AuthzAuditPort {
  readonly entries: AuthzAuditEntry[] = [];
  record(_tx: AuthzTx, _ctx: TenantContext, entry: AuthzAuditEntry): Promise<string> {
    this.entries.push(entry);
    return Promise.resolve(uuidv7());
  }
}
export class RecordingOutbox implements AuthzOutboxPort {
  readonly events: AuthzOutboxEvent[] = [];
  append(_tx: AuthzTx, _ctx: unknown, event: AuthzOutboxEvent): Promise<string> {
    this.events.push(event);
    return Promise.resolve(uuidv7());
  }
}

export class FakeResolver implements ScopeTargetResolver {
  readonly known = new Map<string, ScopeAttributes>();
  attributesOf(
    _tx: AuthzTx,
    _tenantId: string,
    _type: ScopeType,
    id: string,
  ): Promise<ScopeAttributes | null> {
    return Promise.resolve(this.known.get(id) ?? null);
  }
}

export class FakeRepo implements AuthzRepository {
  catalog: PermissionDef[] = [];
  sod: SodRule[] = [];
  grants: GrantRow[] = [];
  roles: RoleRecord[] = [];
  assignments: AssignmentRecord[] = [];
  users = new Set<string>();
  otherAdmins = 1;
  loadGrantsCalls = 0;
  catalogCalls = 0;
  failLoadGrants: Error | undefined;
  insertAssignmentError: unknown;

  grantsByUser = new Map<string, GrantRow[]>();
  loadGrants(_tx: AuthzTx, _t: string, userId: string): Promise<GrantRow[]> {
    this.loadGrantsCalls++;
    if (this.failLoadGrants) return Promise.reject(this.failLoadGrants);
    return Promise.resolve(this.grantsByUser.get(userId) ?? this.grants);
  }
  loadCatalog(): Promise<PermissionDef[]> {
    this.catalogCalls++;
    return Promise.resolve(this.catalog);
  }
  loadSodRules(): Promise<SodRule[]> {
    return Promise.resolve(this.sod);
  }
  listRoles(): Promise<RoleRecord[]> {
    return Promise.resolve([...this.roles]);
  }
  getRole(_tx: AuthzTx, _t: string, id: string): Promise<RoleRecord | null> {
    return Promise.resolve(this.roles.find((r) => r.id === id) ?? null);
  }
  insertRole(
    _tx: AuthzTx,
    _t: string,
    role: { id: string; code: string; name: string; permissions: readonly string[] },
  ): Promise<void> {
    if (this.roles.some((r) => r.code === role.code))
      return Promise.reject(Object.assign(new Error('dup'), { code: '23505' }));
    this.roles.push({ ...role, isSystem: false, status: 'ACTIVE', version: 1 });
    return Promise.resolve();
  }
  updateRole(
    _tx: AuthzTx,
    _t: string,
    id: string,
    expectedVersion: number,
    patch: { name?: string; permissions?: readonly string[]; status?: 'ARCHIVED' },
  ): Promise<boolean> {
    const i = this.roles.findIndex((r) => r.id === id);
    const r = this.roles[i];
    if (!r || r.isSystem || r.version !== expectedVersion) return Promise.resolve(false);
    this.roles[i] = {
      ...r,
      name: patch.name ?? r.name,
      status: patch.status ?? r.status,
      permissions: patch.permissions ?? r.permissions,
      version: r.version + 1,
    };
    return Promise.resolve(true);
  }
  countActiveOrFutureAssignmentsOfRole(_tx: AuthzTx, _t: string, roleId: string): Promise<number> {
    return Promise.resolve(this.assignments.filter((a) => a.roleId === roleId).length);
  }
  activeAssignmentsOfRole(
    _tx: AuthzTx,
    _t: string,
    roleId: string,
  ): Promise<Array<{ assignmentId: string; userId: string }>> {
    return Promise.resolve(
      this.assignments
        .filter((a) => a.roleId === roleId)
        .map((a) => ({ assignmentId: a.id, userId: a.userId })),
    );
  }
  listAssignments(
    _tx: AuthzTx,
    _t: string,
    f: AssignmentFilter,
    after: string | null,
    limit: number,
  ): Promise<AssignmentRecord[]> {
    return Promise.resolve(
      this.assignments
        .filter((a) => (f.userId ? a.userId === f.userId : true))
        .filter((a) => (after ? a.id > after : true))
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, limit),
    );
  }
  getAssignment(_tx: AuthzTx, _t: string, id: string): Promise<AssignmentRecord | null> {
    return Promise.resolve(this.assignments.find((a) => a.id === id) ?? null);
  }
  insertAssignment(_tx: AuthzTx, _t: string, a: NewAssignment): Promise<void> {
    if (this.insertAssignmentError) return Promise.reject(this.insertAssignmentError);
    const role = this.roles.find((r) => r.id === a.roleId);
    this.assignments.push({
      ...a,
      roleCode: role?.code ?? '?',
      source: 'ADMIN',
      version: 1,
    });
    return Promise.resolve();
  }
  endAssignment(
    _tx: AuthzTx,
    _t: string,
    id: string,
    effectiveTo: string,
    expectedVersion: number,
  ): Promise<boolean> {
    const i = this.assignments.findIndex((a) => a.id === id);
    const a = this.assignments[i];
    if (!a || a.version !== expectedVersion) return Promise.resolve(false);
    this.assignments[i] = { ...a, effectiveTo, version: a.version + 1 };
    return Promise.resolve(true);
  }
  countOtherTenantAdmins(): Promise<number> {
    return Promise.resolve(this.otherAdmins);
  }
  userExists(_tx: AuthzTx, _t: string, userId: string): Promise<boolean> {
    return Promise.resolve(this.users.has(userId));
  }
}
