// `ref.modules` and `control.tenant_entitlements` read through a `platform_ro` pool (R0 LLD §10 row
// `t:{tid}:ent`; DDL LLD-R0-DB-012 / -058). platform_ro is SELECT-only with default_transaction_read_only.
// Parameterised queries only.
import type pg from 'pg';

import type { EntitlementRow, ModuleBit } from '../domain/entitlement-bitmap.js';
import type { EntitlementSource } from '../ports/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class PlatformRoEntitlementSource implements EntitlementSource {
  /** `pool` must connect as `platform_ro`. */
  constructor(private readonly pool: pg.Pool) {}

  async loadModules(): Promise<readonly ModuleBit[]> {
    const { rows } = await this.pool.query<{ code: string; bit_index: number }>(
      'SELECT code, bit_index FROM ref.modules',
    );
    return rows.map((r) => ({ code: r.code, bitIndex: r.bit_index }));
  }

  async loadEntitlements(tenantId: string): Promise<readonly EntitlementRow[]> {
    if (!UUID.test(tenantId)) throw new TypeError('tenantId must be a lowercase UUID');
    const { rows } = await this.pool.query<{
      module_code: string;
      enabled: boolean;
      valid_until: Date | null;
      version: number;
    }>(
      'SELECT module_code, enabled, valid_until, version FROM control.tenant_entitlements WHERE tenant_id = $1',
      [tenantId],
    );
    return rows.map((r) => ({
      moduleCode: r.module_code,
      enabled: r.enabled,
      validUntil: r.valid_until,
      version: r.version,
    }));
  }
}
