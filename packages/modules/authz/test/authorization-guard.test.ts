// AuthorizationGuard (R0 LLD §3, §5.4.3, §13): fail-closed ordering and step-up (auth_time <= 10 min + amr mfa).
import { ProblemError, type TenantContext } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import {
  AllowWithoutPermission,
  AuthorizationGuard,
  RequirePermission,
  STEP_UP_MAX_AGE_SECONDS,
  isPermissionExempt,
  requirementOf,
  type AuthorizationFacade,
  type Decision,
  type ExecutionContextLike,
  type RequestPrincipalAccessor,
  type ResourceRef,
  type Scope,
} from '../public/index.js';
import { ctxOf } from './support/fakes.js';

interface Req {
  ctx?: TenantContext;
  authTime?: number;
  amr?: string[];
  params?: { id: string };
}

const NOW_S = 1_800_000_000;
const principal: RequestPrincipalAccessor<Req> = {
  contextOf: (r) => r.ctx,
  authenticationOf: (r) => ({
    ...(r.authTime !== undefined ? { authTime: r.authTime } : {}),
    ...(r.amr ? { amr: r.amr } : {}),
  }),
};

class StubFacade implements AuthorizationFacade {
  checks: Array<{ permission: string; resource: ResourceRef }> = [];
  scopes: Scope[] = [];
  decision: Decision = { allowed: true, reason: 'GRANTED', stepUpRequired: false };
  throwOnCheck: Error | undefined;
  check(_c: TenantContext, permission: string, resource: ResourceRef): Promise<Decision> {
    this.checks.push({ permission, resource });
    if (this.throwOnCheck) return Promise.reject(this.throwOnCheck);
    return Promise.resolve(this.decision);
  }
  scopesFor(): Promise<Scope[]> {
    return Promise.resolve(this.scopes);
  }
  hasSystemRole(): Promise<boolean> {
    return Promise.resolve(false);
  }
}

function setup(over: { now?: number } = {}) {
  const facade = new StubFacade();
  const denied: Array<{ permission: string; reason: string }> = [];
  const guard = new AuthorizationGuard({
    facade,
    principal: principal as RequestPrincipalAccessor,
    now: () => (over.now ?? NOW_S) * 1000,
    onDenied: (i) => denied.push(i),
  });
  return { facade, guard, denied };
}

const headers: Array<[string, string]> = [];
function exec(handler: unknown, req: Req, cls: unknown = class {}): ExecutionContextLike {
  return {
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({
      getRequest: <T>() => req as T,
      getResponse: <T>() => ({ header: (n: string, v: string) => headers.push([n, v]) }) as T,
    }),
  };
}
function decorated(
  permission: string,
  resource?: Parameters<typeof RequirePermission>[1],
): () => void {
  const handler = function handler() {};
  RequirePermission(permission, resource)({}, 'h', { value: handler });
  return handler;
}
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'NO_THROW';
  } catch (e) {
    return e instanceof ProblemError ? e.code : `OTHER:${String(e)}`;
  }
};

describe('metadata helpers', () => {
  it('stores requirement on the handler and class, and exemption separately', () => {
    const h = decorated('a.b.c');
    expect(requirementOf(h)?.permission).toBe('a.b.c');
    expect(isPermissionExempt(h)).toBe(false);
    class C {}
    RequirePermission('x.y.z')(C);
    AllowWithoutPermission()(C);
    expect(requirementOf(C)?.permission).toBe('x.y.z');
    expect(isPermissionExempt(C)).toBe(true);
    expect(requirementOf(undefined)).toBeUndefined();
    expect(requirementOf('str')).toBeUndefined();
    expect(isPermissionExempt(null)).toBe(false);
  });
});

