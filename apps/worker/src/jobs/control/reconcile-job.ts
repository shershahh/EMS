// JOB-016 `control.reconcile` — R0 LLD §9.2 (platform, control-plane), §14.3 "Partial failure (post-commit hook) …
// provisioning reconcile" and LLD-R0-TEST-021 ("every tenant has `tenant_routing` + storage config; 0 orphans").
// A platform singleton (no tenant, so no tenant-bound envelope; same shape as JOB-019/022): an overlap-guarded loop
// that reads `control.*` as `platform_ro` and does exactly two things.
//   1. RESUME  — a saga that is neither COMPLETE nor FAILED_NEEDS_OPERATOR and has not moved for `staleAfterSeconds`
//                lost its post-commit enqueue (or its worker): re-enqueue `control.provisioning.step` (a signed,
//                tenant-bound job; the saga steps are compare-and-set, so a duplicate is harmless).
//   2. REPORT  — a tenant whose saga is past PV-03 (or that has no saga row at all) but lacks its `tenant_routing`
//                or `tenant_storage_configs` row is an ORPHAN. It is reported (`onOrphans`) and NEVER repaired
//                here: inventing routing/storage values is not this job's decision (operator action).
// [DERIVED, recorded as D-62] The LLD names the job and the invariant but not the stale threshold (120 s) or the
// orphan remediation; both are the smallest safe choices. PURGED tenants are ignored.
import type { EnqueueService } from '@ems/kernel';
import type { Pool } from 'pg';

import { PROVISIONING_ACTOR, PROVISIONING_STEP_JOB } from '../provisioning-jobs.js';

export const CONTROL_RECONCILE_JOB = 'control.reconcile';
export const CONTROL_RECONCILE_EVERY_MS = 60_000;
export const RECONCILE_STALE_AFTER_SECONDS = 120;

export interface ReconcileDeps {
  readonly pool: Pick<Pool, 'query'>; // platform_ro
  readonly enqueue: EnqueueService;
  readonly staleAfterSeconds?: number;
  readonly now?: () => number;
  readonly onOrphans?: (orphans: ReconcileOrphan[]) => void;
}

export interface ReconcileOrphan {
  readonly tenantId: string;
  readonly missingRouting: boolean;
  readonly missingStorageConfig: boolean;
}

export interface ReconcileResult {
  readonly resumed: string[];
  readonly orphans: ReconcileOrphan[];
}

/** Steps before PV-03 completes: routing/storage rows legitimately do not exist yet. */
const BEFORE_PV03 = ['PENDING', 'KEYS_CREATED', 'HMAC_CREATED'];

export async function controlReconcileTick(d: ReconcileDeps): Promise<ReconcileResult> {
  const stale = d.staleAfterSeconds ?? RECONCILE_STALE_AFTER_SECONDS;
  const now = (d.now ?? Date.now)();
  const bucket = new Date(now).toISOString().slice(0, 16).replace(/[-:T]/g, '');

  const stuck = await d.pool.query<{ tenant_id: string }>(
    `SELECT j.tenant_id::text AS tenant_id
       FROM control.provisioning_jobs j JOIN control.tenants t ON t.id = j.tenant_id
      WHERE j.step NOT IN ('COMPLETE','FAILED_NEEDS_OPERATOR') AND t.status <> 'PURGED'
        AND j.updated_at < to_timestamp($1::double precision / 1000) - make_interval(secs => $2::int)
      ORDER BY j.tenant_id`,
    [now, stale],
  );
  const resumed: string[] = [];
  for (const { tenant_id: tenantId } of stuck.rows) {
    await d.enqueue.enqueue({
      queue: 'platform',
      jobName: PROVISIONING_STEP_JOB,
      tenantId,
      jobId: `provreconcile__${tenantId}__${bucket}`,
      payload: { tenantId },
      actorId: PROVISIONING_ACTOR,
    });
    resumed.push(tenantId);
  }

  const orphanRows = await d.pool.query<{
    tenant_id: string;
    missing_routing: boolean;
    missing_storage: boolean;
  }>(
    `SELECT t.id::text AS tenant_id, (r.tenant_id IS NULL) AS missing_routing, (s.tenant_id IS NULL) AS missing_storage
       FROM control.tenants t
       LEFT JOIN control.tenant_routing r ON r.tenant_id = t.id
       LEFT JOIN control.tenant_storage_configs s ON s.tenant_id = t.id
       LEFT JOIN control.provisioning_jobs j ON j.tenant_id = t.id
      WHERE t.status <> 'PURGED' AND (r.tenant_id IS NULL OR s.tenant_id IS NULL)
        AND (j.step IS NULL OR j.step <> ALL($1::text[]))
      ORDER BY t.id`,
    [BEFORE_PV03],
  );
  const orphans = orphanRows.rows.map((o) => ({
    tenantId: o.tenant_id,
    missingRouting: o.missing_routing,
    missingStorageConfig: o.missing_storage,
  }));
  if (orphans.length > 0) d.onOrphans?.(orphans);
  return { resumed, orphans };
}
