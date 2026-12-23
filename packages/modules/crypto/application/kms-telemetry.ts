// KMS telemetry (R0 LLD REQ-R0-052, TRC-R0-038, JOB-019 `crypto.kms.telemetry`, API-066). Pure model + service:
// key count by class/env/region, key quota use, request and throttle counts, cost estimate. §5.4.9 / §3218:
// prices are CONFIGURATION, never invented; without them the cost is reported as PRICE_NOT_CONFIGURED.
// [DERIVED] The LLD names `KmsTelemetryDto` without a field list; the shape below is the minimal reading of
// the API-066 summary "Key count, quota use, throttles, cost estimate" (CONF-IMPL candidate D-23).

export type KmsCostStatus = 'ESTIMATED' | 'PRICE_NOT_CONFIGURED';

export interface KmsTelemetryDto {
  /** `YYYY-MM` (UTC). */
  readonly month: string;
  /** ISO time of the snapshot the gauges come from. */
  readonly collectedAt: string;
  readonly keys: {
    readonly total: number;
    readonly byRegion: Readonly<Record<string, number>>;
    /** Class from the alias convention `alias/ems/{env}/t/{tenant}/kek-{a|b}` and `.../platform/class-c`. */
    readonly byClass: {
      readonly A: number;
      readonly B: number;
      readonly C: number;
      readonly other: number;
    };
    readonly byEnv: Readonly<Record<string, number>>;
  };
  readonly quota: {
    /** Configured per-region customer-managed-key quota; null when not configured (no default invented). */
    readonly keyLimit: number | null;
    readonly keyUsed: number;
    /** used / limit, null when the limit is not configured. */
    readonly keyUseRatio: number | null;
  };
  readonly requests: { readonly total: number; readonly throttled: number };
  readonly cost: {
    readonly status: KmsCostStatus;
    readonly currency: string | null;
    readonly estimate: number | null;
    readonly keyMonthlyPrice: number | null;
    readonly requestPrice: number | null;
  };
}

export interface KmsPriceConfig {
  /** Price of one KMS key for a month; unset until configured at deployment. */
  readonly keyMonthlyPrice?: number;
  /** Price of one KMS API request. */
  readonly requestPrice?: number;
  readonly currency?: string;
}

/** Gauge part of a snapshot (counters live in the monthly request totals). */
export interface KmsInventorySnapshot {
  readonly collectedAt: string;
  readonly total: number;
  readonly byRegion: Record<string, number>;
  readonly byClass: { A: number; B: number; C: number; other: number };
  readonly byEnv: Record<string, number>;
}

export interface KmsInventoryReader {
  /** Lists the customer-managed keys and aliases of the configured regions. */
  inventory(): Promise<KmsInventorySnapshot>;
}

export interface KmsTelemetryStore {
  saveSnapshot(month: string, s: KmsInventorySnapshot): Promise<void>;
  loadSnapshot(month: string): Promise<KmsInventorySnapshot | null>;
  addRequests(month: string, delta: { requests: number; throttled: number }): Promise<void>;
  loadRequests(month: string): Promise<{ requests: number; throttled: number }>;
}

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function utcMonth(d: Date): string {
  return d.toISOString().slice(0, 7);
}

const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/** `key_count × kms_key_monthly_price + requests × kms_request_price` (LLD line 691); configured prices only. */
export function estimateCost(
  keyCount: number,
  requests: number,
  p: KmsPriceConfig,
): KmsTelemetryDto['cost'] {
  const k = p.keyMonthlyPrice;
  const r = p.requestPrice;
  const valid = (v: number | undefined): v is number =>
    v !== undefined && Number.isFinite(v) && v >= 0;
  if (!valid(k) || !valid(r)) {
    return {
      status: 'PRICE_NOT_CONFIGURED',
      currency: p.currency ?? null,
      estimate: null,
      keyMonthlyPrice: valid(k) ? k : null,
      requestPrice: valid(r) ? r : null,
    };
  }
  return {
    status: 'ESTIMATED',
    currency: p.currency ?? null,
    estimate: round6(keyCount * k + requests * r),
    keyMonthlyPrice: k,
    requestPrice: r,
  };
}

export function buildDto(
  month: string,
  snap: KmsInventorySnapshot,
  req: { requests: number; throttled: number },
  prices: KmsPriceConfig,
  keyLimit: number | null,
): KmsTelemetryDto {
  return {
    month,
    collectedAt: snap.collectedAt,
    keys: { total: snap.total, byRegion: snap.byRegion, byClass: snap.byClass, byEnv: snap.byEnv },
    quota: {
      keyLimit,
      keyUsed: snap.total,
      keyUseRatio: keyLimit !== null && keyLimit > 0 ? round6(snap.total / keyLimit) : null,
    },
    requests: { total: req.requests, throttled: req.throttled },
    cost: estimateCost(snap.total, req.requests, prices),
  };
}

export interface KmsTelemetryJobDeps {
  readonly inventory: KmsInventoryReader;
  readonly store: KmsTelemetryStore;
  /** Drains the process-local request tally. */
  readonly drainTally: () => { requests: number; throttled: number };
  readonly now?: () => Date;
}

/** JOB-019 body (read-only against KMS; writes only the telemetry snapshot). Idempotent per run. */
export async function collectKmsTelemetry(d: KmsTelemetryJobDeps): Promise<KmsInventorySnapshot> {
  const month = utcMonth((d.now ?? (() => new Date()))());
  const snap = await d.inventory.inventory();
  await d.store.saveSnapshot(month, snap);
  const delta = d.drainTally();
  if (delta.requests > 0 || delta.throttled > 0) await d.store.addRequests(month, delta);
  return snap;
}

/** API-066 read side. Returns null when no snapshot exists for the month. */
export class KmsTelemetryQuery {
  constructor(
    private readonly store: KmsTelemetryStore,
    private readonly prices: KmsPriceConfig,
    private readonly keyLimit: number | null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** `month` defaults to the current UTC month; throws TypeError on a malformed month. */
  async get(month?: string): Promise<KmsTelemetryDto | null> {
    const m = month ?? utcMonth(this.now());
    if (!MONTH_RE.test(m)) throw new TypeError('month must be YYYY-MM');
    const snap = await this.store.loadSnapshot(m);
    if (!snap) return null;
    return buildDto(m, snap, await this.store.loadRequests(m), this.prices, this.keyLimit);
  }
}
