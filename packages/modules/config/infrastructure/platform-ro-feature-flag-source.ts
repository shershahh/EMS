// `control.feature_flags` / `control.feature_flag_overrides` read through a `platform_ro` pool
// (R0 LLD DB-014/015; platform_ro has SELECT only). Parameterised queries only.
import type pg from 'pg';

import type {
  FeatureFlagDefinition,
  FeatureFlagOverride,
  FlagScope,
  FlagValue,
  FlagValueType,
} from '../domain/feature-flag.js';
import type { FeatureFlagSource } from '../ports/index.js';

interface FlagRow {
  key: string;
  description: string;
  value_type: FlagValueType;
  default_value: FlagValue;
  owner_module: string;
  expires_at: string | null;
  version: number;
  updated_at: Date;
}
interface OverrideRow {
  flag_key: string;
  scope: FlagScope;
  scope_ref: string;
  value: FlagValue;
  updated_by: string;
  updated_at: Date;
}

const FLAG_COLS = `key, description, value_type, default_value, owner_module,
  to_char(expires_at, 'YYYY-MM-DD') AS expires_at, version, updated_at`;
const OVR_COLS = 'flag_key, scope, scope_ref, value, updated_by, updated_at';

export const toFlagDefinition = (r: FlagRow): FeatureFlagDefinition => ({
  key: r.key,
  description: r.description,
  valueType: r.value_type,
  defaultValue: r.default_value,
  ownerModule: r.owner_module,
  expiresAt: r.expires_at,
  version: r.version,
  updatedAt: r.updated_at,
});
export const toFlagOverride = (r: OverrideRow): FeatureFlagOverride => ({
  flagKey: r.flag_key,
  scope: r.scope,
  scopeRef: r.scope_ref,
  value: r.value,
  updatedBy: r.updated_by,
  updatedAt: r.updated_at,
});
export const FLAG_SELECT = FLAG_COLS;
export const OVERRIDE_SELECT = OVR_COLS;

export class PlatformRoFeatureFlagSource implements FeatureFlagSource {
  /** `pool` must connect as `platform_ro`. */
  constructor(private readonly pool: pg.Pool) {}

  async listFlags(): Promise<readonly FeatureFlagDefinition[]> {
    const { rows } = await this.pool.query<FlagRow>(
      `SELECT ${FLAG_COLS} FROM control.feature_flags ORDER BY key`,
    );
    return rows.map(toFlagDefinition);
  }

  async getFlag(key: string): Promise<FeatureFlagDefinition | null> {
    const { rows } = await this.pool.query<FlagRow>(
      `SELECT ${FLAG_COLS} FROM control.feature_flags WHERE key = $1`,
      [key],
    );
    return rows[0] ? toFlagDefinition(rows[0]) : null;
  }

  async listOverrides(key?: string): Promise<readonly FeatureFlagOverride[]> {
    const { rows } =
      key === undefined
        ? await this.pool.query<OverrideRow>(
            `SELECT ${OVR_COLS} FROM control.feature_flag_overrides ORDER BY flag_key, scope, scope_ref`,
          )
        : await this.pool.query<OverrideRow>(
            `SELECT ${OVR_COLS} FROM control.feature_flag_overrides WHERE flag_key = $1 ORDER BY scope, scope_ref`,
            [key],
          );
    return rows.map(toFlagOverride);
  }
}
