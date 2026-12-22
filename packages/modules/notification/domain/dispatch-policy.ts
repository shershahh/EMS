// Dispatch policy (R0 LLD §11.2, §9.2 retry policy, §5.4.11 capability). Pure: no I/O.

/** [BP] §1.2 / LLD §9.2: max 8 attempts, then FAILED (+ DLQ alert for systemic errors). */
export const MAX_ATTEMPTS = 8;
const BASE_MS = 5_000;

/**
 * `delay = 5000 * 2^(n-1) * (0.8 + 0.4*rand)` (LLD §9.2 "Retry policy"), `n` = the attempt that just failed.
 * A provider `Retry-After` longer than the computed delay wins (LLD §11.2 provider 429).
 */
export function backoffMs(
  failedAttempt: number,
  random: () => number = Math.random,
  retryAfterSeconds?: number,
): number {
  const n = Math.max(1, Math.floor(failedAttempt));
  const computed = BASE_MS * 2 ** (n - 1) * (0.8 + 0.4 * random());
  return Math.max(computed, (retryAfterSeconds ?? 0) * 1_000);
}

/** Default token bucket: 600/min EMAIL [ASSUMPTION, LLD §11.2]; the LLD names no value for the other channels. */
export const DEFAULT_RATE_PER_MINUTE: Readonly<Record<string, number>> = {
  EMAIL: 600,
  PUSH_WEB: 600,
};

/** Retention of delivery rows and encrypted variables: 90 d [ASSUMPTION, LLD §10 data table, JOB-014]. */
export const DEFAULT_RETENTION_DAYS = 90;

export type NotifyDecision = { allow: true } | { allow: false; reason: 'CAPABILITY' };

/**
 * `OUTBOUND_NOTIFY_NONCRITICAL` applied at dispatch (LLD §5.4.11): ALLOW → send; DENY → none (SECURITY_LOCK);
 * BILLING_SECURITY_ONLY (RESTRICTED) → BILLING and SECURITY templates only; OFFBOARDING_ONLY → OFFBOARDING
 * only. Critical notifications bypass the mode. Any other / missing mode fails closed.
 */
export function notifyDecision(
  mode: string | null,
  category: string,
  critical: boolean,
): NotifyDecision {
  if (critical) return { allow: true };
  switch (mode) {
    case 'ALLOW':
      return { allow: true };
    case 'BILLING_SECURITY_ONLY':
      return category === 'BILLING' || category === 'SECURITY'
        ? { allow: true }
        : { allow: false, reason: 'CAPABILITY' };
    case 'OFFBOARDING_ONLY':
      return category === 'OFFBOARDING' ? { allow: true } : { allow: false, reason: 'CAPABILITY' };
    default:
      return { allow: false, reason: 'CAPABILITY' };
  }
}
