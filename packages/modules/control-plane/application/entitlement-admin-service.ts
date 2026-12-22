// Platform entitlement / quota writes — R0 LLD API-061 (PUT tenants/{id}/entitlements/{module}) and
// API-062 (PUT tenants/{id}/quotas/{quota}), EVT-003 config.entitlements.changed.v1, DB-012/013/020.
//
// One `control_rw` transaction per call: lock the tenant row (serialises the outbox seq), validate the
// module / quota code against `ref.*`, upsert the row (version + 1), append the platform audit row and
// the EVT-003 outbox row. After COMMIT the redis-control mirrors are refreshed (`t:{tid}:ent` bitmap +
// version, `quota:{tid}:{code}`); a mirror failure does not fail the write: the entitlement mirror
// adapter deletes the key so readers miss and rebuild from the database (fail closed), and the
// failure is reported through `onMirrorError`. API-063 (feature flags) is not here (see report).
import { appendPlatformAudit } from '@ems/audit';
import { parseProducerPayload } from '@ems/contracts';
import { ProblemError, uuidv7 } from '@ems/kernel';

import type { ControlTx, ControlTxRunner, EntitlementMirror, QuotaMirror } from '../ports/index.js';

const EVENT = 'config.entitlements.changed';
/** `control.tenant_entitlements.source` CHECK (DB-012). */
export const ENTITLEMENT_SOURCES = ['PLAN', 'CONSOLE', 'TRIAL', 'BILLING'] as const;
export type EntitlementSource = (typeof ENTITLEMENT_SOURCES)[number];
// numeric(20,4) >= 0 as a decimal string (primitives.ts DecimalString, without the sign).
const LIMIT = /^\d{1,16}(\.\d{1,4})?$/;

export interface SetEntitlementRequest {
  readonly tenantId: string;
  readonly moduleCode: string;
  readonly enabled: boolean;
  readonly source: string;
  readonly validUntil?: string | Date | null;
  /** `control.platform_operators.id` of the caller (must be ACTIVE SUPER_ADMIN). */
  readonly operatorId: string;
  readonly correlationId: string;
  readonly sourceIp?: string | null;
}

export interface SetQuotaRequest {
  readonly tenantId: string;
  readonly quotaCode: string;
  /** decimal string >= 0, numeric(20,4). */
  readonly limit: string;
  readonly operatorId: string;
  readonly correlationId: string;
  readonly sourceIp?: string | null;
}

export interface EntitlementRecord {
  readonly tenantId: string;
  readonly moduleCode: string;
  readonly enabled: boolean;
  readonly source: EntitlementSource;
  readonly validUntil: Date | null;
  readonly version: number;
  readonly updatedBy: string;
  readonly updatedAt: Date;
}

export interface QuotaRecord {
  readonly tenantId: string;
  readonly quotaCode: string;
  readonly limit: string;
  readonly version: number;
  readonly updatedBy: string;
  readonly updatedAt: Date;
}

export interface EntitlementAdminServiceDeps {
  readonly tx: ControlTxRunner;
  readonly entitlements: EntitlementMirror;
  readonly quotas: QuotaMirror;
  readonly newId?: () => string;
  readonly onMirrorError?: (tenantId: string, error: unknown) => void;
}

interface EntRow {
  tenant_id: string;
  module_code: string;
  enabled: boolean;
  source: EntitlementSource;
  valid_until: Date | string | null;
  version: number;
  updated_by: string;
  updated_at: Date | string;
}
interface QuotaRow {
  tenant_id: string;
  quota_code: string;
  limit_value: string;
  version: number;
  updated_by: string;
  updated_at: Date | string;
}

const toDate = (v: Date | string): Date => (v instanceof Date ? v : new Date(v));

export class EntitlementAdminService {
  private readonly newId: () => string;

  constructor(private readonly deps: EntitlementAdminServiceDeps) {
    this.newId = deps.newId ?? uuidv7;
  }

  /** API-061. */
  async setEntitlement(req: SetEntitlementRequest): Promise<EntitlementRecord> {
    if (!(ENTITLEMENT_SOURCES as readonly string[]).includes(req.source))
      throw new ProblemError('VALIDATION_FAILED', {
        detail: `source must be one of ${ENTITLEMENT_SOURCES.join(', ')}`,
      });
    let validUntil: Date | null = null;
    if (req.validUntil !== undefined && req.validUntil !== null) {
      validUntil = req.validUntil instanceof Date ? req.validUntil : new Date(req.validUntil);
      if (Number.isNaN(validUntil.getTime()))
        throw new ProblemError('VALIDATION_FAILED', {
          detail: 'validUntil is not a valid timestamp',
        });
    }

    const row = await this.deps.tx(async (tx) => {
      await this.requireSuperAdmin(tx, req.operatorId);
      await this.lockTenant(tx, req.tenantId);
      const mod = await tx.query(`SELECT 1 FROM ref.modules WHERE code = $1`, [req.moduleCode]);
      if (mod.rows.length === 0)
        throw new ProblemError('VALIDATION_FAILED', { detail: 'unknown module' });

      const { rows } = await tx.query<EntRow>(
        `INSERT INTO control.tenant_entitlements
           (tenant_id, module_code, enabled, source, valid_until, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (tenant_id, module_code) DO UPDATE
            SET enabled = EXCLUDED.enabled, source = EXCLUDED.source,
                valid_until = EXCLUDED.valid_until, updated_by = EXCLUDED.updated_by,
                version = control.tenant_entitlements.version + 1, updated_at = now()
         RETURNING tenant_id, module_code, enabled, source, valid_until, version, updated_by, updated_at`,
        [req.tenantId, req.moduleCode, req.enabled, req.source, validUntil, req.operatorId],
      );
      const saved = rows[0]!;
      await this.audit(tx, req, 'tenant.entitlement.set', 'tenant_entitlement', req.moduleCode, {
        moduleCode: req.moduleCode,
        enabled: req.enabled,
        source: req.source,
        validUntil: validUntil?.toISOString() ?? null,
        version: saved.version,
      });
      await this.emit(tx, req.tenantId);
      tx.afterCommit(async () => {
        try {
          await this.deps.entitlements.refresh(req.tenantId);
        } catch (e) {
          this.deps.onMirrorError?.(req.tenantId, e);
        }
      });
      return saved;
    });
    return {
      tenantId: row.tenant_id,
      moduleCode: row.module_code,
      enabled: row.enabled,
      source: row.source,
      validUntil: row.valid_until === null ? null : toDate(row.valid_until),
      version: row.version,
      updatedBy: row.updated_by,
      updatedAt: toDate(row.updated_at),
    };
  }

