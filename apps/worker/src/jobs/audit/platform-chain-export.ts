// JOB-009 `audit.platform.chain_export` (platform, worker `control_rw`, concurrency 1, idempotent on the head
// row) — R0 LLD §9.2. Platform-level singleton: like the other tenant-less jobs (platform-jobs.ts) it runs as an
// in-process, overlap-guarded loop, because the §9.1 envelope binds a tenant. [DERIVED] The platform chain is
// chained inline at write time (PA-1), so only the daily export remains: the tick exports once per IST day
// after 02:00 (same hour as JOB-008); a restart repeats it harmlessly (write-once keys + head ledger).
import {
  exportPlatformAudit,
  type PlatformExportDeps,
  type PlatformExportResult,
} from '@ems/audit';

import { EXPORT_HOUR_IST, istDateAndHour } from '../export-jobs.js';

export const PLATFORM_CHAIN_EXPORT_JOB = 'audit.platform.chain_export';

export interface PlatformChainExportTickDeps extends PlatformExportDeps {
  readonly now?: () => number;
}

/** Returns a tick function holding the "already exported today" state. */
export function platformChainExportTick(
  d: PlatformChainExportTickDeps,
): () => Promise<PlatformExportResult[]> {
  let doneDate: string | undefined;
  return async () => {
    const { date, hour } = istDateAndHour((d.now ?? Date.now)());
    if (hour < EXPORT_HOUR_IST || doneDate === date) return [];
    const results = await exportPlatformAudit(d);
    doneDate = date;
    return results;
  };
}
