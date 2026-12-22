// Tenant lifecycle + two-person approvals — R0 LLD §5.2.1 (TL-01..TL-12), §5.2.3, §5.4.7, §8 "control tx".
//
// One `control_rw` transaction per operation. The tenant row is locked FOR UPDATE first, then every
// consequence of a transition is written in that same transaction (all-or-nothing):
//   control.tenants (status, status_before_lock, status_version+1)  — optimistic token, 412 on mismatch
//   control.tenant_status_history                                    — append-only
//   control.platform_audit_events (+ head)                            — platform chain, inline (PA-1)
//   control.outbox_events  EVT-001 control.tenant.status_changed.v1   — kill-switch source of truth
// After COMMIT the kill-switch is published (SET + PUBLISH on redis-control); a failure there is not a
// failure of the transition — the control relay (JOB-003) republishes it from the outbox row.
//
// Lock order is fixed — tenant row, then approval row for a NEW approval; `decide` locks the approval
// row first and the tenant row second, but a new approval is only INSERTed (never locked) under the
// tenant lock, so the two orders cannot form a cycle.
//
// NOT here: the tenant-side audit row of "platform audit + tenant audit" (needs the tenant AuditFacade
// with AUDIT-B / KEK-B adapters, S05; control_rw cannot write `app.audit_pending`) — recorded as a gap.
import { appendPlatformAudit } from '@ems/audit';
import { parseProducerPayload } from '@ems/contracts';
import { ProblemError, uuidv7 } from '@ems/kernel';

import { isTenantStatus, type TenantStatus } from '../domain/capability-policy.js';
import {
  resolveTransition,
  type ResolvedTransition,
  type TransitionActor,
} from '../domain/lifecycle.js';
import type {
  ControlTx,
  ControlTxRunner,
  PayrollRunState,
  TenantStatusPublisher,
} from '../ports/index.js';

export const APPROVAL_TTL_HOURS = 24; // §5.2.3 `[ASSUMPTION]`
const MIN_REASON = 3; // DB-003 CHECK length(reason) BETWEEN 3 AND 2000
const MAX_REASON = 2000;
const STATUS_EVENT = 'control.tenant.status_changed';

export type ApprovalActionType =
  'TENANT_SECURITY_LOCK' | 'TENANT_SECURITY_UNLOCK' | 'EMERGENCY_LOCK_REVIEW' | 'GRACE_EXTENSION';
export type ApprovalStatus =
  'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'EXECUTED' | 'EXECUTION_FAILED';

export interface TenantRecord {
  readonly id: string;
  readonly status: TenantStatus;
  readonly statusBeforeLock: TenantStatus | null;
  readonly statusVersion: bigint;
}

