// TenantTx — R0 LLD §5.4.1 (LLD-R0-DOM-001), LLD-R0-ADR-001, LLD-R0-ADR-003 Mode A, §8.1.
//
// Shape follows the §5.4.1 listing statement for statement:
//   assertUuid(ctx.tenantId) before binding → client.$transaction(async tx => {
//     set_config('app.current_tenant', id, true); set_config('statement_timeout', '5000', true);
//     [SET TRANSACTION READ ONLY]; fn(tx) }, { timeout: 5000, maxWait: 2000, isolationLevel })
// Rules enforced here:
//   - 5 s is the hard limit with no override parameter (ERRATA-R0-01). Prisma's `timeout` alone does not
//     interrupt an in-flight statement (ADR-003 spike finding F-3), so the transaction-local
//     `statement_timeout = 5000` is what aborts at 5 s; both are kept.
//   - No external I/O inside `fn`: the open-transaction marker lives in AsyncLocalStorage and every
//     external adapter calls `assertNoOpenTenantTx` (io-guard.ts). A nested TenantTx is the same defect
//     (a second pooled connection opened while one is held) and is refused the same way [DERIVED].
//   - `tx.afterCommit(cb)` hooks run after the transaction committed, outside the guard scope.
//   - §8.1: SQLSTATE 40P01/40001 → the whole unit is retried up to 3 times with 50–200 ms jitter;
//     55P03 (lock_timeout) and the 5 s abort → 503 SYSTEM_TIMEOUT with Retry-After: 1.
//   - Mode A (ADR-003, ERRATA-R0-05): the client passed in must use @prisma/adapter-pg without
//     `statementNameGenerator`; enforced by ESLint and exercised through PgBouncer in TEST-068.
// The client is injected (structural type) so the kernel never constructs a PrismaClient; module
// infrastructure builds the client and hands it to `createTenantTx` (R0 LLD §4.4 PrismaClient rule).
import { metrics, type Attributes, type Meter } from '@opentelemetry/api';

import { ProblemError, isProblemError } from '../problem/index.js';
import { assertTenantContext, type TenantContext } from '../tenant-context/index.js';
import { isInTenantTx, runInTenantTxScope } from './io-guard.js';

/** Hard TenantTx limit in milliseconds (LLD-R0-ADR-001, ERRATA-R0-01). Not configurable. */
export const TENANT_TX_TIMEOUT_MS = 5_000;
/** Maximum wait for a pooled connection (R0 LLD §5.4.1). */
export const TENANT_TX_MAX_WAIT_MS = 2_000;
/** §8.1 deadlock / serialization retry policy. */
export const TENANT_TX_MAX_RETRIES = 3;
export const TENANT_TX_RETRY_JITTER_MS = { min: 50, max: 200 } as const;

export type IsolationLevel = 'ReadCommitted' | 'RepeatableRead' | 'Serializable';

export interface TenantTxOptions {
  readOnly?: boolean;
  replica?: boolean;
  isolation?: IsolationLevel;
}

/** The raw-SQL surface TenantTx itself needs from the Prisma transaction client. */
export interface RawTxClient {
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<number>;
  $executeRawUnsafe(query: string, ...values: unknown[]): PromiseLike<number>;
}

/** Structural view of a Prisma 7 client: only the interactive `$transaction` overload is used. */
export interface TxCapableClient<Tx extends RawTxClient> {
  $transaction<R>(
    fn: (tx: Tx) => Promise<R>,
    options?: { maxWait?: number; timeout?: number; isolationLevel?: IsolationLevel },
  ): Promise<R>;
}

export type AfterCommitHook = () => void | Promise<void>;
export type TenantTxClient<Tx> = Tx & { afterCommit(hook: AfterCommitHook): void };

export type TenantTxOutcome = 'commit' | 'rollback' | 'timeout' | 'io_guard' | 'conflict';