describe('AuthorizationGuard fail-closed', () => {
  it('no verified tenant context -> AUTH_TOKEN_MISSING, before any authorization call', async () => {
    const { guard, facade } = setup();
    expect(await code(guard.canActivate(exec(decorated('a.b.c'), {})))).toBe('AUTH_TOKEN_MISSING');
    expect(facade.checks).toHaveLength(0);
  });

  it('missing context wins over @AllowWithoutPermission (exempt routes still need authentication)', async () => {
    const { guard } = setup();
    const h = function h() {};
    AllowWithoutPermission()({}, 'h', { value: h });
    expect(await code(guard.canActivate(exec(h, {})))).toBe('AUTH_TOKEN_MISSING');
  });

  it('route with neither @RequirePermission nor @AllowWithoutPermission -> AUTHZ_FORBIDDEN (deny by default)', async () => {
    const { guard, facade, denied } = setup();
    expect(await code(guard.canActivate(exec(function h() {}, { ctx: ctxOf() })))).toBe(
      'AUTHZ_FORBIDDEN',
    );
    expect(facade.checks).toHaveLength(0);
    expect(denied).toEqual([{ permission: '(none declared)', reason: 'NO_REQUIREMENT' }]);
  });

  it('@AllowWithoutPermission on handler or class allows an authenticated request', async () => {
    const { guard, facade } = setup();
    const h = function h() {};
    AllowWithoutPermission()({}, 'h', { value: h });
    expect(await guard.canActivate(exec(h, { ctx: ctxOf() }))).toBe(true);
    class C {}
    AllowWithoutPermission()(C);
    expect(await guard.canActivate(exec(function x() {}, { ctx: ctxOf() }, C))).toBe(true);
    expect(facade.checks).toHaveLength(0);
  });

  it('class-level @RequirePermission applies when the handler has none; handler wins when both exist', async () => {
    const { guard, facade } = setup();
    class C {}
    RequirePermission('class.level.perm')(C);
    await guard.canActivate(exec(function h() {}, { ctx: ctxOf() }, C));
    expect(facade.checks.at(-1)?.permission).toBe('class.level.perm');
    await guard.canActivate(exec(decorated('handler.level.perm'), { ctx: ctxOf() }, C));
    expect(facade.checks.at(-1)?.permission).toBe('handler.level.perm');
  });

  it.each(['NO_GRANT', 'OUT_OF_SCOPE', 'UNKNOWN_PERMISSION'] as const)(
    'denied decision %s -> AUTHZ_FORBIDDEN and the denial metric hook fires',
    async (reason) => {
      const { guard, facade, denied } = setup();
      facade.decision = { allowed: false, reason, stepUpRequired: false };
      expect(await code(guard.canActivate(exec(decorated('a.b.c'), { ctx: ctxOf() })))).toBe(
        'AUTHZ_FORBIDDEN',
      );
      expect(denied).toEqual([{ permission: 'a.b.c', reason }]);
    },
  );

  it('facade failure propagates (never answers allow)', async () => {
    const { guard, facade } = setup();
    facade.throwOnCheck = new Error('db down');
    await expect(guard.canActivate(exec(decorated('a.b.c'), { ctx: ctxOf() }))).rejects.toThrow(
      'db down',
    );
  });

  it('no resource resolver -> checked tenant-wide (empty scope attributes)', async () => {
    const { guard, facade } = setup();
    await guard.canActivate(exec(decorated('a.b.c'), { ctx: ctxOf() }));
    expect(facade.checks[0]?.resource).toEqual({ scopeAttributes: {} });
  });

  it('resource resolver (sync or async) receives the request and its resource is checked', async () => {
    const { guard, facade } = setup();
    const h = decorated('a.b.c', {
      resource: async (r: unknown) => ({
        scopeAttributes: { locationId: (r as Req).params?.id ?? '' },
      }),
    });
    await guard.canActivate(exec(h, { ctx: ctxOf(), params: { id: 'loc-1' } }));
    expect(facade.checks[0]?.resource).toEqual({ scopeAttributes: { locationId: 'loc-1' } });
  });

  it("resource 'ANY': denied without any scope; allowed with a scope, never evaluating a concrete resource", async () => {
    const { guard, facade, denied } = setup();
    const h = decorated('a.b.c', { resource: 'ANY' });
    expect(await code(guard.canActivate(exec(h, { ctx: ctxOf() })))).toBe('AUTHZ_FORBIDDEN');
    expect(denied[0]).toEqual({ permission: 'a.b.c', reason: 'NO_GRANT' });
    facade.scopes = [{ type: 'ORG_UNIT', id: 'o1' }];
    facade.decision = { allowed: false, reason: 'OUT_OF_SCOPE', stepUpRequired: false };
    expect(await guard.canActivate(exec(h, { ctx: ctxOf() }))).toBe(true);
  });

  it("resource 'ANY' still enforces step-up taken from the catalog flag", async () => {
    const { guard, facade } = setup();
    const h = decorated('a.b.c', { resource: 'ANY' });
    facade.scopes = [{ type: 'TENANT' }];
    facade.decision = { allowed: false, reason: 'OUT_OF_SCOPE', stepUpRequired: true };
    expect(await code(guard.canActivate(exec(h, { ctx: ctxOf(), authTime: NOW_S })))).toBe(
      'AUTH_STEP_UP_REQUIRED',
    );
  });
});

