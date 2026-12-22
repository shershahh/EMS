// Read side of the platform API (R0 LLD §7.1 API-057 tenants, API-059 approvals, API-069 platform audit):
// `platform_ro` only (SELECT-only, default_transaction_read_only), keyset pagination ("C" cursor routes),
// no tenant business data — `control` rows only. The cursor is the last key seen, opaque to clients
// (base64url). Limits: page size ≤ 100 (default 50); audit window ≤ 92 days (§7.1).
import { ProblemError } from '@ems/kernel';
import type pg from 'pg';

import { TENANT_STATUSES, type TenantStatus } from '../domain/capability-policy.js';

export const MAX_PAGE = 100;
export const DEFAULT_PAGE = 50;
export const MAX_AUDIT_WINDOW_DAYS = 92;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface TenantDto {
  readonly id: string;
  readonly slug: string;
  readonly legalName: string;
  readonly status: TenantStatus;
  readonly statusVersion: string;
  readonly statusBeforeLock: TenantStatus | null;
  readonly planTier: string;
  readonly defaultLocale: string;
  readonly provisioning: { step: string; attempts: number; lastError: string | null } | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ApprovalRequestDto {
  readonly id: string;
  readonly actionType: string;
  readonly targetTenantId: string;
  readonly status: string;
  readonly reason: string;
  readonly requestedBy: string;
  readonly requestedAt: string;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly expiresAt: string;
  readonly version: number;
}

export interface PlatformAuditDto {
  readonly seq: number;
  readonly at: string;
  readonly actorType: string;
  readonly actorId: string;
  readonly action: string;
  readonly targetTenantId: string | null;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly detail: Record<string, unknown>;
  readonly correlationId: string;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

const enc = (v: string): string => Buffer.from(v, 'utf8').toString('base64url');
function dec(cursor: string | undefined): string | undefined {
  if (cursor === undefined) return undefined;
  try {
    return Buffer.from(cursor, 'base64url').toString('utf8');
  } catch {
    throw new ProblemError('VALIDATION_FAILED', { detail: 'cursor is not valid' });
  }
}
function pageSize(limit: number | undefined): number {
  const n = limit ?? DEFAULT_PAGE;
  if (!Number.isInteger(n) || n < 1 || n > MAX_PAGE)
    throw new ProblemError('VALIDATION_FAILED', { detail: `limit must be 1..${String(MAX_PAGE)}` });
  return n;
}

interface TenantRow {
  id: string;
  slug: string;
  legal_name: string;
  status: TenantStatus;
  status_version: string;
  status_before_lock: TenantStatus | null;
  plan_tier: string;
  default_locale: string;
  created_at: Date;
  updated_at: Date;
  p_step: string | null;
  p_attempts: number | null;
  p_error: string | null;
}

const TENANT_SQL = `
  SELECT t.id, t.slug, t.legal_name, t.status, t.status_version::text AS status_version, t.status_before_lock, t.plan_tier,
         t.default_locale, t.created_at, t.updated_at,
         j.step AS p_step, j.attempts AS p_attempts,
         CASE WHEN j.last_error LIKE 'residency=%' THEN NULL ELSE j.last_error END AS p_error
    FROM control.tenants t LEFT JOIN control.provisioning_jobs j ON j.tenant_id = t.id`;

const toTenant = (r: TenantRow): TenantDto => ({
  id: r.id,
  slug: r.slug,
  legalName: r.legal_name,
  status: r.status,
  statusVersion: r.status_version,
  statusBeforeLock: r.status_before_lock,
  planTier: r.plan_tier,
  defaultLocale: r.default_locale,
  provisioning:
    r.p_step === null
      ? null
      : { step: r.p_step, attempts: r.p_attempts ?? 0, lastError: r.p_error },
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

interface ApprovalRow {
  id: string;
  action_type: string;
  target_tenant_id: string;
  status: string;
  reason: string;
  requested_by: string;
  requested_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
  expires_at: Date;
  version: number;
}
const APPROVAL_SQL = `SELECT id, action_type, target_tenant_id, status, reason, requested_by, requested_at,
  decided_by, decided_at, expires_at, version FROM control.approval_requests`;
const toApproval = (r: ApprovalRow): ApprovalRequestDto => ({
  id: r.id,
  actionType: r.action_type,
  targetTenantId: r.target_tenant_id,
  status: r.status,
  reason: r.reason,
  requestedBy: r.requested_by,
  requestedAt: r.requested_at.toISOString(),
  decidedBy: r.decided_by,
  decidedAt: r.decided_at?.toISOString() ?? null,
  expiresAt: r.expires_at.toISOString(),
  version: r.version,
});

export class PlatformQueryService {
  /** `pool` must connect as `platform_ro`. */
  constructor(private readonly pool: pg.Pool) {}

  async getTenant(id: string): Promise<TenantDto> {
    if (!UUID.test(id)) throw new ProblemError('NOT_FOUND_RESOURCE');
    const { rows } = await this.pool.query<TenantRow>(`${TENANT_SQL} WHERE t.id = $1::uuid`, [id]);
    if (!rows[0]) throw new ProblemError('NOT_FOUND_RESOURCE');
    return toTenant(rows[0]);
  }

  async listTenants(q: {
    status?: string;
    cursor?: string;
    limit?: number;
  }): Promise<Page<TenantDto>> {
    if (q.status !== undefined && !(TENANT_STATUSES as readonly string[]).includes(q.status))
      throw new ProblemError('VALIDATION_FAILED', { detail: 'unknown status filter' });
    const n = pageSize(q.limit);
    const after = dec(q.cursor);
    if (after !== undefined && !UUID.test(after))
      throw new ProblemError('VALIDATION_FAILED', { detail: 'cursor is not valid' });
    const { rows } = await this.pool.query<TenantRow>(
      `${TENANT_SQL} WHERE ($1::text IS NULL OR t.status = $1) AND ($2::uuid IS NULL OR t.id > $2::uuid)
        ORDER BY t.id LIMIT $3`,
      [q.status ?? null, after ?? null, n + 1],
    );
    const items = rows.slice(0, n).map(toTenant);
    return { items, nextCursor: rows.length > n ? enc(items[items.length - 1]!.id) : null };
  }

  async listApprovals(q: {
    status?: string;
    cursor?: string;
    limit?: number;
  }): Promise<Page<ApprovalRequestDto>> {
    const statuses = ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'EXECUTED', 'EXECUTION_FAILED'];
    if (q.status !== undefined && !statuses.includes(q.status))
      throw new ProblemError('VALIDATION_FAILED', { detail: 'unknown status filter' });
    const n = pageSize(q.limit);
    const after = dec(q.cursor);
    if (after !== undefined && !UUID.test(after))
      throw new ProblemError('VALIDATION_FAILED', { detail: 'cursor is not valid' });
    const { rows } = await this.pool.query<ApprovalRow>(
      `${APPROVAL_SQL} WHERE ($1::text IS NULL OR status = $1) AND ($2::uuid IS NULL OR id > $2::uuid)
        ORDER BY id LIMIT $3`,
      [q.status ?? null, after ?? null, n + 1],
    );
    const items = rows.slice(0, n).map(toApproval);
    return { items, nextCursor: rows.length > n ? enc(items[items.length - 1]!.id) : null };
  }

  async getApproval(id: string): Promise<ApprovalRequestDto> {
    if (!UUID.test(id)) throw new ProblemError('NOT_FOUND_RESOURCE');
    const { rows } = await this.pool.query<ApprovalRow>(`${APPROVAL_SQL} WHERE id = $1::uuid`, [
      id,
    ]);
    if (!rows[0]) throw new ProblemError('NOT_FOUND_RESOURCE');
    return toApproval(rows[0]);
  }

  /** API-069: filters `tenantId`, `action`, `from`, `to` (window ≤ 92 days), keyset on `seq` (descending). */
  async listPlatformAudit(q: {
    tenantId?: string;
    action?: string;
    from?: Date;
    to?: Date;
    cursor?: string;
    limit?: number;
  }): Promise<Page<PlatformAuditDto>> {
    const n = pageSize(q.limit);
    const to = q.to ?? new Date();
    const from = q.from ?? new Date(to.getTime() - MAX_AUDIT_WINDOW_DAYS * 86_400_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to)
      throw new ProblemError('VALIDATION_FAILED', { detail: 'from/to is not a valid range' });
    if (to.getTime() - from.getTime() > MAX_AUDIT_WINDOW_DAYS * 86_400_000)
      throw new ProblemError('VALIDATION_FAILED', {
        detail: `range exceeds ${String(MAX_AUDIT_WINDOW_DAYS)} days`,
      });
    if (q.tenantId !== undefined && !UUID.test(q.tenantId))
      throw new ProblemError('VALIDATION_FAILED', { detail: 'tenantId is not a uuid' });
    const after = dec(q.cursor);
    if (after !== undefined && !/^\d{1,18}$/.test(after))
      throw new ProblemError('VALIDATION_FAILED', { detail: 'cursor is not valid' });
    const { rows } = await this.pool.query<{
      seq: string;
      at: Date;
      actor_type: string;
      actor_id: string;
      action: string;
      target_tenant_id: string | null;
      resource_type: string;
      resource_id: string;
      detail: Record<string, unknown>;
      correlation_id: string;
    }>(
      `SELECT seq::text, at, actor_type, actor_id, action, target_tenant_id, resource_type, resource_id,
              detail, correlation_id
         FROM control.platform_audit_events
        WHERE at >= $1 AND at <= $2 AND ($3::uuid IS NULL OR target_tenant_id = $3::uuid)
          AND ($4::text IS NULL OR action = $4) AND ($5::bigint IS NULL OR seq < $5::bigint)
        ORDER BY seq DESC LIMIT $6`,
      [from, to, q.tenantId ?? null, q.action ?? null, after ?? null, n + 1],
    );
    const items: PlatformAuditDto[] = rows.slice(0, n).map((r) => ({
      seq: Number(r.seq),
      at: r.at.toISOString(),
      actorType: r.actor_type,
      actorId: r.actor_id,
      action: r.action,
      targetTenantId: r.target_tenant_id,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      detail: r.detail,
      correlationId: r.correlation_id,
    }));
    return {
      items,
      nextCursor: rows.length > n ? enc(String(items[items.length - 1]!.seq)) : null,
    };
  }
}
