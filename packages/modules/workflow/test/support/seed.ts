// Test fixtures written as app_rw inside the tenant tx (RLS applies, as in production). TEST SETUP ONLY.
import { createHash, randomUUID } from 'node:crypto';

import type { WorkflowTx } from '../../public/index.js';
import type { Stack } from './stack.js';

export const newUuid = (): string => {
  // UUIDv7-shaped random id: passes the Uuid7 schema regex.
  const h = randomUUID().replace(/-/g, '');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-7${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

export async function seedUser(
  s: Stack,
  tenantId: string,
  status: 'ACTIVE' | 'INVITED' | 'SUSPENDED' | 'DEACTIVATED' = 'ACTIVE',
): Promise<string> {
  const id = newUuid();
  const person = newUuid();
  await s.inTenant(tenantId, async (tx) => {
    await tx.$executeRaw`
      INSERT INTO app.persons (tenant_id, id, display_name_enc)
      VALUES (${tenantId}::uuid, ${person}::uuid, ${Buffer.from('TEST')})`;
    if (status === 'INVITED')
      await tx.$executeRaw`
        INSERT INTO app.user_accounts (tenant_id, id, login_email_bidx, bidx_key_version, status, source)
        VALUES (${tenantId}::uuid, ${id}::uuid, ${createHash('sha256').update(id).digest()}, 1, 'INVITED', 'INVITE')`;
    else
      await tx.$executeRaw`
        INSERT INTO app.user_accounts
          (tenant_id, id, person_id, idp_subject, login_email_bidx, bidx_key_version, status, source)
        VALUES (${tenantId}::uuid, ${id}::uuid, ${person}::uuid, ${`sub-${id}`},
                ${createHash('sha256').update(id).digest()}, 1, ${status}, 'INVITE')`;
  });
  return id;
}

export async function setUserStatus(
  s: Stack,
  tenantId: string,
  userId: string,
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED',
): Promise<void> {
  await s.inTenant(
    tenantId,
    (tx) =>
      tx.$executeRaw`UPDATE app.user_accounts SET status = ${status}
                    WHERE tenant_id = ${tenantId}::uuid AND id = ${userId}::uuid`,
  );
}

export async function ensureRole(
  s: Stack,
  tenantId: string,
  code: string,
  status: 'ACTIVE' | 'ARCHIVED' = 'ACTIVE',
): Promise<string> {
  const id = newUuid();
  await s.inTenant(
    tenantId,
    (tx) =>
      tx.$executeRaw`
      INSERT INTO app.roles (tenant_id, id, code, name, status)
      VALUES (${tenantId}::uuid, ${id}::uuid, ${code}, ${code}, ${status})`,
  );
  return id;
}

export async function assignRole(
  s: Stack,
  tenantId: string,
  userId: string,
  roleId: string,
  opts: {
    scopeType?: 'TENANT' | 'LEGAL_ENTITY' | 'ORG_UNIT';
    scopeId?: string;
    /** day offsets from today */
    fromDays?: number;
    toDays?: number | null;
  } = {},
): Promise<void> {
  const scopeType = opts.scopeType ?? 'TENANT';
  const from = opts.fromDays ?? -1;
  const to = opts.toDays === undefined ? null : opts.toDays;
  await s.inTenant(
    tenantId,
    (tx) =>
      tx.$executeRaw`
      INSERT INTO app.role_assignments
        (tenant_id, id, user_account_id, role_id, scope_type, scope_id, effective_from, effective_to,
         granted_by, source)
      VALUES (${tenantId}::uuid, ${newUuid()}::uuid, ${userId}::uuid, ${roleId}::uuid, ${scopeType},
              ${opts.scopeId ?? null}::uuid, current_date + ${from}::int,
              CASE WHEN ${to}::int IS NULL THEN NULL ELSE current_date + ${to}::int END,
              'SYSTEM', 'ADMIN')`,
  );
}

/** Inserts a definition with a PUBLISHED version holding `graph` (fixture bypassing the publish API). */
export async function publishGraph(
  s: Stack,
  tenantId: string,
  key: string,
  graph: unknown,
  subjectType = 'leave_request',
): Promise<{ definitionId: string; versionId: string }> {
  const definitionId = newUuid();
  const versionId = newUuid();
  await s.inTenant(tenantId, async (tx: WorkflowTx) => {
    await tx.$executeRaw`
      INSERT INTO app.workflow_definitions (tenant_id, id, key, owner_module, name, subject_type, tenant_authored)
      VALUES (${tenantId}::uuid, ${definitionId}::uuid, ${key}, 'custom', ${key}, ${subjectType}, true)`;
    await tx.$executeRaw`
      INSERT INTO app.workflow_versions
        (tenant_id, id, definition_id, version_no, graph, graph_sha256, schema_version, status, published_at)
      VALUES (${tenantId}::uuid, ${versionId}::uuid, ${definitionId}::uuid, 1, ${JSON.stringify(graph)}::jsonb,
              ${createHash('sha256').update(JSON.stringify(graph)).digest()}, 1, 'PUBLISHED', now())`;
  });
  return { definitionId, versionId };
}

// ---- graph builders ------------------------------------------------------------------------------------------
type Json = Record<string, unknown>;
export const gApproval = (id: string, approver: Json, extra: Json = {}): Json => ({
  id,
  type: 'approval',
  approver,
  ...extra,
});
export const gEnd = (id: string, outcome: 'APPROVED' | 'REJECTED' | 'COMPLETED'): Json => ({
  id,
  type: 'end',
  outcome,
});
export const graph = (start: string, nodes: Json[], edges: Json[]): Json => ({
  schemaVersion: 1,
  start,
  nodes,
  edges,
});
export const user = (userId: string): Json => ({ rule: 'USER', userId });
export const queue = (q: 'HR' | 'TENANT_ADMIN'): Json => ({ rule: 'QUEUE', queue: q });

/** approval -> APPROVED / REJECTED end. */
export const simpleApprovalGraph = (approver: Json, extra: Json = {}): Json =>
  graph(
    'a1',
    [gApproval('a1', approver, extra), gEnd('ok', 'APPROVED'), gEnd('no', 'REJECTED')],
    [
      { from: 'a1', to: 'ok', when: 'APPROVE' },
      { from: 'a1', to: 'no', when: 'REJECT' },
    ],
  );
