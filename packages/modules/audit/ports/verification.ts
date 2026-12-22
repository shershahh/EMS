// Ports of the API-046 chain-verification job (R0 LLD §5.4.5, API table LLD-R0-API-046). The LLD defines no
// table for job state, so state lives behind `VerificationStore` (production: Redis, 24 h TTL).
export type VerificationStatus = 'PENDING' | 'RUNNING' | 'OK' | 'FAILED';

export interface VerificationRecord {
  readonly status: VerificationStatus;
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly rowsChecked: number;
  readonly firstBadSeq?: number;
  readonly headHash?: string;
  /** Stable machine code (`GAP` | `PREV_HASH` | `HASH` | `RANGE_EXCEEDS_CHAIN` | `PREDECESSOR_MISSING` | `VERIFY_ERROR`). */
  readonly error?: string;
  readonly requestedBy: string;
  readonly createdAt: string;
}

/** Tenant-keyed: a record is only reachable with its own tenant id. */
export interface VerificationStore {
  put(tenantId: string, id: string, record: VerificationRecord): Promise<void>;
  get(tenantId: string, id: string): Promise<VerificationRecord | null>;
}

/** Schedules the worker job for a verification (production: signed, tenant-bound EnqueueService envelope). */
export interface VerificationEnqueuer {
  enqueue(tenantId: string, id: string, requestedBy: string): Promise<void>;
}

/** Minimal Redis surface (ioredis satisfies it structurally). */
export interface VerificationRedis {
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  get(key: string): Promise<string | null>;
}
