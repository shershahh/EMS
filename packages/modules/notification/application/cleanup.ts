// JOB-014 `notification.cleanup` (R0 LLD §9.2, §10 data table: notification variables 90 d [ASSUMPTION],
// purged by JOB-014). Predicate delete in batches inside tenant transactions. In-flight rows (QUEUED,
// SENDING, RETRY_WAIT) are never deleted. Deleting the row drops `variables_enc` and ends the dedupe
// window (LLD §5.4.11 "same request within the retention window is a no-op").
// [DERIVED, CONF-IMPL-R0-S11-02] the LLD names the job and the 90 d retention but not the predicate:
// rows in a terminal status whose `created_at` is older than the retention are deleted.
import { tenantContext, uuidv7 } from '@ems/kernel';

import { DEFAULT_RETENTION_DAYS } from '../domain/dispatch-policy.js';
import type { NotificationTenantTx } from '../ports/index.js';

export const NOTIFICATION_CLEANUP_BATCH = 1_000;
const MAX_BATCHES = 50;

export interface NotificationCleanupDeps {
  tenantTx: NotificationTenantTx;
  retentionDays?: number;
}

export class NotificationCleanup {
  private readonly retentionDays: number;
  constructor(private readonly deps: NotificationCleanupDeps) {
    this.retentionDays = deps.retentionDays ?? DEFAULT_RETENTION_DAYS;
    if (!Number.isInteger(this.retentionDays) || this.retentionDays < 1)
      throw new RangeError('retentionDays must be a positive integer');
  }

  /** Returns the number of deleted rows. */
  async cleanupTenant(tenantId: string): Promise<number> {
    let total = 0;
    for (let i = 0; i < MAX_BATCHES; i++) {
      const n = await this.deps.tenantTx(
        tenantContext({
          tenantId,
          actor: { type: 'SYSTEM', id: 'system:notification-cleanup' },
          source: 'SCHEDULER',
          correlationId: `notify-cleanup-${uuidv7()}`,
          requestId: uuidv7(),
        }),
        async (tx) =>
          await tx.$executeRaw`
            DELETE FROM app.notifications WHERE (tenant_id, id) IN (
              SELECT tenant_id, id FROM app.notifications
               WHERE tenant_id = app.current_tenant()
                 AND status IN ('SENT','DELIVERED','BOUNCED','FAILED','SUPPRESSED')
                 AND created_at < now() - (${this.retentionDays}::int * interval '1 day')
               LIMIT ${NOTIFICATION_CLEANUP_BATCH})`,
      );
      total += n;
      if (n < NOTIFICATION_CLEANUP_BATCH) break;
    }
    return total;
  }
}
