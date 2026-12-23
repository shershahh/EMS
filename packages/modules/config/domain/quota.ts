// Quota arithmetic and alert thresholds (R0 LLD §5.4.8: alerts at 80 % and hard stop at 100 %,
// `ref.quotas.alert_pcts`, `app.quota_usage.last_alert_pct`). Pure.

/** `ref.quotas.alert_pcts` column default. */
export const DEFAULT_ALERT_PCTS: readonly number[] = [80, 100];

/** floor(used * 100 / limit) as an integer; a zero limit with any usage is treated as 100 %. */
export function usagePct(used: bigint, limit: bigint): number {
  if (limit <= 0n) return used > 0n ? 100 : 0;
  return Number((used * 100n) / limit);
}

/**
 * Thresholds newly crossed by moving to `pct`: every configured threshold t with
 * `lastAlertPct < t <= pct`, ascending. Each threshold is alerted once until usage falls below it.
 */
export function crossedThresholds(
  alertPcts: readonly number[],
  lastAlertPct: number,
  pct: number,
): number[] {
  return [...alertPcts].filter((t) => t > lastAlertPct && t <= pct).sort((a, b) => a - b);
}

/** After a release, the alert watermark drops to the highest threshold still reached (re-arms alerts). */
export function rearmedWatermark(alertPcts: readonly number[], pct: number): number {
  return Math.max(0, ...alertPcts.filter((t) => t <= pct));
}