export interface ApprovalRecord {
  readonly id: string;
  readonly actionType: ApprovalActionType;
  readonly targetTenantId: string;
  readonly status: ApprovalStatus;
  readonly reason: string;
  readonly requestedBy: string;
  readonly decidedBy: string | null;
  readonly expiresAt: Date;
  readonly version: number;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface TransitionActorRef {
  readonly type: TransitionActor;
  /** PLATFORM_OPERATOR: `control.platform_operators.id`; others: an opaque id for history/audit. */
  readonly id: string;
}

export interface TransitionRequest {
  readonly tenantId: string;
  readonly target: TenantStatus;
  readonly reason: string;
  readonly emergency?: boolean;
  /** `If-Match` = `status_version` (API-058). */
  readonly expectedStatusVersion: bigint | number | string;
  readonly actor: TransitionActorRef;
  readonly correlationId: string;
  readonly sourceIp?: string | null;
}

export type TransitionOutcome =
  | { readonly kind: 'APPLIED'; readonly tenant: TenantRecord; readonly review?: ApprovalRecord }
  | { readonly kind: 'APPROVAL_REQUIRED'; readonly approval: ApprovalRecord };

export interface DecisionRequest {
  readonly approvalId: string;
  readonly operatorId: string;
  readonly decision: 'APPROVE' | 'REJECT';
  readonly comment: string;
  /** `If-Match` = approval `version` (API-060). */
  readonly expectedVersion: number;
  readonly correlationId: string;
  readonly sourceIp?: string | null;
}

export interface LifecycleServiceDeps {
  readonly tx: ControlTxRunner;
  readonly publisher: TenantStatusPublisher;
  readonly payroll?: PayrollRunState;
  readonly now?: () => Date;
  readonly newId?: () => string;
  /** Post-commit kill-switch publish failed (the relay will retry). */
  readonly onPublishError?: (tenantId: string, error: unknown) => void;
}

interface TenantRow {
  id: string;
  status: string;
  status_before_lock: string | null;
  status_version: string;
  verified_entity_ref: string | null;
}
interface ApprovalRow {
  id: string;
  action_type: ApprovalActionType;
  target_tenant_id: string;
  status: ApprovalStatus;
  reason: string;
  requested_by: string;
  decided_by: string | null;
  expires_at: Date | string;
  version: number;
  payload: Record<string, unknown>;
  is_expired: boolean;
}

const APPROVAL_COLUMNS = `id, action_type, target_tenant_id, status, reason, requested_by, decided_by,
  expires_at, version, payload, (expires_at <= now()) AS is_expired`;

const toApproval = (r: ApprovalRow): ApprovalRecord => ({
  id: r.id,
  actionType: r.action_type,
  targetTenantId: r.target_tenant_id,
  status: r.status,
  reason: r.reason,
  requestedBy: r.requested_by,
  decidedBy: r.decided_by,
  expiresAt: r.expires_at instanceof Date ? r.expires_at : new Date(r.expires_at),
  version: r.version,
  payload: r.payload,
});

function toTenant(r: TenantRow): TenantRecord {
  if (!isTenantStatus(r.status)) throw new Error(`control.tenants.status unknown: ${r.status}`);
  return {
    id: r.id,
    status: r.status,
    statusBeforeLock: isTenantStatus(r.status_before_lock) ? r.status_before_lock : null,
    statusVersion: BigInt(r.status_version),
  };
}

function toVersion(v: bigint | number | string): bigint {
  try {
    const n = BigInt(v);
    if (n >= 1n) return n;
  } catch {
    /* fall through */
  }
  throw new ProblemError('VALIDATION_FAILED', { detail: 'expectedStatusVersion must be ≥ 1' });
}

function checkReason(reason: string): string {
  const r = reason.trim();
  if (r.length < MIN_REASON || r.length > MAX_REASON)
    throw new ProblemError('VALIDATION_FAILED', {
      detail: `reason must be ${String(MIN_REASON)}..${String(MAX_REASON)} characters`,
    });
  return r;
}

export class LifecycleService {
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(private readonly deps: LifecycleServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.newId = deps.newId ?? uuidv7;
  }

  // ---- API-058: request a status transition ----------------------------------------------------

