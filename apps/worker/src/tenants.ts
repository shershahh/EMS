// Tenant lister over `control.tenants` as `platform_ro` (R0 LLD §5.1): every tenant that is not PURGED.
import type { Pool } from 'pg';

import type { TenantLister } from './jobs/ports.js';

export class PlatformRoTenantLister implements TenantLister {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}
  async listActiveTenantIds(): Promise<string[]> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT id FROM control.tenants WHERE status <> 'PURGED' ORDER BY id`,
    );
    return rows.map((r) => r.id);
  }
}
