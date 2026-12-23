// Delegations — R0 LLD DB-053 `app.delegations`, API-053 (GET/POST/DELETE /workflow/delegations),
// §11.1 "a delegate acting on a task records decided_by = delegate, decided_on_behalf_of = delegator;
// delegation never grants other permissions". Authorization (self vs `workflow.delegation.manage`) is the
// controller's; validation here: delegate active, window <= 90 days `[ASSUMPTION]` (API-053 row),
// delegator != delegate (DB CHECK). Runs in the caller's TenantTx.
import { newUuidV7 } from '../domain/uuid.js';
import type { ApproverDirectory, WorkflowTx } from '../ports/runtime.js';

import { WorkflowError } from './errors.js';

export const MAX_DELEGATION_DAYS = 90;

export interface DelegationRow {
  id: string;
  delegatorUserId: string;
  delegateUserId: string;
  definitionKeys: string[] | null;
  startsAt: Date;
  endsAt: Date;
  status: 'ACTIVE' | 'REVOKED';
  version: number;
}

interface Raw {
  id: string;
  delegator_user_id: string;
  delegate_user_id: string;
  definition_keys: string[] | null;
  starts_at: Date;
  ends_at: Date;
  status: 'ACTIVE' | 'REVOKED';
  version: number;
}

const toRow = (r: Raw): DelegationRow => ({
  id: r.id,
  delegatorUserId: r.delegator_user_id,
  delegateUserId: r.delegate_user_id,
  definitionKeys: r.definition_keys,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  status: r.status,
  version: r.version,
});

export interface CreateDelegationInput {
  delegatorUserId: string;
  delegateUserId: string;
  startsAt: Date;
  endsAt: Date;
  definitionKeys?: string[];
}

export class DelegationService {
  constructor(
    private readonly directory: Pick<ApproverDirectory, 'userStates'>,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => newUuidV7(),
  ) {}

  async create(tx: WorkflowTx, tenantId: string, i: CreateDelegationInput): Promise<DelegationRow> {
    if (i.delegatorUserId === i.delegateUserId)
      throw new WorkflowError('INVALID_REQUEST', 'delegator and delegate must differ');
    if (!(i.endsAt.getTime() > i.startsAt.getTime()))
      throw new WorkflowError('INVALID_REQUEST', 'endsAt must be after startsAt');
    if (i.endsAt.getTime() - i.startsAt.getTime() > MAX_DELEGATION_DAYS * 86_400_000)
      throw new WorkflowError(
        'INVALID_REQUEST',
        `window exceeds ${String(MAX_DELEGATION_DAYS)} days`,
      );
    if (i.endsAt.getTime() <= this.now().getTime())
      throw new WorkflowError('INVALID_REQUEST', 'window is already over');
    if (i.definitionKeys !== undefined && i.definitionKeys.length === 0)
      throw new WorkflowError('INVALID_REQUEST', 'definitionKeys must be omitted or non-empty');
    const states = await this.directory.userStates(tx, [i.delegateUserId]);
    if (states.get(i.delegateUserId) !== 'ACTIVE')
      throw new WorkflowError('INVALID_REQUEST', 'delegate must be an active user');
    const rows = await tx.$queryRaw<Raw[]>`
      INSERT INTO app.delegations
        (tenant_id, id, delegator_user_id, delegate_user_id, definition_keys, starts_at, ends_at)
      VALUES (${tenantId}::uuid, ${this.newId()}::uuid, ${i.delegatorUserId}::uuid,
              ${i.delegateUserId}::uuid, ${i.definitionKeys ?? null}::text[],
              ${i.startsAt.toISOString()}::timestamptz, ${i.endsAt.toISOString()}::timestamptz)
      RETURNING id, delegator_user_id, delegate_user_id, definition_keys, starts_at, ends_at, status, version`;
    return toRow(rows[0]!);
  }

  /** `activeOnly` (default, API-053 "active") hides revoked and elapsed windows. */
  async list(
    tx: WorkflowTx,
    tenantId: string,
    f: { delegatorUserId?: string; delegateUserId?: string; activeOnly?: boolean },
  ): Promise<DelegationRow[]> {
    const active = f.activeOnly ?? true;
    const rows = await tx.$queryRaw<Raw[]>`
      SELECT id, delegator_user_id, delegate_user_id, definition_keys, starts_at, ends_at, status, version
        FROM app.delegations
       WHERE tenant_id = ${tenantId}::uuid
         AND (${f.delegatorUserId ?? null}::uuid IS NULL OR delegator_user_id = ${f.delegatorUserId ?? null}::uuid)
         AND (${f.delegateUserId ?? null}::uuid IS NULL OR delegate_user_id = ${f.delegateUserId ?? null}::uuid)
         AND (NOT ${active}::boolean OR (status = 'ACTIVE' AND ends_at > ${this.now().toISOString()}::timestamptz))
       ORDER BY starts_at, id LIMIT 200`;
    return rows.map(toRow);
  }

  async get(tx: WorkflowTx, tenantId: string, id: string): Promise<DelegationRow | undefined> {
    const rows = await tx.$queryRaw<Raw[]>`
      SELECT id, delegator_user_id, delegate_user_id, definition_keys, starts_at, ends_at, status, version
        FROM app.delegations WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid`;
    return rows[0] ? toRow(rows[0]) : undefined;
  }

  /** DELETE: ACTIVE -> REVOKED (status predicate; revoking a revoked delegation is a no-op). */
  async revoke(tx: WorkflowTx, tenantId: string, id: string): Promise<DelegationRow> {
    await tx.$executeRaw`
      UPDATE app.delegations SET status = 'REVOKED', version = version + 1
       WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid AND status = 'ACTIVE'`;
    const row = await this.get(tx, tenantId, id);
    if (!row) throw new WorkflowError('NOT_FOUND', 'delegation not found');
    return row;
  }
}