  async requestTransition(req: TransitionRequest): Promise<TransitionOutcome> {
    const reason = checkReason(req.reason);
    const expected = toVersion(req.expectedStatusVersion);
    const emergency = req.emergency === true;

    return this.deps.tx(async (tx) => {
      if (req.actor.type === 'PLATFORM_OPERATOR') await this.requireSuperAdmin(tx, req.actor.id);
      const tenant = await this.lockTenant(tx, req.tenantId);
      if (tenant.statusVersion !== expected)
        throw new ProblemError('CONFLICT_VERSION_MISMATCH', {
          detail: `status_version is ${String(tenant.statusVersion)}`,
        });
      const rule = resolveTransition({
        from: tenant.status,
        target: req.target,
        statusBeforeLock: tenant.statusBeforeLock,
        emergency,
        actor: req.actor.type,
      });

      if (rule.kind === 'APPROVAL') {
        const approval = await this.createApproval(tx, {
          actionType: rule.id === 'TL-12' ? 'TENANT_SECURITY_UNLOCK' : 'TENANT_SECURITY_LOCK',
          tenantId: tenant.id,
          reason,
          requestedBy: req.actor.id,
          payload: { transitionId: rule.id, from: rule.from, target: rule.to },
        });
        await this.audit(tx, {
          actor: req.actor,
          action: 'approval.requested',
          tenantId: tenant.id,
          resourceType: 'approval_request',
          resourceId: approval.id,
          detail: {
            actionType: approval.actionType,
            transitionId: rule.id,
            from: rule.from,
            to: rule.to,
            reason,
          },
          correlationId: req.correlationId,
          sourceIp: req.sourceIp,
        });
        return { kind: 'APPROVAL_REQUIRED', approval };
      }

      await this.guard(tx, tenant, rule);
      const updated = await this.apply(tx, tenant, rule, {
        reason,
        emergency: rule.kind === 'EMERGENCY',
        actor: req.actor,
        approvalId: null,
        correlationId: req.correlationId,
        sourceIp: req.sourceIp,
      });
      if (rule.kind !== 'EMERGENCY') return { kind: 'APPLIED', tenant: updated };

      // TL-11: the lock is already in force; a SECOND operator must acknowledge it post hoc.
      const review = await this.createApproval(tx, {
        actionType: 'EMERGENCY_LOCK_REVIEW',
        tenantId: tenant.id,
        reason,
        requestedBy: req.actor.id,
        payload: { transitionId: 'TL-11', statusVersion: String(updated.statusVersion) },
      });
      await this.audit(tx, {
        actor: req.actor,
        action: 'approval.requested',
        tenantId: tenant.id,
        resourceType: 'approval_request',
        resourceId: review.id,
        detail: { actionType: review.actionType, transitionId: 'TL-11', emergency: true },
        correlationId: req.correlationId,
        sourceIp: req.sourceIp,
      });
      return { kind: 'APPLIED', tenant: updated, review };
    });
  }

  // ---- API-060: second-person decision ---------------------------------------------------------

  async decide(req: DecisionRequest): Promise<ApprovalRecord> {
    const comment = req.comment.trim();
    if (comment.length > MAX_REASON)
      throw new ProblemError('VALIDATION_FAILED', { detail: 'comment is too long' });

    const result = await this.deps.tx(async (tx) => {
      await this.requireSuperAdmin(tx, req.operatorId);
      const row = await this.lockApproval(tx, req.approvalId);
      if (row.version !== req.expectedVersion)
        throw new ProblemError('CONFLICT_VERSION_MISMATCH', {
          detail: `approval version is ${String(row.version)}`,
        });
      if (row.status !== 'PENDING')
        throw new ProblemError('CONFLICT_STATE', { detail: `approval is ${row.status}` });
      if (row.requested_by === req.operatorId)
        throw new ProblemError('AUTHZ_SOD_VIOLATION', {
          detail: 'the requester cannot decide their own approval',
        });
      if (row.is_expired) {
        await tx.query(
          `UPDATE control.approval_requests SET status = 'EXPIRED', version = version + 1 WHERE id = $1`,
          [row.id],
        );
        await this.audit(tx, {
          actor: { type: 'SCHEDULER', id: 'system:approval-expiry' },
          action: 'approval.expired',
          tenantId: row.target_tenant_id,
          resourceType: 'approval_request',
          resourceId: row.id,
          detail: { actionType: row.action_type },
          correlationId: req.correlationId,
        });
        return { expired: true as const };
      }

      const actor: TransitionActorRef = { type: 'PLATFORM_OPERATOR', id: req.operatorId };
      const decidedPayload = JSON.stringify({ decisionComment: comment });
      if (req.decision === 'REJECT') {
        await tx.query(
          `UPDATE control.approval_requests
              SET status = 'REJECTED', decided_by = $2, decided_at = now(), version = version + 1,
                  payload = payload || $3::jsonb
            WHERE id = $1`,
          [row.id, req.operatorId, decidedPayload],
        );
        await this.audit(tx, {
          actor,
          action: 'approval.rejected',
          tenantId: row.target_tenant_id,
          resourceType: 'approval_request',
          resourceId: row.id,
          detail: { actionType: row.action_type, requestedBy: row.requested_by, comment },
          correlationId: req.correlationId,
          sourceIp: req.sourceIp,
        });
        return { expired: false as const, id: row.id };
      }

      await tx.query(
        `UPDATE control.approval_requests
            SET status = 'APPROVED', decided_by = $2, decided_at = now(), version = version + 1,
                payload = payload || $3::jsonb
          WHERE id = $1`,
        [row.id, req.operatorId, decidedPayload],
      );
      await this.audit(tx, {
        actor,
        action: 'approval.approved',
        tenantId: row.target_tenant_id,
        resourceType: 'approval_request',
        resourceId: row.id,
        detail: { actionType: row.action_type, requestedBy: row.requested_by, comment },
        correlationId: req.correlationId,
        sourceIp: req.sourceIp,
      });
      await this.execute(tx, row, actor, req.correlationId, req.sourceIp);
      return { expired: false as const, id: row.id };
    });

    if (result.expired) throw new ProblemError('CONFLICT_STATE', { detail: 'approval expired' });
    return this.getApproval(result.id);
  }

