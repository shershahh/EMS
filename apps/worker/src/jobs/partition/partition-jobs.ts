// JOB-022 `db.partition.check` (R0 LLD §9.2: platform, scheduler daily, worker with `platform_ro` catalog
// read, read-only). §6.4 / line 2067: partitions are CREATED by the `partition-maintenance` CI pipeline as
// `migrator`; this job only ALERTS when fewer than 3 future partitions exist or `audit_events_default` has
// rows. Naming/bounds follow migration 0005: `app.audit_events_yYYYYmMM`, UTC month bounds, current month + 12.
import type pg from 'pg';

export const PARTITION_CHECK_JOB = 'db.partition.check';
export const PARTITION_CHECK_EVERY_MS = 86_400_000;
/** Line 2067: alert below this many future (after the current month) partitions. */
export const MIN_FUTURE_PARTITIONS = 3;
/** §6.4 "12 months ahead": the window migration 0005 creates is the current month plus the next 12. */
export const PARTITIONS_AHEAD = 12;

export type PartitionAlertCode = 'FUTURE_PARTITIONS_LOW' | 'DEFAULT_PARTITION_NOT_EMPTY';

export interface PartitionCheckResult {
  readonly month: string;
  /** `YYYY-MM` of every monthly partition found, sorted. */
  readonly partitions: readonly string[];
  /** Months strictly after the current UTC month that have a partition. */
  readonly futureCount: number;
  /** Months in [current, current+12] without a partition (for the maintenance pipeline). */
  readonly missing: readonly string[];
  /** Partitions whose name month disagrees with their bound (or whose bound could not be read). */
  readonly boundMismatches: readonly string[];
  /** Approximate live rows of `app.audit_events_default` (pg_stat catalog; platform_ro has no table grant). */
  readonly defaultRows: number;
  readonly alerts: readonly PartitionAlertCode[];
}

export const partitionName = (month: string): string =>
  `audit_events_y${month.slice(0, 4)}m${month.slice(5, 7)}`;

const NAME_RE = /^audit_events_y(\d{4})m(0[1-9]|1[0-2])$/;

function addMonths(month: string, n: number): string {
  const idx = Number(month.slice(0, 4)) * 12 + (Number(month.slice(5, 7)) - 1) + n;
  const y = Math.floor(idx / 12);
  return `${String(y).padStart(4, '0')}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

/** Month (`YYYY-MM`, UTC) of a bound literal like `2026-12-01 00:00:00+00`, or null if it is not a UTC month start. */
function boundMonth(literal: string): string | null {
  const t = Date.parse(literal.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'));
  if (Number.isNaN(t)) return null;
  const d = new Date(t);
  const isStart =
    d.getUTCDate() === 1 &&
    d.getUTCHours() === 0 &&
    d.getUTCMinutes() === 0 &&
    d.getUTCSeconds() === 0;
  return isStart ? d.toISOString().slice(0, 7) : null;
}

const PARTITIONS_SQL = `
  SELECT c.relname AS name, pg_get_expr(c.relpartbound, c.oid) AS bound
    FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    JOIN pg_class p ON p.oid = i.inhparent
    JOIN pg_namespace n ON n.oid = p.relnamespace
   WHERE n.nspname = 'app' AND p.relname = 'audit_events'`;
const DEFAULT_ROWS_SQL = `
  SELECT COALESCE(n_live_tup, 0)::bigint AS rows
    FROM pg_stat_all_tables
   WHERE schemaname = 'app' AND relname = 'audit_events_default'`;

export interface PartitionCheckDeps {
  /** Pool connected as `platform_ro` (catalog reads only). */
  readonly pool: Pick<pg.Pool, 'query'>;
  readonly onAlert: (code: PartitionAlertCode, result: PartitionCheckResult) => void;
  readonly now?: () => Date;
}

export async function partitionCheckTick(d: PartitionCheckDeps): Promise<PartitionCheckResult> {
  const month = (d.now ?? (() => new Date()))().toISOString().slice(0, 7);
  const parts = await d.pool.query<{ name: string; bound: string }>(PARTITIONS_SQL);
  const found = new Set<string>();
  const mismatches: string[] = [];
  for (const r of parts.rows) {
    const m = NAME_RE.exec(r.name);
    if (!m) continue; // `audit_events_default` and anything else
    const ym = `${m[1]!}-${m[2]!}`;
    found.add(ym);
    const from = /FROM \('([^']+)'\)/.exec(r.bound);
    const to = /TO \('([^']+)'\)/.exec(r.bound);
    if (!from || !to || boundMonth(from[1]!) !== ym || boundMonth(to[1]!) !== addMonths(ym, 1))
      mismatches.push(r.name);
  }
  const def = await d.pool.query<{ rows: string }>(DEFAULT_ROWS_SQL);
  const defaultRows = Number(def.rows[0]?.rows ?? 0);

  const missing: string[] = [];
  for (let i = 0; i <= PARTITIONS_AHEAD; i += 1) {
    const m = addMonths(month, i);
    if (!found.has(m)) missing.push(m);
  }
  const partitions = [...found].sort();
  const futureCount = partitions.filter((m) => m > month).length;
  const alerts: PartitionAlertCode[] = [];
  if (futureCount < MIN_FUTURE_PARTITIONS) alerts.push('FUTURE_PARTITIONS_LOW');
  if (defaultRows > 0) alerts.push('DEFAULT_PARTITION_NOT_EMPTY');
  const result: PartitionCheckResult = {
    month,
    partitions,
    futureCount,
    missing,
    boundMismatches: mismatches,
    defaultRows,
    alerts,
  };
  for (const a of alerts) d.onAlert(a, result);
  return result;
}
