// PV-04 "seed tenant" (R0 LLD §5.2.2, §6.5 "System roles copy in app.roles"): in one TenantTx copy
// ref.system_roles (+ ref.system_role_permissions) into app.roles / app.role_permissions with
// `is_system = true`, and create the tenant's audit chain head. All inserts are ON CONFLICT DO NOTHING so a
// retried step converges. NOT seeded here: "default config" — R0 specifies no default configuration rows
// (OPEN-DECISION E1/CF1 family, see EXECUTION_CHECKPOINT §6); nothing is invented.
import { tenantContext, uuidv7 } from '@ems/kernel';

import type { TenantSeeder } from '../ports/index.js';

export interface SeedTx {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<number>;
}
export type SeedTenantTx = <T>(
  ctx: ReturnType<typeof tenantContext>,
  fn: (tx: SeedTx) => Promise<T>,
) => Promise<T>;

export const SEEDER_ACTOR_ID = 'system:provisioning';

export class PgTenantSeeder implements TenantSeeder {
  constructor(private readonly tenantTx: SeedTenantTx) {}

  async seed(tenantId: string): Promise<void> {
    const ctx = tenantContext({
      tenantId,
      actor: { type: 'SYSTEM', id: SEEDER_ACTOR_ID },
      source: 'SCHEDULER',
      correlationId: `provision-${uuidv7()}`,
      requestId: uuidv7(),
    });
    await this.tenantTx(ctx, async (tx) => {
      const templates = await tx.$queryRaw<{ code: string; name_i18n_key: string }[]>`
        SELECT code, name_i18n_key FROM ref.system_roles ORDER BY code`;
      for (const r of templates)
        await tx.$executeRaw`
          INSERT INTO app.roles (tenant_id, id, code, name, is_system)
          VALUES (${tenantId}::uuid, ${uuidv7()}::uuid, ${r.code}, ${r.name_i18n_key}, true)
          ON CONFLICT (tenant_id, code) DO NOTHING`;
      await tx.$executeRaw`
        INSERT INTO app.role_permissions (tenant_id, role_id, permission_key)
        SELECT ${tenantId}::uuid, r.id, p.permission_key
          FROM ref.system_role_permissions p
          JOIN app.roles r ON r.tenant_id = ${tenantId}::uuid AND r.code = p.role_code AND r.is_system
        ON CONFLICT DO NOTHING`;
      await tx.$executeRaw`
        INSERT INTO app.audit_chain_heads (tenant_id) VALUES (${tenantId}::uuid) ON CONFLICT DO NOTHING`;
    });
  }
}
