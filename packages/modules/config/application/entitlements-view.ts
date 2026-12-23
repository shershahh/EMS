// API-029 GET /api/v1/entitlements (service level): `{modules[], quotas[{code, limit, used, pct}]}`.
import type { TenantContext } from '@ems/kernel';

import type { QuotaFacade, QuotaStatus } from './quota-service.js';

export interface EntitlementsOverview {
  readonly modules: readonly { code: string; enabled: boolean }[];
  readonly quotas: readonly QuotaStatus[];
}

export class EntitlementsView {
  constructor(
    private readonly entitlements: {
      listModules(tenantId: string): Promise<{ code: string; enabled: boolean }[]>;
    },
    private readonly quotas: Pick<QuotaFacade, 'listUsage'>,
  ) {}

  async view(ctx: TenantContext): Promise<EntitlementsOverview> {
    const [modules, quotas] = await Promise.all([
      this.entitlements.listModules(ctx.tenantId),
      this.quotas.listUsage(ctx),
    ]);
    return { modules, quotas };
  }
}
