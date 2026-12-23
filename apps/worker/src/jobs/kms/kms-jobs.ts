// JOB-019 `crypto.kms.telemetry` (R0 LLD §9.2: platform queue, scheduler hourly, read-only, safe to retry).
// [DERIVED, same as CONF-IMPL-R0-13] Runs as an in-process overlap-guarded loop (`startLoop`): it is a
// singleton platform job with no tenant, so the tenant-bound §9.1 envelope does not apply.
import {
  collectKmsTelemetry,
  type KmsInventoryReader,
  type KmsInventorySnapshot,
  type KmsTelemetryStore,
} from '@ems/crypto';

export const KMS_TELEMETRY_JOB = 'crypto.kms.telemetry';
/** §9.2 "scheduler hourly". */
export const KMS_TELEMETRY_EVERY_MS = 3_600_000;

export interface KmsTelemetryTickDeps {
  readonly inventory: KmsInventoryReader;
  readonly store: KmsTelemetryStore;
  /** `KmsRequestTally.drain` of the tally given to `kmsClientProvider`. */
  readonly drainTally: () => { requests: number; throttled: number };
  readonly now?: () => Date;
}

export const kmsTelemetryTick = (d: KmsTelemetryTickDeps): Promise<KmsInventorySnapshot> =>
  collectKmsTelemetry(d);
