// AuthorizationGuard (R0 LLD §3 request path, §5.4.3, §13): runs after JWT verification, TenantContext
// and TenantGuard. Structurally a NestJS `CanActivate` (the `ExecutionContext` it receives provides
// `getHandler`, `getClass`, `switchToHttp`), without importing the framework.
//
// Order of checks, all fail-closed:
//   1. no verified tenant context                -> 401 AUTH_TOKEN_MISSING
//   2. handler/class without @RequirePermission  -> 403 AUTHZ_FORBIDDEN (unless @AllowWithoutPermission)
//   3. deny-by-default evaluation                -> 403 AUTHZ_FORBIDDEN
//   4. `step_up` permission without a fresh MFA  -> 401 AUTH_STEP_UP_REQUIRED (+ WWW-Authenticate)
import { ProblemError } from '@ems/kernel';

import type { AuthorizationFacade, RequestPrincipalAccessor, ResourceRef } from '../ports/index.js';
import {
  isPermissionExempt,
  requirementOf,
  type PermissionRequirement,
} from './require-permission.js';

export interface ExecutionContextLike {
  getHandler(): unknown;
  getClass(): unknown;
  switchToHttp(): {
    getRequest<T = unknown>(): T;
    getResponse<T = unknown>(): T;
  };
}

/** Step-up window: `auth_time` within 10 minutes and `amr` containing `mfa` (§5.4.2 [ASSUMPTION]). */
export const STEP_UP_MAX_AGE_SECONDS = 600;

export interface AuthorizationGuardOptions {
  readonly facade: AuthorizationFacade;
  readonly principal: RequestPrincipalAccessor;
  readonly now?: () => number;
  /** Denial metric hook (S08 observability: "denial metrics"). */
  readonly onDenied?: (info: { permission: string; reason: string }) => void;
}

const TENANT_WIDE: ResourceRef = { scopeAttributes: {} };

export class AuthorizationGuard {
  private readonly now: () => number;
  constructor(private readonly opts: AuthorizationGuardOptions) {
    this.now = opts.now ?? Date.now;
  }

  async canActivate(context: ExecutionContextLike): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const ctx = this.opts.principal.contextOf(req);
    if (!ctx) throw new ProblemError('AUTH_TOKEN_MISSING');

    const requirement = requirementOf(context.getHandler()) ?? requirementOf(context.getClass());
    if (!requirement) {
      if (isPermissionExempt(context.getHandler()) || isPermissionExempt(context.getClass()))
        return true;
      this.opts.onDenied?.({ permission: '(none declared)', reason: 'NO_REQUIREMENT' });
      throw new ProblemError('AUTHZ_FORBIDDEN');
    }

    const resource = await this.resolveResource(requirement, req);
    const decision =
      resource === 'ANY'
        ? await this.anyScope(ctx, requirement.permission)
        : await this.opts.facade.check(ctx, requirement.permission, resource);
    if (!decision.allowed) {
      this.opts.onDenied?.({ permission: requirement.permission, reason: decision.reason });
      throw new ProblemError('AUTHZ_FORBIDDEN');
    }
    if (decision.stepUpRequired) this.assertStepUp(req, context);
    return true;
  }

  private async resolveResource(
    requirement: PermissionRequirement,
    req: unknown,
  ): Promise<ResourceRef | 'ANY'> {
    if (requirement.resource === undefined) return TENANT_WIDE;
    if (requirement.resource === 'ANY') return 'ANY';
    return requirement.resource(req);
  }

  private async anyScope(ctx: Parameters<AuthorizationFacade['scopesFor']>[0], permission: string) {
    const scopes = await this.opts.facade.scopesFor(ctx, ctx.actor.id, permission);
    if (scopes.length === 0)
      return { allowed: false, reason: 'NO_GRANT', stepUpRequired: false } as const;
    // Step-up flag lives in the catalog; `check` against a tenant-wide resource returns it without
    // changing the outcome, so ask it for the flag only.
    const probe = await this.opts.facade.check(ctx, permission, TENANT_WIDE);
    return { allowed: true, reason: 'GRANTED', stepUpRequired: probe.stepUpRequired } as const;
  }

  private assertStepUp(req: unknown, context: ExecutionContextLike): void {
    const { authTime, amr } = this.opts.principal.authenticationOf(req);
    const nowSeconds = Math.floor(this.now() / 1000);
    const fresh =
      authTime !== undefined &&
      nowSeconds - authTime <= STEP_UP_MAX_AGE_SECONDS &&
      (amr?.includes('mfa') ?? false);
    if (fresh) return;
    const res = context.switchToHttp().getResponse<{
      header?: (name: string, value: string) => unknown;
    }>();
    res.header?.(
      'WWW-Authenticate',
      `Bearer error="insufficient_user_authentication", max_age=${String(STEP_UP_MAX_AGE_SECONDS)}`,
    );
    throw new ProblemError('AUTH_STEP_UP_REQUIRED');
  }
}
