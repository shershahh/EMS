// Platform feature-flag writes — R0 LLD API-063 (PUT /platform/feature-flags/{key} and
// .../{key}/overrides/{scope}/{ref}), DB-014/015. Reads/evaluation are @ems/config (platform_ro).
//
// One `control_rw` transaction per call: re-check the operator role (SUPER_ADMIN or PLATFORM_SRE),
// lock the flag row, validate the value against `value_type`, write, append the platform audit row.
// No event (API-063: Events "—"). Override removal (DELETE) is not an API-063 verb and is not offered.
import { appendPlatformAudit } from '@ems/audit';
import {
  FLAG_KEY,
  FLAG_SELECT,
  OVERRIDE_SELECT,
  toFlagDefinition,
  toFlagOverride,
  validateScopeRef,
  valueMatchesType,
  type FeatureFlagDefinition,
  type FeatureFlagOverride,
  type FlagScope,
  type FlagValue,
} from '@ems/config';
import { ProblemError } from '@ems/kernel';

import type { ControlTx, ControlTxRunner } from '../ports/index.js';

/** Operator roles allowed to write flags (API-063). */
const WRITE_ROLES = ['SUPER_ADMIN', 'PLATFORM_SRE'] as const;

interface WriteBase {
  readonly key: string;
  readonly value: unknown;
  /** `control.platform_operators.id` of the caller. */
  readonly operatorId: string;
  readonly correlationId: string;
  readonly sourceIp?: string | null;
}
export type SetFlagDefaultRequest = WriteBase;
export interface SetFlagOverrideRequest extends WriteBase {
  readonly scope: string;
  readonly ref: string;
}

export interface FeatureFlagRecord {
  readonly definition: FeatureFlagDefinition;
  readonly overrides: readonly FeatureFlagOverride[];
}

export interface FeatureFlagAdminServiceDeps {
  readonly tx: ControlTxRunner;
}

export class FeatureFlagAdminService {
  constructor(private readonly deps: FeatureFlagAdminServiceDeps) {}

  /** API-063 PUT /feature-flags/{key}: replaces the L0 registry default (version + 1). */
  async setDefault(req: SetFlagDefaultRequest): Promise<FeatureFlagRecord> {
    this.assertKey(req.key);
    return this.deps.tx(async (tx) => {
      await this.requireWriter(tx, req.operatorId);
      const def = await this.lockFlag(tx, req.key);
      this.assertValue(def, req.value);
      await tx.query(
        `UPDATE control.feature_flags
            SET default_value = $2::jsonb, version = version + 1, updated_at = now()
          WHERE key = $1`,
        [req.key, JSON.stringify(req.value)],
      );
      await this.audit(tx, req, 'platform.feature_flag.set', req.key, null, {
        key: req.key,
        before: def.defaultValue,
        after: req.value,
        version: def.version + 1,
      });
      return this.load(tx, req.key);
    });
  }

  /** API-063 PUT /feature-flags/{key}/overrides/{scope}/{ref}: upserts one override. */
  async setOverride(req: SetFlagOverrideRequest): Promise<FeatureFlagRecord> {
    this.assertKey(req.key);
    const bad = validateScopeRef(req.scope, req.ref);
    if (bad) throw new ProblemError('VALIDATION_FAILED', { detail: bad });
    const scope = req.scope as FlagScope;
    return this.deps.tx(async (tx) => {
      await this.requireWriter(tx, req.operatorId);
      const def = await this.lockFlag(tx, req.key);
      this.assertValue(def, req.value);
      if (scope === 'TENANT') {
        const t = await tx.query(`SELECT 1 FROM control.tenants WHERE id = $1::uuid`, [req.ref]);
        if (t.rows.length === 0) throw new ProblemError('NOT_FOUND_RESOURCE');
      }
      const prev = await tx.query<{ value: FlagValue }>(
        `SELECT value FROM control.feature_flag_overrides
          WHERE flag_key = $1 AND scope = $2 AND scope_ref = $3`,
        [req.key, scope, req.ref],
      );
      await tx.query(
        `INSERT INTO control.feature_flag_overrides (flag_key, scope, scope_ref, value, updated_by)
         VALUES ($1, $2, $3, $4::jsonb, $5)
         ON CONFLICT (flag_key, scope, scope_ref) DO UPDATE
            SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [req.key, scope, req.ref, JSON.stringify(req.value), req.operatorId],
      );
      await this.audit(
        tx,
        req,
        'platform.feature_flag.override.set',
        `${req.key}/${scope}/${req.ref}`,
        scope === 'TENANT' ? req.ref : null,
        {
          key: req.key,
          scope,
          ref: req.ref,
          before: prev.rows[0]?.value ?? null,
          after: req.value,
        },
      );
      return this.load(tx, req.key);
    });
  }

  // ---- internals -------------------------------------------------------------------------------

  private assertKey(key: string): void {
    if (!FLAG_KEY.test(key))
      throw new ProblemError('VALIDATION_FAILED', { detail: 'invalid flag key' });
  }

  private assertValue(def: FeatureFlagDefinition, value: unknown): void {
    if (!valueMatchesType(def.valueType, value))
      throw new ProblemError('VALIDATION_FAILED', {
        detail: `value must be of type ${def.valueType}`,
      });
  }

  private async lockFlag(tx: ControlTx, key: string): Promise<FeatureFlagDefinition> {
    const { rows } = await tx.query<Parameters<typeof toFlagDefinition>[0]>(
      `SELECT ${FLAG_SELECT} FROM control.feature_flags WHERE key = $1 FOR UPDATE`,
      [key],
    );
    if (!rows[0]) throw new ProblemError('NOT_FOUND_RESOURCE');
    return toFlagDefinition(rows[0]);
  }

  private async load(tx: ControlTx, key: string): Promise<FeatureFlagRecord> {
    const d = await tx.query<Parameters<typeof toFlagDefinition>[0]>(
      `SELECT ${FLAG_SELECT} FROM control.feature_flags WHERE key = $1`,
      [key],
    );
    const o = await tx.query<Parameters<typeof toFlagOverride>[0]>(
      `SELECT ${OVERRIDE_SELECT} FROM control.feature_flag_overrides
        WHERE flag_key = $1 ORDER BY scope, scope_ref`,
      [key],
    );
    return { definition: toFlagDefinition(d.rows[0]!), overrides: o.rows.map(toFlagOverride) };
  }

  private async requireWriter(tx: ControlTx, operatorId: string): Promise<void> {
    const { rows } = await tx.query<{ ok: boolean }>(
      `SELECT (status = 'ACTIVE' AND roles && $2::text[]) AS ok
         FROM control.platform_operators WHERE id = $1`,
      [operatorId, [...WRITE_ROLES]],
    );
    if (!rows[0]?.ok) throw new ProblemError('AUTHZ_FORBIDDEN');
  }

  private async audit(
    tx: ControlTx,
    req: WriteBase,
    action: string,
    resourceId: string,
    targetTenantId: string | null,
    detail: Record<string, unknown>,
  ): Promise<void> {
    await appendPlatformAudit(tx, {
      actorType: 'PLATFORM_OPERATOR',
      actorId: req.operatorId,
      action,
      targetTenantId,
      resourceType: 'feature_flag',
      resourceId,
      detail,
      correlationId: req.correlationId,
      sourceIp: req.sourceIp ?? null,
    });
  }
}