export interface TenantTxDeps<Tx extends RawTxClient> {
  readonly primary: TxCapableClient<Tx>;
  /** Read replica (R5 in the Blueprint). Absent ⇒ `replica: true` reads run on primary, read-only. */
  readonly replica?: TxCapableClient<Tx>;
  /** OpenTelemetry meter; defaults to the global `ems.kernel` meter (no-op until the SDK starts). */
  readonly meter?: Meter;
  /** Called for each failing after-commit hook; the committed result is still returned. */
  readonly onAfterCommitError?: (error: unknown) => void;
  /** Test seam for the retry back-off. */
  readonly sleep?: (ms: number) => Promise<void>;
}

export type TenantTx<Tx> = <T>(
  ctx: TenantContext,
  fn: (tx: TenantTxClient<Tx>) => Promise<T>,
  opts?: TenantTxOptions,
) => Promise<T>;

// Metric names follow the S00-C10 convention (`http_server_duration_seconds`). Tenant id is never a
// label (cardinality, and tenant identifiers stay out of shared telemetry).
export const TENANT_TX_DURATION = 'ems_tenant_tx_duration_seconds';
export const TENANT_TX_TOTAL = 'ems_tenant_tx_total';
export const TENANT_TX_RETRIES = 'ems_tenant_tx_retries_total';
export const TENANT_TX_AFTER_COMMIT_ERRORS = 'ems_tenant_tx_after_commit_errors_total';

const RETRY_SQLSTATES = new Set(['40P01', '40001']);
const TIMEOUT_SQLSTATES = new Set(['57014', '55P03']);
// Prisma: P2028 transaction API error (expired / could not start in maxWait), P2024 pool timeout,
// P2034 write conflict or deadlock (retry).
const TIMEOUT_PRISMA = new Set(['P2028', 'P2024']);
const RETRY_PRISMA = new Set(['P2034']);
const SQLSTATE = /^[0-9A-Z]{5}$/;

/** Best-effort SQLSTATE extraction across pg, adapter-pg and Prisma error shapes. */
export function sqlStateOf(error: unknown, depth = 0): string | undefined {
  if (typeof error !== 'object' || error === null || depth > 4) return undefined;
  const e = error as Record<string, unknown>;
  for (const key of ['code', 'originalCode', 'sqlState'] as const) {
    const v = e[key];
    if (typeof v === 'string' && SQLSTATE.test(v) && !/^P\d{4}$/.test(v)) return v;
  }
  for (const key of ['meta', 'cause', 'driverAdapterError'] as const) {
    const found = sqlStateOf(e[key], depth + 1);
    if (found) return found;
  }
  const message = typeof e.message === 'string' ? e.message : '';
  const m = /\b(57014|55P03|40P01|40001)\b/.exec(message);
  return m?.[1];
}

function prismaCodeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^P\d{4}$/.test(code) ? code : undefined;
}

type Classification = 'retry' | 'timeout' | 'other';