  /** API-062. */
  async setQuota(req: SetQuotaRequest): Promise<QuotaRecord> {
    if (!LIMIT.test(req.limit))
      throw new ProblemError('VALIDATION_FAILED', {
        detail: 'limit must be a decimal string >= 0 (numeric(20,4))',
      });

    const row = await this.deps.tx(async (tx) => {
      await this.requireSuperAdmin(tx, req.operatorId);
      await this.lockTenant(tx, req.tenantId);
      const q = await tx.query(`SELECT 1 FROM ref.quotas WHERE code = $1`, [req.quotaCode]);
      if (q.rows.length === 0)
        throw new ProblemError('VALIDATION_FAILED', { detail: 'unknown quota' });

      const { rows } = await tx.query<QuotaRow>(
        `INSERT INTO control.tenant_quotas (tenant_id, quota_code, limit_value, updated_by)
         VALUES ($1, $2, $3::numeric, $4)
         ON CONFLICT (tenant_id, quota_code) DO UPDATE
            SET limit_value = EXCLUDED.limit_value, updated_by = EXCLUDED.updated_by,
                version = control.tenant_quotas.version + 1, updated_at = now()
         RETURNING tenant_id, quota_code, limit_value::text AS limit_value, version, updated_by, updated_at`,
        [req.tenantId, req.quotaCode, req.limit, req.operatorId],
      );
      const saved = rows[0]!;
      await this.audit(tx, req, 'tenant.quota.set', 'tenant_quota', req.quotaCode, {
        quotaCode: req.quotaCode,
        limit: saved.limit_value,
        version: saved.version,
      });
      await this.emit(tx, req.tenantId);
      tx.afterCommit(async () => {
        try {
          await this.deps.quotas.publish(req.tenantId, req.quotaCode, saved.limit_value);
        } catch (e) {
          this.deps.onMirrorError?.(req.tenantId, e);
        }
      });
      return saved;
    });
    return {
      tenantId: row.tenant_id,
      quotaCode: row.quota_code,
      limit: row.limit_value,
      version: row.version,
      updatedBy: row.updated_by,
      updatedAt: toDate(row.updated_at),
    };
  }

  // ---- internals -------------------------------------------------------------------------------

  /** EVT-003: full post-change snapshot of the tenant's rows; `version` = sum of all row versions. */
  private async emit(tx: ControlTx, tenantId: string): Promise<void> {
    const mods = await tx.query<{ module_code: string; enabled: boolean; version: number }>(
      `SELECT module_code, enabled, version FROM control.tenant_entitlements
        WHERE tenant_id = $1 ORDER BY module_code`,
      [tenantId],
    );
    const quotas = await tx.query<{ quota_code: string; limit_value: string; version: number }>(
      `SELECT quota_code, limit_value::text AS limit_value, version FROM control.tenant_quotas
        WHERE tenant_id = $1 ORDER BY quota_code`,
      [tenantId],
    );
    const version =
      mods.rows.reduce((s, r) => s + r.version, 0) + quotas.rows.reduce((s, r) => s + r.version, 0);
    const payload = parseProducerPayload(EVENT, 1, {
      tenantId,
      modules: mods.rows.map((r) => ({ code: r.module_code, enabled: r.enabled })),
      quotas: quotas.rows.map((r) => ({ code: r.quota_code, limit: r.limit_value })),
      version,
    });
    await tx.query(
      `INSERT INTO control.outbox_events
         (id, tenant_id, aggregate_type, aggregate_id, seq, event_type, event_version, payload)
       VALUES ($1, $2::uuid, 'tenant', $2::uuid::text,
               (SELECT coalesce(max(seq), 0) + 1 FROM control.outbox_events
                 WHERE aggregate_type = 'tenant' AND aggregate_id = $2::uuid::text),
               $3, 1, $4::jsonb)`,
      [this.newId(), tenantId, EVENT, JSON.stringify(payload)],
    );
  }

  private async lockTenant(tx: ControlTx, tenantId: string): Promise<void> {
    const { rows } = await tx.query(`SELECT 1 FROM control.tenants WHERE id = $1 FOR UPDATE`, [
      tenantId,
    ]);
    if (rows.length === 0) throw new ProblemError('NOT_FOUND_RESOURCE');
  }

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
    req: {
      tenantId: string;
      operatorId: string;
      correlationId: string;
      sourceIp?: string | null | undefined;
    },
    action: string,
    resourceType: string,
    resourceId: string,
    detail: Record<string, unknown>,
  ): Promise<void> {
    await appendPlatformAudit(tx, {
      actorType: 'PLATFORM_OPERATOR',
      actorId: req.operatorId,
      action,
      targetTenantId: req.tenantId,
      resourceType,
      resourceId,
      detail,
      correlationId: req.correlationId,
      sourceIp: req.sourceIp ?? null,
    });
  }
}
