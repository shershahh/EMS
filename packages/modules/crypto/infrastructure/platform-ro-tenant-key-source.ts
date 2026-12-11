// `control.tenant_keys` (LLD-R0-DB-018, migration 0006) read through a `platform_ro` pool. platform_ro is
// SELECT-only on `control` with default_transaction_read_only = on (§6.2.1). Parameterised queries only.
// §5.4.9.1: encrypt uses the `ACTIVE` KEK row; decrypt is limited to the ARNs of `ACTIVE` and
// `DECRYPT_ONLY` rows. `SCHEDULED_DELETION` / `DESTROYED` rows are never used (fail closed).
import type pg from 'pg';

import type { TenantKeyClass } from '../domain/encryption-context.js';
import type { TenantKekSet, TenantKeySource } from '../ports/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class PlatformRoTenantKeySource implements TenantKeySource {
  /** `pool` must connect as `platform_ro`. */
  constructor(private readonly pool: pg.Pool) {}

  async kekSet(tenantId: string, cls: TenantKeyClass): Promise<TenantKekSet> {
    if (!UUID.test(tenantId)) throw new TypeError('tenantId must be a lowercase UUID');
    if (cls !== 'A' && cls !== 'B') throw new TypeError('tenant key class must be A or B');
    const { rows } = await this.pool.query<{ kms_key_arn: string | null; status: string }>(
      `SELECT kms_key_arn, status FROM control.tenant_keys
        WHERE tenant_id = $1 AND purpose = $2 AND status IN ('ACTIVE','DECRYPT_ONLY')
        ORDER BY key_version DESC`,
      [tenantId, cls === 'A' ? 'KEK_A' : 'KEK_B'],
    );
    let active: string | null = null;
    const decryptable: string[] = [];
    for (const r of rows) {
      // kek_has_arn CHECK guarantees an ARN on KEK rows; re-checked rather than trusted.
      if (!r.kms_key_arn) throw new Error('control.tenant_keys KEK row without kms_key_arn');
      decryptable.push(r.kms_key_arn);
      if (r.status === 'ACTIVE') active = r.kms_key_arn;
    }
    return { active, decryptable };
  }
}
