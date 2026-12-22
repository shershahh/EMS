// Platform audit chain writer — R0 LLD §6.5 / decision PA-1 (CONF-IMPL-R0-12): chained INLINE in the
// caller's control_rw transaction (no staging table): lock the single head row FOR UPDATE, assign
// seq = last_seq+1, hash = SHA-256(prev ‖ JCS(row)), INSERT the event, UPDATE the head. The head lock
// serialises concurrent writers so seq is contiguous; a rollback of the caller's tx rolls back the event.
import { CANONICAL_TS_SQL, chainHash, type PlatformAuditRow } from '../domain/canonical.js';
import type { PlatformTx } from '../ports/index.js';

export interface PlatformAuditInput {
  readonly actorType: 'PLATFORM_OPERATOR' | 'SYSTEM';
  readonly actorId: string;
  readonly action: string;
  readonly targetTenantId?: string | null;
  readonly resourceType: string;
  readonly resourceId: string;
  /** No Class A/B payloads ([BP] §1.9). */
  readonly detail?: Readonly<Record<string, unknown>>;
  readonly correlationId: string;
  readonly sourceIp?: string | null;
}

export class PlatformAuditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlatformAuditError';
  }
}

/** Appends one event to the platform chain inside `tx` (an open control_rw transaction). */
export async function appendPlatformAudit(
  tx: PlatformTx,
  input: PlatformAuditInput,
): Promise<{ seq: number; hash: string }> {
  for (const [k, v] of Object.entries({
    actorId: input.actorId,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    correlationId: input.correlationId,
  })) {
    if (v.trim() === '') throw new PlatformAuditError(`platform audit: ${k} must be non-empty`);
  }
  const head = (
    await tx.query<{ last_seq: string; last_hash: string }>(
      `SELECT last_seq, encode(last_hash, 'hex') AS last_hash FROM control.platform_audit_head WHERE id = 1 FOR UPDATE`,
    )
  ).rows[0];
  if (!head)
    throw new PlatformAuditError('platform audit head missing (migration 0015 not applied)');
  const seq = Number(head.last_seq) + 1;
  const prev = Buffer.from(head.last_hash, 'hex');
  // PostgreSQL formats the timestamp (microseconds, A1) so the stored `at` equals the hashed `at`.
  const at = (
    await tx.query<{ at: string }>(
      `SELECT to_char(date_trunc('microseconds', now()) AT TIME ZONE 'UTC', ${CANONICAL_TS_SQL}) AS at`,
    )
  ).rows[0]?.at;
  if (!at) throw new PlatformAuditError('platform audit: clock read failed');
  const row: PlatformAuditRow = {
    seq,
    actor_type: input.actorType,
    actor_id: input.actorId,
    action: input.action,
    target_tenant_id: input.targetTenantId ?? null,
    resource_type: input.resourceType,
    resource_id: input.resourceId,
    detail: input.detail ?? {},
    correlation_id: input.correlationId,
    source_ip: input.sourceIp ?? null,
    at,
  };
  const hash = chainHash(prev, row);
  await tx.query(
    `INSERT INTO control.platform_audit_events
       (seq, actor_type, actor_id, action, target_tenant_id, resource_type, resource_id, detail,
        correlation_id, source_ip, prev_hash, hash, at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,decode($11,'hex'),decode($12,'hex'),$13::timestamptz)`,
    [
      seq,
      row.actor_type,
      row.actor_id,
      row.action,
      row.target_tenant_id,
      row.resource_type,
      row.resource_id,
      JSON.stringify(row.detail),
      row.correlation_id,
      row.source_ip,
      prev.toString('hex'),
      hash.toString('hex'),
      at,
    ],
  );
  await tx.query(
    `UPDATE control.platform_audit_head SET last_seq = $1, last_hash = decode($2,'hex'), updated_at = now() WHERE id = 1`,
    [seq, hash.toString('hex')],
  );
  return { seq, hash: hash.toString('hex') };
}
