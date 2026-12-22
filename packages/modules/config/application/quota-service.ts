// QuotaService (R0 LLD §5.4.8, §18 facade list `QuotaService.consume(tx, quotaCode, delta)`,
// TEST-039): instant quota counters in `app.quota_usage`, limits from redis-control
// `quota:{tid}:{code}` (D-02: no per-plan seeds; a missing limit denies).
//
// TenantTx forbids external I/O, so the limit cannot be read inside `consume`. The caller resolves it
// first with `limitOf` (redis-control, rebuilt from `control.tenant_quotas` through platform_ro on a
// miss) and passes it in: CONF-IMPL candidate, see the S06 report.
//
// Concurrency: one atomic `UPDATE ... WHERE used + delta <= limit` per consumption. Concurrent
// consumers serialise on the row lock and the predicate is re-evaluated against the committed value
// (READ COMMITTED), so usage can never exceed the limit. Alert watermark `last_alert_pct` is updated in
// the same statement transaction; EVT-004 rows go to the outbox in the same TenantTx, once per threshold.
import { ProblemError, type TenantContext } from '@ems/kernel';

import { formatDecimal4, isDecimal4, parseDecimal4 } from '../domain/decimal.js';
import {
  DEFAULT_ALERT_PCTS,
  crossedThresholds,
  rearmedWatermark,
  usagePct,
} from '../domain/quota.js';
import type {
  ConfigEventOutbox,
  ConfigTenantTx,
  ConfigTx,
  QuotaLimitCache,
  QuotaLimitSource,
} from '../ports/index.js';

const EVT_QUOTA = 'config.quota.threshold_reached';

export interface QuotaStatus {
  readonly code: string;
  /** `null` = no limit set (everything is denied). */
  readonly limit: string | null;
  readonly used: string;
  readonly pct: number;
}

export interface QuotaFacade {
  /** Limit as a decimal string; `null` = none set (deny). Call outside any TenantTx. */
  limitOf(tenantId: string, quotaCode: string): Promise<string | null>;
  /** Increments usage inside the caller's TenantTx; throws QUOTA_EXCEEDED (403) past the limit. */
  consume(
    tx: ConfigTx,
    ctx: TenantContext,
    quotaCode: string,
    delta: string,
    limit: string | null,
  ): Promise<QuotaStatus>;
  /**
   * Decrements usage (floor 0) inside the caller's TenantTx and re-arms the alert watermark (pass the
   * limit from `limitOf` for an exact re-arm).
   */
  release(
    tx: ConfigTx,
    ctx: TenantContext,
    quotaCode: string,
    delta: string,
    limit?: string | null,
  ): Promise<QuotaStatus>;
  /** Advisory check outside a transaction: QUOTA_EXCEEDED if `delta` would pass the limit. */
  check(ctx: TenantContext, quotaCode: string, delta: string): Promise<QuotaStatus>;
  /** API-029 `quotas[]` (all `ref.quotas` codes). */
  listUsage(ctx: TenantContext): Promise<readonly QuotaStatus[]>;
}

export interface QuotaServiceDeps {
  readonly tenantTx: ConfigTenantTx;
  readonly limits: QuotaLimitCache;
  readonly source: QuotaLimitSource;
  readonly outbox: ConfigEventOutbox;
}

interface UsageRow {
  used: string;
  last_alert_pct: number;
}

function parseDelta(delta: string): bigint {
  if (!isDecimal4(delta) || delta.startsWith('-'))
    throw new ProblemError('VALIDATION_FAILED', {
      detail: 'delta must be a decimal string >= 0 (numeric(20,4))',
    });
  return parseDecimal4(delta);
}

export class QuotaService implements QuotaFacade {
  constructor(private readonly deps: QuotaServiceDeps) {}

