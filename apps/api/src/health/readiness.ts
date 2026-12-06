// LLD-R0-API-054 readiness (R0 LLD §7.1: "Liveness / readiness (DB, Redis, KMS reachability)",
// 200/503). Each dependency is checked through its own port and reported by name, so adding Redis
// and KMS later is one more `ReadinessCheck`, not a change here. S00-C10 registers the DB check only;
// Redis and KMS register when their adapters land (no stub reports "up" for an absent dependency).
//
// The report names dependencies and their state only. Failure details go to the (masked) log, never
// to the response.
import type { Logger } from '@ems/observability';

export interface ReadinessCheck {
  readonly name: string;
  /** Resolves when the dependency is reachable; rejects otherwise. Should honour `signal`. */
  check(signal: AbortSignal): Promise<void>;
}

export type DependencyState = 'up' | 'down';

export interface ReadinessReport {
  readonly status: 'ready' | 'not_ready';
  readonly checks: Readonly<Record<string, DependencyState>>;
}

export class ReadinessTimeoutError extends Error {
  override readonly name = 'ReadinessTimeoutError';
}

async function runCheck(check: ReadinessCheck, timeoutMs: number): Promise<void> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ReadinessTimeoutError(`${check.name} did not answer within ${timeoutMs} ms`));
    }, timeoutMs);
  });
  try {
    // The race bounds the probe even if a check ignores its signal.
    await Promise.race([check.check(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export class ReadinessService {
  constructor(
    private readonly checks: readonly ReadinessCheck[],
    private readonly timeoutMs: number,
    private readonly logger: Logger,
  ) {
    if (checks.length === 0) throw new Error('ReadinessService needs at least one check');
    const names = new Set(checks.map((c) => c.name));
    if (names.size !== checks.length) throw new Error('Readiness check names must be unique');
  }

  async evaluate(): Promise<ReadinessReport> {
    const results = await Promise.all(
      this.checks.map(async (check): Promise<[string, DependencyState]> => {
        try {
          await runCheck(check, this.timeoutMs);
          return [check.name, 'up'];
        } catch (err) {
          this.logger.warn(
            { dependency: check.name, err, code: 'EMS_READINESS_DEPENDENCY_DOWN' },
            'readiness check failed',
          );
          return [check.name, 'down'];
        }
      }),
    );
    const checks = Object.fromEntries(results);
    const ready = results.every(([, state]) => state === 'up');
    return { status: ready ? 'ready' : 'not_ready', checks };
  }
}
