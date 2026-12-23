// Idempotent flag registry sync (D-07): `INSERT .. ON CONFLICT (key) DO UPDATE` of description,
// value_type, owner_module and expires_at ONLY. `default_value` and every override are never touched
// after creation. Runs as `control_rw` (the only role with INSERT/UPDATE on control.feature_flags) in
// one transaction. A registry type change that would orphan the stored default is refused.
import type pg from 'pg';

import { valueMatchesType, type FlagValue } from '../domain/feature-flag.js';
import {
  FLAG_REGISTRY,
  validateFlagRegistry,
  type FlagRegistration,
} from '../domain/flag-registry.js';

export interface FlagSyncResult {
  readonly inserted: readonly string[];
  readonly updated: readonly string[];
  readonly unchanged: readonly string[];
}

export async function syncFlagRegistry(
  controlRwPool: pg.Pool,
  registry: readonly FlagRegistration[] = FLAG_REGISTRY,
): Promise<FlagSyncResult> {
  const problems = validateFlagRegistry(registry);
  if (problems.length > 0) throw new Error(`invalid flag registry: ${problems.join('; ')}`);

  const inserted: string[] = [];
  const updated: string[] = [];
  const unchanged: string[] = [];
  const client = await controlRwPool.connect();
  try {
    await client.query('BEGIN');
    for (const f of [...registry].sort((a, b) => a.key.localeCompare(b.key))) {
      const existing = await client.query<{ default_value: FlagValue }>(
        `SELECT default_value FROM control.feature_flags WHERE key = $1 FOR UPDATE`,
        [f.key],
      );
      const current = existing.rows[0];
      if (current && !valueMatchesType(f.valueType, current.default_value))
        throw new Error(
          `flag ${f.key}: stored default_value does not match registry valueType ${f.valueType}`,
        );
      const res = await client.query<{ inserted: boolean }>(
        `INSERT INTO control.feature_flags (key, description, value_type, default_value, owner_module, expires_at)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6::date)
         ON CONFLICT (key) DO UPDATE
            SET description = EXCLUDED.description, value_type = EXCLUDED.value_type,
                owner_module = EXCLUDED.owner_module, expires_at = EXCLUDED.expires_at,
                version = control.feature_flags.version + 1, updated_at = now()
          WHERE (control.feature_flags.description, control.feature_flags.value_type,
                 control.feature_flags.owner_module, control.feature_flags.expires_at)
                IS DISTINCT FROM (EXCLUDED.description, EXCLUDED.value_type, EXCLUDED.owner_module, EXCLUDED.expires_at)
         RETURNING (xmax = 0) AS inserted`,
        [
          f.key,
          f.description,
          f.valueType,
          JSON.stringify(f.defaultValue),
          f.ownerModule,
          f.expiresAt ?? null,
        ],
      );
      const row = res.rows[0];
      if (!row) unchanged.push(f.key);
      else if (row.inserted) inserted.push(f.key);
      else updated.push(f.key);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
  return { inserted, updated, unchanged };
}