  async limitOf(tenantId: string, quotaCode: string): Promise<string | null> {
    try {
      const cached = await this.deps.limits.get(tenantId, quotaCode);
      if (cached !== null && isDecimal4(cached)) return cached;
    } catch {
      // redis-control unreachable: fall through to the database
    }
    let fromDb: string | null;
    try {
      fromDb = await this.deps.source.get(tenantId, quotaCode);
    } catch {
      return null; // Redis and DB both failed: fail closed (no limit => deny)
    }
    if (fromDb !== null) {
      try {
        await this.deps.limits.set(tenantId, quotaCode, fromDb);
      } catch {
        // best effort repair of the mirror
      }
    }
    return fromDb;
  }

  async consume(
    tx: ConfigTx,
    ctx: TenantContext,
    quotaCode: string,
    delta: string,
    limit: string | null,
  ): Promise<QuotaStatus> {
    const want = parseDelta(delta);
    const alertPcts = await this.alertPcts(tx, quotaCode);
    if (limit === null || !isDecimal4(limit)) throw this.exceeded(quotaCode);
    const limitUnits = parseDecimal4(limit);
    const tenantId = ctx.tenantId;

    await tx.$executeRaw`
      INSERT INTO app.quota_usage (tenant_id, quota_code)
      VALUES (${tenantId}::uuid, ${quotaCode}) ON CONFLICT DO NOTHING`;
    const rows = await tx.$queryRaw<UsageRow[]>`
      UPDATE app.quota_usage
         SET used = used + ${delta}::numeric, updated_at = now()
       WHERE tenant_id = ${tenantId}::uuid AND quota_code = ${quotaCode}
         AND used + ${delta}::numeric <= ${limit}::numeric
      RETURNING used::text AS used, last_alert_pct`;
    const row = rows[0];
    if (!row) throw this.exceeded(quotaCode);

    const usedUnits = parseDecimal4(row.used);
    const pct = usagePct(usedUnits, limitUnits);
    const fired = want === 0n ? [] : crossedThresholds(alertPcts, row.last_alert_pct, pct);
    if (fired.length > 0) {
      const top = fired[fired.length - 1] ?? 0;
      await tx.$executeRaw`
        UPDATE app.quota_usage SET last_alert_pct = ${top}::smallint
         WHERE tenant_id = ${tenantId}::uuid AND quota_code = ${quotaCode}`;
      for (const threshold of fired)
        await this.deps.outbox.append(
          tx,
          { tenantId, correlationId: ctx.correlationId },
          {
            aggregateType: 'quota',
            aggregateId: tenantId,
            eventType: EVT_QUOTA,
            eventVersion: 1,
            payload: {
              tenantId,
              quotaCode,
              pct: threshold,
              limit: formatDecimal4(limitUnits),
              used: formatDecimal4(usedUnits),
            },
          },
        );
    }
    return { code: quotaCode, limit: formatDecimal4(limitUnits), used: row.used, pct };
  }

  async release(
    tx: ConfigTx,
    ctx: TenantContext,
    quotaCode: string,
    delta: string,
    limit?: string | null,
  ): Promise<QuotaStatus> {
    parseDelta(delta);
    const alertPcts = await this.alertPcts(tx, quotaCode);
    const tenantId = ctx.tenantId;
    await tx.$executeRaw`
      INSERT INTO app.quota_usage (tenant_id, quota_code)
      VALUES (${tenantId}::uuid, ${quotaCode}) ON CONFLICT DO NOTHING`;
    const rows = await tx.$queryRaw<UsageRow[]>`
      UPDATE app.quota_usage
         SET used = greatest(used - ${delta}::numeric, 0), updated_at = now()
       WHERE tenant_id = ${tenantId}::uuid AND quota_code = ${quotaCode}
      RETURNING used::text AS used, last_alert_pct`;
    const row = rows[0];
    if (!row) throw new ProblemError('SYSTEM_INTERNAL');
    const usedUnits = parseDecimal4(row.used);
    // Re-arm the alert watermark (a threshold alerts again after usage fell below it). Needs the limit;
    // without one only a fully drained counter is re-armed.
    const pct =
      limit !== undefined && limit !== null && isDecimal4(limit)
        ? usagePct(usedUnits, parseDecimal4(limit))
        : usedUnits === 0n
          ? 0
          : row.last_alert_pct;
    const mark = rearmedWatermark(alertPcts, pct);
    if (mark < row.last_alert_pct)
      await tx.$executeRaw`
        UPDATE app.quota_usage SET last_alert_pct = ${mark}::smallint
         WHERE tenant_id = ${tenantId}::uuid AND quota_code = ${quotaCode}`;
    return {
      code: quotaCode,
      limit: limit === undefined || limit === null ? null : limit,
      used: row.used,
      pct,
    };
  }

