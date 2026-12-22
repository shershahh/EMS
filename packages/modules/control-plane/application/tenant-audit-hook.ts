// Tenant-side audit row of a lifecycle transition — R0 LLD §5.2.1 TL table ("platform audit + tenant audit"),
// §5.4.5, §13.4. The platform row is written inline in the control tx (LifecycleService). The tenant row
// lives in RLS-isolated `app.audit_pending`, so it cannot share the control transaction. It is therefore
// written from the control relay (JOB-003) `beforePublish` hook, which is retried (backoff, then dead) and
// therefore at-least-once; the row is made idempotent by `correlation_id = "control-<outbox row id>"`
// (the relay sets it) checked inside the tenant tx under an advisory lock — so a retry or a replay never
// adds a second row and a transition with no tenant audit row can never be silently published.
// [DERIVED, CONF-IMPL-R0-16] actor = SYSTEM `system:control-plane` (the operator identity stays in the
// platform chain, Class C, and is not disclosed to the tenant); `reason` = the transition code and
// statuses, not the operator's free text (internal; kept in `control.tenant_status_history` + platform
// chain); before/after = AUDIT-B hashes of `{status}` / `{status,statusVersion,transitionId,emergency}`.
import type { AuditFacade, AuditTenantTx } from '@ems/audit';
import { tenantContext, uuidv7 } from '@ems/kernel';

export const TENANT_AUDIT_ACTION = 'control.tenant.status_change';
export const TENANT_AUDIT_ACTOR = 'system:control-plane';
const STATUS_EVENT = 'control.tenant.status_changed';

export interface TenantAuditHookDeps {
  readonly audit: AuditFacade;
  readonly tenantTx: AuditTenantTx;
}

interface StatusPayload {
  fromStatus: string;
  toStatus: string;
  statusVersion: number;
  transitionId: string;
  emergency: boolean;
}

function parse(p: unknown): StatusPayload {
  const o = p as Partial<StatusPayload> | null;
  if (
    !o ||
    typeof o.fromStatus !== 'string' ||
    typeof o.toStatus !== 'string' ||
    typeof o.statusVersion !== 'number' ||
    typeof o.transitionId !== 'string' ||
    typeof o.emergency !== 'boolean'
  )
    throw new Error('EVT-001 payload is malformed');
  return o as StatusPayload;
}

export function tenantAuditHook(
  deps: TenantAuditHookDeps,
): (event: {
  tenantId: string;
  eventType: string;
  payload: unknown;
  correlationId: string;
}) => Promise<void> {
  return async (event) => {
    if (event.eventType !== STATUS_EVENT) return;
    const p = parse(event.payload);
    const ctx = tenantContext({
      tenantId: event.tenantId,
      actor: { type: 'SYSTEM', id: TENANT_AUDIT_ACTOR },
      source: 'SCHEDULER',
      correlationId: event.correlationId,
      requestId: uuidv7(),
    });
    await deps.tenantTx(ctx, async (tx) => {
      const lock = `${event.tenantId}:${event.correlationId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
      const seen = await tx.$queryRaw<{ n: string }[]>`
        SELECT (
          (SELECT count(*) FROM app.audit_pending
            WHERE tenant_id = ${event.tenantId}::uuid AND action = ${TENANT_AUDIT_ACTION}
              AND correlation_id = ${event.correlationId})
          +
          (SELECT count(*) FROM app.audit_events
            WHERE tenant_id = ${event.tenantId}::uuid AND action = ${TENANT_AUDIT_ACTION}
              AND correlation_id = ${event.correlationId})
        )::text AS n`;
      if (Number(seen[0]?.n ?? 0) > 0) return;
      await deps.audit.record(tx, ctx, {
        action: TENANT_AUDIT_ACTION,
        resourceType: 'tenant',
        resourceId: event.tenantId,
        before: { status: p.fromStatus },
        after: {
          status: p.toStatus,
          statusVersion: p.statusVersion,
          transitionId: p.transitionId,
          emergency: p.emergency,
        },
        reason: `${p.transitionId}: ${p.fromStatus} -> ${p.toStatus}${p.emergency ? ' (emergency)' : ''}`,
        sourceChannel: 'CONSOLE',
      });
    });
  };
}

/** Runs several `beforePublish` hooks in order; any failure fails the publication (retry, then dead). */
export function chainHooks<E>(...hooks: ((e: E) => Promise<void>)[]): (e: E) => Promise<void> {
  return async (e) => {
    for (const h of hooks) await h(e);
  };
}
