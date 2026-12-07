// Guards the Blueprint v5.1 §11.2 p45 tier table (REQ-R0-028) against silent edits, and the scope
// selection per endpoint class. Values change only through the Blueprint ("tuned by load tests").
import { describe, expect, it } from 'vitest';

import {
  BULK_CONCURRENCY,
  RATE_LIMITS,
  failsClosedWhenUnavailable,
  windowChecks,
} from '../src/http/rate-limit/policy.js';

describe('rate-limit policy [BP §11.2]', () => {
  it('matches the Blueprint tier table verbatim', () => {
    expect(RATE_LIMITS).toEqual({
      user: { FREE: 60, STANDARD: 120, ENTERPRISE: 300 },
      tenant: { FREE: 600, STANDARD: 2_400, ENTERPRISE: 12_000 },
      auth_ip: { FREE: 10, STANDARD: 10, ENTERPRISE: 10 },
      webhook_tenant: { FREE: 300, STANDARD: 1_000, ENTERPRISE: 3_000 },
      bot_user: { FREE: 20, STANDARD: 30, ENTERPRISE: 60 },
    });
    expect(BULK_CONCURRENCY).toEqual({ FREE: 1, STANDARD: 2, ENTERPRISE: 5 });
  });

  it('selects scopes per endpoint class and skips missing identifiers', () => {
    const base = { tier: 'STANDARD', tenantId: 't', userId: 'u', ip: '1.2.3.4' } as const;
    expect(windowChecks({ ...base, endpoint: 'api' })).toEqual([
      { scope: 'user', id: 'u', limit: 120 },
      { scope: 'tenant', id: 't', limit: 2_400 },
    ]);
    expect(windowChecks({ ...base, endpoint: 'auth' })).toEqual([
      { scope: 'auth_ip', id: '1.2.3.4', limit: 10 },
    ]);
    expect(windowChecks({ ...base, endpoint: 'webhook' })).toEqual([
      { scope: 'webhook_tenant', id: 't', limit: 1_000 },
    ]);
    expect(windowChecks({ ...base, endpoint: 'bot' })).toEqual([
      { scope: 'bot_user', id: 'u', limit: 30 },
    ]);
    expect(windowChecks({ endpoint: 'api', tier: 'FREE', tenantId: 't' })).toEqual([
      { scope: 'tenant', id: 't', limit: 600 },
    ]);
  });

  it('applies a contractual tenant limit when given (Enterprise "or contractual")', () => {
    expect(
      windowChecks({
        endpoint: 'api',
        tier: 'ENTERPRISE',
        tenantId: 't',
        tenantLimitOverride: 50_000,
      }),
    ).toEqual([{ scope: 'tenant', id: 't', limit: 50_000 }]);
  });

  it('fails closed only for auth endpoints when redis-cache is unavailable', () => {
    expect(failsClosedWhenUnavailable('auth')).toBe(true);
    for (const e of ['api', 'webhook', 'bot', 'bulk'] as const)
      expect(failsClosedWhenUnavailable(e)).toBe(false);
  });
});
