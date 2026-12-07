// Rate-limit tiers — Blueprint v5.1 §11.2 p45 "Initial Values, Tuned by Load Tests" (REQ-R0-028),
// verbatim. Tier = `tenants.plan_tier` (FREE | STANDARD | ENTERPRISE, R0 LLD §6.2 DB control table).
// "Enterprise per tenant: 12,000 or contractual" — the contractual override is a per-tenant input
// (`tenantLimitOverride`), not a value invented here.

export type PlanTier = 'FREE' | 'STANDARD' | 'ENTERPRISE';

/** Request-rate scopes (requests per minute, sliding window). */
export type RateScope = 'user' | 'tenant' | 'auth_ip' | 'webhook_tenant' | 'bot_user';

export const RATE_WINDOW_MS = 60_000;

export const RATE_LIMITS: Readonly<Record<RateScope, Readonly<Record<PlanTier, number>>>> = {
  user: { FREE: 60, STANDARD: 120, ENTERPRISE: 300 },
  tenant: { FREE: 600, STANDARD: 2_400, ENTERPRISE: 12_000 },
  auth_ip: { FREE: 10, STANDARD: 10, ENTERPRISE: 10 },
  webhook_tenant: { FREE: 300, STANDARD: 1_000, ENTERPRISE: 3_000 },
  bot_user: { FREE: 20, STANDARD: 30, ENTERPRISE: 60 },
};

/** Bulk and export endpoints: concurrent requests per tenant. */
export const BULK_CONCURRENCY: Readonly<Record<PlanTier, number>> = {
  FREE: 1,
  STANDARD: 2,
  ENTERPRISE: 5,
};

/**
 * Endpoint class, chosen per route by the caller's classifier.
 *   api      — authenticated tenant API: per-user and per-tenant limits
 *   auth     — auth endpoints: per-IP limit; FAILS CLOSED when redis-cache is unavailable [BP §11.2]
 *   webhook  — inbound provider webhooks: per-tenant webhook limit
 *   bot      — bot commands: per-user bot limit
 *   bulk     — bulk/export: per-user + per-tenant limits plus the per-tenant concurrency cap
 */
export type EndpointClass = 'api' | 'auth' | 'webhook' | 'bot' | 'bulk';

export interface RateLimitTarget {
  readonly endpoint: EndpointClass;
  readonly tier: PlanTier;
  readonly tenantId?: string;
  readonly userId?: string;
  readonly ip?: string;
  /** Contractual per-tenant limit (Enterprise "or contractual"); replaces the tier's tenant limit. */
  readonly tenantLimitOverride?: number;
}

export interface WindowCheck {
  readonly scope: RateScope;
  readonly id: string;
  readonly limit: number;
}

/** The sliding-window checks a request must pass, in order. Missing identifiers skip that scope. */
export function windowChecks(t: RateLimitTarget): WindowCheck[] {
  const checks: WindowCheck[] = [];
  const add = (scope: RateScope, id: string | undefined, limit = RATE_LIMITS[scope][t.tier]) => {
    if (id !== undefined && id !== '') checks.push({ scope, id, limit });
  };
  switch (t.endpoint) {
    case 'auth':
      add('auth_ip', t.ip);
      break;
    case 'webhook':
      add('webhook_tenant', t.tenantId);
      break;
    case 'bot':
      add('bot_user', t.userId);
      break;
    case 'api':
    case 'bulk':
      add('user', t.userId);
      add('tenant', t.tenantId, t.tenantLimitOverride ?? RATE_LIMITS.tenant[t.tier]);
      break;
  }
  return checks;
}

/**
 * Degrade rule when redis-cache is unavailable [BP §11.2, R0 LLD §14.3]: reads open, auth closed.
 * [DERIVED, CONF-IMPL-R0-02] Non-auth writes also open: §14.3 names only auth endpoints as failing
 * closed and states "caches bypass to DB"; failing writes closed would make the whole API read-only
 * on a cache outage. Owner may reverse this here, in one place.
 */
export function failsClosedWhenUnavailable(endpoint: EndpointClass): boolean {
  return endpoint === 'auth';
}