function classify(error: unknown): Classification {
  const prisma = prismaCodeOf(error);
  const state = sqlStateOf(error);
  if ((state && RETRY_SQLSTATES.has(state)) || (prisma && RETRY_PRISMA.has(prisma))) return 'retry';
  if ((state && TIMEOUT_SQLSTATES.has(state)) || (prisma && TIMEOUT_PRISMA.has(prisma)))
    return 'timeout';
  return 'other';
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function withAfterCommit<Tx extends object>(tx: Tx, hooks: AfterCommitHook[]): TenantTxClient<Tx> {
  const afterCommit = (hook: AfterCommitHook) => {
    if (typeof hook !== 'function') throw new TypeError('afterCommit expects a function');
    hooks.push(hook);
  };
  return new Proxy(tx, {
    get(target, prop) {
      if (prop === 'afterCommit') return afterCommit;
      const value: unknown = Reflect.get(target, prop);
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
  }) as TenantTxClient<Tx>;
}

/** Builds the TenantTx function for a pair of injected clients (primary, optional replica). */
export function createTenantTx<Tx extends RawTxClient>(deps: TenantTxDeps<Tx>): TenantTx<Tx> {
  const meter = deps.meter ?? metrics.getMeter('ems.kernel');
  const duration = meter.createHistogram(TENANT_TX_DURATION, {
    description: 'TenantTx wall time from start to commit or rollback',
    unit: 's',
  });
  const total = meter.createCounter(TENANT_TX_TOTAL, { description: 'TenantTx units by outcome' });
  const retries = meter.createCounter(TENANT_TX_RETRIES, {
    description: 'TenantTx retries after deadlock or serialization failure (40P01/40001)',
  });
  const hookErrors = meter.createCounter(TENANT_TX_AFTER_COMMIT_ERRORS, {
    description: 'after-commit hooks that threw',
  });
  const sleep = deps.sleep ?? defaultSleep;
  const onHookError =
    deps.onAfterCommitError ??
    ((e: unknown) => process.emitWarning(`TenantTx afterCommit hook failed: ${String(e)}`));

  return async function tenantTx<T>(
    ctx: TenantContext,
    fn: (tx: TenantTxClient<Tx>) => Promise<T>,
    opts: TenantTxOptions = {},
  ): Promise<T> {
    assertTenantContext(ctx); // reject before binding (§5.4.1 assertUuid)
    if (isInTenantTx())
      throw new ProblemError('SYSTEM_IO_IN_TRANSACTION', {
        detail: 'Internal guard violation',
        cause: new Error('nested TenantTx'),
      });
    const readOnly = opts.readOnly === true || opts.replica === true;
    const client = opts.replica && deps.replica ? deps.replica : deps.primary;
    const isolationLevel = opts.isolation ?? 'ReadCommitted';
    const labels: Attributes = {
      read_only: readOnly,
      replica: opts.replica === true,
      isolation: isolationLevel,
    };
    const started = performance.now();

    for (let attempt = 0; ; attempt++) {
      const hooks: AfterCommitHook[] = [];
      try {
        const out = await runInTenantTxScope(
          { tenantId: ctx.tenantId, startedAt: Date.now() },
          () =>
            client.$transaction(
              async (tx) => {
                await tx.$executeRaw`SELECT set_config('app.current_tenant', ${ctx.tenantId}, true)`;
                await tx.$executeRaw`SELECT set_config('statement_timeout', '5000', true)`;
                if (readOnly) await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY'); // constant literal
                return fn(withAfterCommit(tx, hooks));
              },
              {
                timeout: TENANT_TX_TIMEOUT_MS,
                maxWait: TENANT_TX_MAX_WAIT_MS,
                isolationLevel,
              },
            ),
        );
        record('commit');
        // Committed: hooks run here, outside the AsyncLocalStorage scope (external I/O allowed).
        for (const hook of hooks) {
          try {
            await hook();
          } catch (e) {
            hookErrors.add(1, labels);
            onHookError(e);
          }
        }
        return out;
      } catch (error) {
        if (isProblemError(error)) {
          record(error.code === 'SYSTEM_IO_IN_TRANSACTION' ? 'io_guard' : 'rollback');
          throw error;
        }
        const kind = classify(error);
        if (kind === 'retry' && attempt < TENANT_TX_MAX_RETRIES) {
          retries.add(1, labels);
          const { min, max } = TENANT_TX_RETRY_JITTER_MS;
          await sleep(min + Math.floor(Math.random() * (max - min + 1)));
          continue;
        }
        if (kind === 'timeout' || kind === 'retry') {
          record(kind === 'timeout' ? 'timeout' : 'conflict');
          throw new ProblemError('SYSTEM_TIMEOUT', { retryAfterSeconds: 1, cause: error });
        }
        record('rollback');
        throw error;
      }
    }

    function record(outcome: TenantTxOutcome): void {
      const attrs = { ...labels, outcome };
      duration.record((performance.now() - started) / 1000, attrs);
      total.add(1, attrs);
    }
  };
}
