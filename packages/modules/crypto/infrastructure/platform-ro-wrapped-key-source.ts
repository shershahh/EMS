// ACTIVE wrapped HMAC / AUDIT-B secret rows of `control.tenant_keys` read through `platform_ro` (§5.4.9.1).
import type pg from 'pg';

import type { TenantSecretPurpose } from '../application/tenant-secrets.js';
import type { WrappedKey, WrappedKeySource } from '../ports/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class PlatformRoWrappedKeySource implements WrappedKeySource {
  constructor(private readonly pool: pg.Pool) {}

  async activeWrapped(tenantId: string, purpose: TenantSecretPurpose): Promise<WrappedKey | null> {
    if (!UUID.test(tenantId)) throw new TypeError('tenantId must be a lowercase UUID');
    const { rows } = await this.pool.query<{ key_version: number; wrapped_material: Buffer }>(
      `SELECT key_version, wrapped_material FROM control.tenant_keys
        WHERE tenant_id = $1 AND purpose = $2 AND status = 'ACTIVE' AND wrapped_material IS NOT NULL`,
      [tenantId, purpose],
    );
    const r = rows[0];
    return r ? { version: r.key_version, wrapped: r.wrapped_material } : null;
  }
}
