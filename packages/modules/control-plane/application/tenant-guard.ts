// TenantGuard (R0 LLD §5.4.7, [BP] §2.2–§2.3): status + capability check for one tenant request.
// It runs after JWT verification and TenantContextResolver (§3 request path); the tenant id comes
// only from the verified TenantContext, never from client input (§5.4.1 invariant).
//
// Not here (owned elsewhere): the HTTP binding (`ROUTE_CAPABILITY` metadata on controllers) arrives
// with the first tenant route and TenantContextResolver (S07); `SystemRoleCheck` is bound by authz
// (S08); adapter-handled modes are acted on by their adapters.
import { ProblemError, type TenantContext } from '@ems/kernel';

import {
  decide,
  type Access,
  type AdapterHandledMode,
  type Capability,
  type CapabilityMatrix,
  type CapabilityMode,
  type TenantStatus,
} from '../domain/capability-policy.js';
import type { SystemRoleCheck, TenantStatusSource } from '../ports/index.js';
import type { StatusOrigin, TenantStatusResolver } from './tenant-status-resolver.js';

export interface TenantGuardRequest {
  readonly capability: Capability;
  readonly access: Access;
}

/** Returned when the request may continue. `adapterMode` is set when the mode is the adapter's to apply. */
export interface TenantGuardPass {
  readonly status: TenantStatus;
  readonly statusVersion: bigint;
  readonly capability: Capability;
  readonly mode: CapabilityMode;
  readonly adapterMode?: AdapterHandledMode;
  readonly origin: StatusOrigin;
}

export interface TenantGuardOptions {
  readonly resolver: TenantStatusResolver;
  readonly source: TenantStatusSource;
  readonly roles: SystemRoleCheck;
}

export class TenantGuard {
  private readonly resolver: TenantStatusResolver;
  private readonly source: TenantStatusSource;
  private readonly roles: SystemRoleCheck;
  private matrix: CapabilityMatrix | undefined;
  private matrixLoad: Promise<CapabilityMatrix> | undefined;

  constructor(opts: TenantGuardOptions) {
    this.resolver = opts.resolver;
    this.source = opts.source;
    this.roles = opts.roles;
  }

  /** Throws a ProblemError (403 / 423 / 503) or returns the pass details. */
  async check(ctx: TenantContext, req: TenantGuardRequest): Promise<TenantGuardPass> {
    const { snapshot, origin } = await this.resolver.resolve(ctx.tenantId, req.access);
    if (snapshot === null)
      // [DERIVED, CONF-IMPL-R0-06] a tenant id with no control.tenants row has no status to allow
      // anything: fail closed like an unlisted state (CONF-R0-17).
      throw new ProblemError('TENANT_CAPABILITY_DENIED', {
        params: { status: 'UNKNOWN' },
        detail: 'This action is unavailable for this account',
      });

    const matrix = await this.capabilityMatrix();
    const mode = matrix.mode(snapshot.status, req.capability);
    const decision = decide(snapshot.status, mode);
    const pass = (m: CapabilityMode, adapterMode?: AdapterHandledMode): TenantGuardPass => ({
      status: snapshot.status,
      statusVersion: snapshot.statusVersion,
      capability: req.capability,
      mode: m,
      origin,
      ...(adapterMode ? { adapterMode } : {}),
    });

    switch (decision.kind) {
      case 'allow':
        return pass('ALLOW');
      case 'adapter':
        return pass(decision.mode, decision.mode);
      case 'admins-only':
        if (await this.roles.hasSystemRole(ctx, 'TENANT_ADMIN')) return pass('ADMINS_ONLY');
        throw denied('TENANT_CAPABILITY_DENIED', snapshot.status);
      case 'deny':
        throw denied(decision.code, snapshot.status);
    }
  }

  /** The matrix is seed data (changed only by migration), so it is loaded once per process. */
  private async capabilityMatrix(): Promise<CapabilityMatrix> {
    if (this.matrix) return this.matrix;
    this.matrixLoad ??= this.source.loadCapabilityMatrix().then(
      (m) => (this.matrix = m),
      (err: unknown) => {
        this.matrixLoad = undefined;
        // Without the matrix no capability can be decided: fail closed for reads and writes.
        throw new ProblemError('TENANT_STATUS_UNAVAILABLE', {
          detail: 'Account status temporarily unavailable',
          cause: err,
        });
      },
    );
    return this.matrixLoad;
  }
}

function denied(code: 'TENANT_CAPABILITY_DENIED' | 'TENANT_LOCKED', status: TenantStatus) {
  return code === 'TENANT_LOCKED'
    ? new ProblemError('TENANT_LOCKED', { detail: 'Account is locked' })
    : new ProblemError('TENANT_CAPABILITY_DENIED', { params: { status } });
}