  /** `APPROVED/EXECUTION_FAILED → EXECUTED` retry (§5.2.3): any active Super-Admin may retry. */
  async retryExecution(
    approvalId: string,
    operatorId: string,
    correlationId: string,
  ): Promise<ApprovalRecord> {
    await this.deps.tx(async (tx) => {
      await this.requireSuperAdmin(tx, operatorId);
      const row = await this.lockApproval(tx, approvalId);
      if (row.status !== 'EXECUTION_FAILED' && row.status !== 'APPROVED')
        throw new ProblemError('CONFLICT_STATE', { detail: `approval is ${row.status}` });
      await this.execute(tx, row, { type: 'PLATFORM_OPERATOR', id: operatorId }, correlationId);
    });
    return this.getApproval(approvalId);
  }

  /** `PENDING → EXPIRED` sweep (§5.2.3, after 24 h). Returns the expired approval ids. */
  async expirePending(correlationId: string, limit = 100): Promise<string[]> {
    return this.deps.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        target_tenant_id: string;
        action_type: string;
      }>(
        `WITH due AS (
           SELECT id FROM control.approval_requests
            WHERE status = 'PENDING' AND expires_at <= now()
            ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED)
         UPDATE control.approval_requests a
            SET status = 'EXPIRED', version = a.version + 1
           FROM due WHERE a.id = due.id
         RETURNING a.id, a.target_tenant_id, a.action_type`,
        [limit],
      );
      for (const r of rows)
        await this.audit(tx, {
          actor: { type: 'SCHEDULER', id: 'system:approval-expiry' },
          action: 'approval.expired',
          tenantId: r.target_tenant_id,
          resourceType: 'approval_request',
          resourceId: r.id,
          detail: {
            actionType: r.action_type,
            // An unacknowledged emergency lock stays in force; the missed review is itself a finding.
            ...(r.action_type === 'EMERGENCY_LOCK_REVIEW' ? { reviewMissed: true } : {}),
          },
          correlationId,
        });
      return rows.map((r) => r.id);
    });
  }

  async getApproval(id: string): Promise<ApprovalRecord> {
    return this.deps.tx(async (tx) => {
      const { rows } = await tx.query<ApprovalRow>(
        `SELECT ${APPROVAL_COLUMNS} FROM control.approval_requests WHERE id = $1`,
        [id],
      );
      const r = rows[0];
      if (!r) throw new ProblemError('NOT_FOUND_RESOURCE');
      return toApproval(r);
    });
  }

  // ---- internals -------------------------------------------------------------------------------

  /** Executes an APPROVED request inside `tx`; a state that no longer permits it → EXECUTION_FAILED. */
  private async execute(
    tx: ControlTx,
    row: ApprovalRow,
    executor: TransitionActorRef,
    correlationId: string,
    sourceIp?: string | null,
  ): Promise<void> {
    const mark = async (status: 'EXECUTED' | 'EXECUTION_FAILED', error?: string) => {
      await tx.query(
        `UPDATE control.approval_requests
            SET status = $2, version = version + 1,
                payload = CASE WHEN $3::text IS NULL THEN payload - 'executionError'
                               ELSE payload || jsonb_build_object('executionError', $3::text) END
          WHERE id = $1`,
        [row.id, status, error ?? null],
      );
    };

    if (row.action_type === 'EMERGENCY_LOCK_REVIEW') {
      await mark('EXECUTED');
      await this.audit(tx, {
        actor: executor,
        action: 'approval.emergency_lock_acknowledged',
        tenantId: row.target_tenant_id,
        resourceType: 'approval_request',
        resourceId: row.id,
        detail: { requestedBy: row.requested_by, emergency: true },
        correlationId,
        sourceIp,
      });
      return;
    }
    if (row.action_type === 'GRACE_EXTENSION') {
      await mark('EXECUTION_FAILED', 'GRACE_EXTENSION is billing-engine scope (R1)');
      return;
    }

    const tenant = await this.lockTenant(tx, row.target_tenant_id);
    const target: TenantStatus | null =
      row.action_type === 'TENANT_SECURITY_LOCK' ? 'SECURITY_LOCK' : tenant.statusBeforeLock;
    let rule: ResolvedTransition;
    try {
      if (target === null)
        throw new ProblemError('CONTROL_TRANSITION_INVALID', { detail: 'tenant is not locked' });
      rule = resolveTransition({
        from: tenant.status,
        target,
        statusBeforeLock: tenant.statusBeforeLock,
        emergency: false,
        actor: 'PLATFORM_OPERATOR',
      });
      await this.guard(tx, tenant, rule);
    } catch (e) {
      if (e instanceof ProblemError && e.status === 409) {
        // Nothing was written yet (resolve + guard precede every write): record the failure and keep
        // the approval retryable.
        await mark('EXECUTION_FAILED', e.detail.slice(0, 500));
        await this.audit(tx, {
          actor: executor,
          action: 'approval.execution_failed',
          tenantId: tenant.id,
          resourceType: 'approval_request',
          resourceId: row.id,
          detail: { actionType: row.action_type, error: e.detail.slice(0, 500) },
          correlationId,
          sourceIp,
        });
        return;
      }
      throw e;
    }
    const requestReason = row.reason.length >= MIN_REASON ? row.reason : 'approved request';
    await this.apply(tx, tenant, rule, {
      reason: requestReason,
      emergency: false,
      actor: executor,
      approvalId: row.id,
      correlationId,
      sourceIp,
      extraDetail: { requestedBy: row.requested_by },
    });
    await mark('EXECUTED');
  }

  /** Transition guards that read other tables; they run before any write. */
  private async guard(
    tx: ControlTx,
    tenant: TenantRecord,
    rule: ResolvedTransition,
  ): Promise<void> {
    if (rule.id === 'TL-01') {
      const { rows } = await tx.query<{ ok: boolean }>(
        `SELECT (EXISTS (SELECT 1 FROM control.provisioning_jobs WHERE tenant_id = $1 AND step = 'COMPLETE')
                 AND EXISTS (SELECT 1 FROM control.tenants WHERE id = $1 AND verified_entity_ref IS NOT NULL)) AS ok`,
        [tenant.id],
      );
      if (!rows[0]?.ok)
        throw new ProblemError('CONTROL_TRANSITION_INVALID', {
          detail: 'TL-01 needs a COMPLETE provisioning job and a verified entity reference',
        });
    }
    if (rule.id === 'TL-05' && (await this.deps.payroll?.hasActiveRun(tenant.id)))
      throw new ProblemError('CONFLICT_STATE', {
        detail: 'TL-05 is deferred while a payroll run is in flight',
      });
  }

  private async apply(
    tx: ControlTx,
    tenant: TenantRecord,
    rule: ResolvedTransition,
    o: {
      reason: string;
      emergency: boolean;
      actor: TransitionActorRef;
      approvalId: string | null;
      correlationId: string;
      sourceIp?: string | null | undefined;
      extraDetail?: Record<string, unknown>;
    },
  ): Promise<TenantRecord> {
    const lockedFrom = rule.to === 'SECURITY_LOCK' ? tenant.status : null;
    const { rows } = await tx.query<TenantRow>(
      `UPDATE control.tenants
          SET status = $3, status_before_lock = $4, status_version = status_version + 1,
              status_changed_at = now(), updated_at = now()
        WHERE id = $1 AND status_version = $2
        RETURNING id, status, status_before_lock, status_version::text AS status_version, verified_entity_ref`,
      [tenant.id, tenant.statusVersion.toString(), rule.to, lockedFrom],
    );
    const row = rows[0];
    if (!row) throw new ProblemError('CONFLICT_VERSION_MISMATCH', { detail: 'tenant changed' });
    const updated = toTenant(row);

    await tx.query(
      `INSERT INTO control.tenant_status_history
         (id, tenant_id, from_status, to_status, status_version, transition_id, reason, actor_type,
          actor_id, approval_id, emergency)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        this.newId(),
        tenant.id,
        tenant.status,
        rule.to,
        updated.statusVersion.toString(),
        rule.id,
        o.reason,
        o.actor.type,
        o.actor.id,
        o.approvalId,
        o.emergency,
      ],
    );

    await this.audit(tx, {
      actor: o.actor,
      action: `tenant.transition.${rule.id}`,
      tenantId: tenant.id,
      resourceType: 'tenant',
      resourceId: tenant.id,
      detail: {
        from: tenant.status,
        to: rule.to,
        statusVersion: String(updated.statusVersion),
        transitionId: rule.id,
        emergency: o.emergency,
        approvalId: o.approvalId,
        reason: o.reason,
        ...o.extraDetail,
      },
      correlationId: o.correlationId,
      sourceIp: o.sourceIp,
    });

    // EVT-001 into the control outbox (aggregate = tenant; seq under the tenant row lock).
    const payload = parseProducerPayload(STATUS_EVENT, 1, {
      tenantId: tenant.id,
      fromStatus: tenant.status,
      toStatus: rule.to,
      statusVersion: Number(updated.statusVersion),
      transitionId: rule.id,
      emergency: o.emergency,
      at: this.now().toISOString(),
    });
    await tx.query(
      `INSERT INTO control.outbox_events
         (id, tenant_id, aggregate_type, aggregate_id, seq, event_type, event_version, payload)
       VALUES ($1, $2::uuid, 'tenant', $2::uuid::text,
               (SELECT coalesce(max(seq), 0) + 1 FROM control.outbox_events
                 WHERE aggregate_type = 'tenant' AND aggregate_id = $2::uuid::text),
               $3, 1, $4::jsonb)`,
      [this.newId(), tenant.id, STATUS_EVENT, JSON.stringify(payload)],
    );

    tx.afterCommit(async () => {
      try {
        await this.deps.publisher.publish(tenant.id, {
          status: updated.status,
          statusVersion: updated.statusVersion,
        });
      } catch (e) {
        this.deps.onPublishError?.(tenant.id, e);
      }
    });
    return updated;
  }

  private async lockTenant(tx: ControlTx, tenantId: string): Promise<TenantRecord> {
    const { rows } = await tx.query<TenantRow>(
      `SELECT id, status, status_before_lock, status_version::text AS status_version, verified_entity_ref
         FROM control.tenants WHERE id = $1 FOR UPDATE`,
      [tenantId],
    );
    const r = rows[0];
    if (!r) throw new ProblemError('NOT_FOUND_RESOURCE');
    return toTenant(r);
  }

  private async lockApproval(tx: ControlTx, id: string): Promise<ApprovalRow> {
    const { rows } = await tx.query<ApprovalRow>(
      `SELECT ${APPROVAL_COLUMNS} FROM control.approval_requests WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const r = rows[0];
    if (!r) throw new ProblemError('NOT_FOUND_RESOURCE');
    return r;
  }

  private async createApproval(
    tx: ControlTx,
    a: {
      actionType: ApprovalActionType;
      tenantId: string;
      reason: string;
      requestedBy: string;
      payload: Record<string, unknown>;
    },
  ): Promise<ApprovalRecord> {
    // Serialised by the caller's lock on the tenant row.
    const dup = await tx.query(
      `SELECT 1 FROM control.approval_requests
        WHERE target_tenant_id = $1 AND action_type = $2 AND status IN ('PENDING','APPROVED','EXECUTION_FAILED')`,
      [a.tenantId, a.actionType],
    );
    if (dup.rows.length > 0)
      throw new ProblemError('CONFLICT_DUPLICATE', {
        detail: `an open ${a.actionType} request already exists for this tenant`,
      });
    const { rows } = await tx.query<ApprovalRow>(
      `INSERT INTO control.approval_requests
         (id, action_type, target_tenant_id, payload, reason, requested_by, expires_at)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6, now() + make_interval(hours => $7))
       RETURNING ${APPROVAL_COLUMNS}`,
      [
        this.newId(),
        a.actionType,
        a.tenantId,
        JSON.stringify(a.payload),
        a.reason,
        a.requestedBy,
        APPROVAL_TTL_HOURS,
      ],
    );
    return toApproval(rows[0]!);
  }

  /** An ACTIVE operator holding SUPER_ADMIN (API-058/059/060 `SUPER_ADMIN`; the IdP check is S07). */
  private async requireSuperAdmin(tx: ControlTx, operatorId: string): Promise<void> {
    const { rows } = await tx.query<{ ok: boolean }>(
      `SELECT (status = 'ACTIVE' AND 'SUPER_ADMIN' = ANY(roles)) AS ok
         FROM control.platform_operators WHERE id = $1`,
      [operatorId],
    );
    if (!rows[0]?.ok) throw new ProblemError('AUTHZ_FORBIDDEN');
  }

  private async audit(
    tx: ControlTx,
    a: {
      actor: TransitionActorRef;
      action: string;
      tenantId: string;
      resourceType: string;
      resourceId: string;
      detail: Record<string, unknown>;
      correlationId: string;
      sourceIp?: string | null | undefined;
    },
  ): Promise<void> {
    const operator = a.actor.type === 'PLATFORM_OPERATOR';
    await appendPlatformAudit(tx, {
      actorType: operator ? 'PLATFORM_OPERATOR' : 'SYSTEM',
      actorId: operator ? a.actor.id : `${a.actor.type.toLowerCase()}:${a.actor.id}`,
      action: a.action,
      targetTenantId: a.tenantId,
      resourceType: a.resourceType,
      resourceId: a.resourceId,
      detail: a.detail,
      correlationId: a.correlationId,
      sourceIp: a.sourceIp ?? null,
    });
  }
}

/**
 * `beforePublish` hook for the control relay (JOB-003): republishes the kill-switch SET + PUBLISH for an
 * EVT-001 row (§5.4.7). Safe to replay — the publisher never lowers `status_version`.
 */
export function statusRepublishHook(
  publisher: TenantStatusPublisher,
): (event: { tenantId: string; eventType: string; payload: unknown }) => Promise<void> {
  return async (event) => {
    if (event.eventType !== STATUS_EVENT) return;
    const p = event.payload as { toStatus?: unknown; statusVersion?: unknown };
    if (!isTenantStatus(p.toStatus) || typeof p.statusVersion !== 'number')
      throw new Error('EVT-001 payload is malformed');
    await publisher.publish(event.tenantId, {
      status: p.toStatus,
      statusVersion: BigInt(p.statusVersion),
    });
  };
}
