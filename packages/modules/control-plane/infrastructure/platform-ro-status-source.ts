// `control.tenants` / `control.capability_matrix` read through a `platform_ro` pool (R0 LLD §3
// "control_rw / platform_ro pools for control plane", §5.1 "TenantGuard (platform_ro, cache)").
// platform_ro is SELECT-only on `control` with default_transaction_read_only = on (§6.2.1).
// Parameterised queries only; status_version is cast to text so bigint never passes through a JS number.
import type pg from 'pg';

import {
  capabilityMatrix,
  isCapability,
  isCapabilityMode,
  isTenantStatus,
  type Capability,
  type CapabilityMatrix,
  type CapabilityMode,
  type TenantStatus,
  type TenantStatusSnapshot,
} from '../domain/capability-policy.js';
import type { TenantStatusSource } from '../ports/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class PlatformRoStatusSource implements TenantStatusSource {
  /** `pool` must connect as `platform_ro`. */
  constructor(private readonly pool: pg.Pool) {}

  async get(tenantId: string): Promise<TenantStatusSnapshot | null> {
    if (!UUID.test(tenantId)) throw new TypeError('tenantId must be a lowercase UUID');
    const { rows } = await this.pool.query<{ status: string; status_version: string }>(
      'SELECT status, status_version::text AS status_version FROM control.tenants WHERE id = $1',
      [tenantId],
    );
    const row = rows[0];
    if (!row) return null;
    if (!isTenantStatus(row.status)) throw new Error('control.tenants.status outside the DDL set');
    return { status: row.status, statusVersion: BigInt(row.status_version) };
  }

  async loadCapabilityMatrix(): Promise<CapabilityMatrix> {
    const { rows } = await this.pool.query<{
      state: string;
      capability: string;
      mode: string;
      matrix_version: number;
    }>('SELECT state, capability, mode, matrix_version FROM control.capability_matrix');
    const versions = new Set(rows.map((r) => r.matrix_version));
    if (versions.size !== 1)
      throw new Error(
        `capability matrix must hold exactly one matrix_version, found ${versions.size}`,
      );
    const typed: Array<{ state: TenantStatus; capability: Capability; mode: CapabilityMode }> = [];
    for (const r of rows) {
      if (!isTenantStatus(r.state) || !isCapability(r.capability) || !isCapabilityMode(r.mode))
        throw new Error('capability matrix row outside the DDL vocabulary');
      typed.push({ state: r.state, capability: r.capability, mode: r.mode });
    }
    return capabilityMatrix([...versions][0]!, typed);
  }
}