  async check(ctx: TenantContext, quotaCode: string, delta: string): Promise<QuotaStatus> {
    const want = parseDelta(delta);
    const limit = await this.limitOf(ctx.tenantId, quotaCode);
    const used = await this.deps.tenantTx(
      ctx,
      async (tx) => {
        await this.alertPcts(tx, quotaCode); // validates the code
        return this.readUsed(tx, ctx.tenantId, quotaCode);
      },
      { readOnly: true },
    );
    if (limit === null) throw this.exceeded(quotaCode);
    const usedUnits = parseDecimal4(used);
    const limitUnits = parseDecimal4(limit);
    if (usedUnits + want > limitUnits) throw this.exceeded(quotaCode);
    return {
      code: quotaCode,
      limit: formatDecimal4(limitUnits),
      used,
      pct: usagePct(usedUnits, limitUnits),
    };
  }

  async listUsage(ctx: TenantContext): Promise<readonly QuotaStatus[]> {
    const usage = await this.deps.tenantTx(
      ctx,
      async (tx) => {
        const codes = await tx.$queryRaw<
          { code: string }[]
        >`SELECT code FROM ref.quotas ORDER BY code`;
        const used = await tx.$queryRaw<{ quota_code: string; used: string }[]>`
          SELECT quota_code, used::text AS used FROM app.quota_usage
           WHERE tenant_id = ${ctx.tenantId}::uuid`;
        const byCode = new Map(used.map((u) => [u.quota_code, u.used] as const));
        return codes.map((c) => ({ code: c.code, used: byCode.get(c.code) ?? '0' }));
      },
      { readOnly: true },
    );
    const out: QuotaStatus[] = [];
    for (const u of usage) {
      const limit = await this.limitOf(ctx.tenantId, u.code);
      out.push({
        code: u.code,
        limit: limit === null ? null : formatDecimal4(parseDecimal4(limit)),
        used: formatDecimal4(parseDecimal4(u.used)),
        pct: limit === null ? 0 : usagePct(parseDecimal4(u.used), parseDecimal4(limit)),
      });
    }
    return out;
  }

  // ---- internals ---------------------------------------------------------------------------------

  private exceeded(code: string): ProblemError {
    return new ProblemError('QUOTA_EXCEEDED', { params: { code } });
  }

  private async readUsed(tx: ConfigTx, tenantId: string, code: string): Promise<string> {
    const rows = await tx.$queryRaw<{ used: string }[]>`
      SELECT used::text AS used FROM app.quota_usage
       WHERE tenant_id = ${tenantId}::uuid AND quota_code = ${code}`;
    return rows[0]?.used ?? '0';
  }

  private async alertPcts(tx: ConfigTx, quotaCode: string): Promise<readonly number[]> {
    const rows = await tx.$queryRaw<{ alert_pcts: number[] }[]>`
      SELECT alert_pcts FROM ref.quotas WHERE code = ${quotaCode}`;
    const row = rows[0];
    if (!row) throw new ProblemError('VALIDATION_FAILED', { detail: 'unknown quota' });
    return row.alert_pcts.length > 0 ? row.alert_pcts : DEFAULT_ALERT_PCTS;
  }
}