describe('AuthorizationGuard step-up (auth_time <= 10 min and amr contains mfa)', () => {
  const stepUpFacade = (f: StubFacade) => {
    f.decision = { allowed: true, reason: 'GRANTED', stepUpRequired: true };
  };
  const run = (req: Req) => {
    const s = setup();
    stepUpFacade(s.facade);
    return { ...s, result: code(s.guard.canActivate(exec(decorated('authz.role.write'), req))) };
  };

  it('window constant is 600 seconds', () => {
    expect(STEP_UP_MAX_AGE_SECONDS).toBe(600);
  });
  it('fresh MFA (authTime now, amr mfa) passes', async () => {
    expect(await run({ ctx: ctxOf(), authTime: NOW_S, amr: ['pwd', 'mfa'] }).result).toBe(
      'NO_THROW',
    );
  });
  it('exactly 600 s old passes (inclusive boundary)', async () => {
    expect(await run({ ctx: ctxOf(), authTime: NOW_S - 600, amr: ['mfa'] }).result).toBe(
      'NO_THROW',
    );
  });
  it('601 s old -> AUTH_STEP_UP_REQUIRED', async () => {
    expect(await run({ ctx: ctxOf(), authTime: NOW_S - 601, amr: ['mfa'] }).result).toBe(
      'AUTH_STEP_UP_REQUIRED',
    );
  });
  it('fresh but amr lacks mfa -> AUTH_STEP_UP_REQUIRED', async () => {
    expect(await run({ ctx: ctxOf(), authTime: NOW_S, amr: ['pwd'] }).result).toBe(
      'AUTH_STEP_UP_REQUIRED',
    );
  });
  it('amr absent -> AUTH_STEP_UP_REQUIRED', async () => {
    expect(await run({ ctx: ctxOf(), authTime: NOW_S }).result).toBe('AUTH_STEP_UP_REQUIRED');
  });
  it('auth_time absent -> AUTH_STEP_UP_REQUIRED', async () => {
    expect(await run({ ctx: ctxOf(), amr: ['mfa'] }).result).toBe('AUTH_STEP_UP_REQUIRED');
  });
  it('auth_time 0 (epoch) is stale, not treated as missing-or-fresh', async () => {
    expect(await run({ ctx: ctxOf(), authTime: 0, amr: ['mfa'] }).result).toBe(
      'AUTH_STEP_UP_REQUIRED',
    );
  });
  it('sets WWW-Authenticate insufficient_user_authentication with max_age on the response', async () => {
    headers.length = 0;
    await run({ ctx: ctxOf() }).result;
    expect(headers).toContainEqual([
      'WWW-Authenticate',
      'Bearer error="insufficient_user_authentication", max_age=600',
    ]);
  });
  it('authorization is evaluated before step-up: a denied user gets 403, not a step-up challenge', async () => {
    const s = setup();
    s.facade.decision = { allowed: false, reason: 'NO_GRANT', stepUpRequired: true };
    expect(await code(s.guard.canActivate(exec(decorated('a.b.c'), { ctx: ctxOf() })))).toBe(
      'AUTHZ_FORBIDDEN',
    );
  });
  it('step-up is not demanded when the permission does not require it', async () => {
    const s = setup();
    expect(await s.guard.canActivate(exec(decorated('a.b.c'), { ctx: ctxOf() }))).toBe(true);
  });
});
