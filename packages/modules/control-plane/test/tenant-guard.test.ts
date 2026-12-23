// Unit: TenantGuard decisions over the full R0 LLD §6.5 matrix with fake ports (R0 LLD §5.4.7).
import { tenantContext, uuidv7, type TenantContext } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import { TenantGuard } from '../application/tenant-guard.js';
import { TenantStatusResolver } from '../application/tenant-status-resolver.js';
import {
  CAPABILITIES,
  TENANT_STATUSES,
  capabilityMatrix,
  type TenantStatus,
} from '../domain/capability-policy.js';
import type { SystemRoleCheck, TenantStatusSource } from '../ports/index.js';
import { LLD_ROWS, lldMode } from './lld-matrix.js';

const ctx = (tenantId: string): TenantContext =>
  tenantContext({
    tenantId,
    actor: { type: 'USER', id: 'u1' },
    source: 'JWT',
    correlationId: uuidv7(),
    requestId: uuidv7(),
  });

function guardFor(
  status: TenantStatus | null,
  opts: { admin?: boolean; matrixDown?: boolean } = {},
) {
  const roleCalls: string[] = [];
  const source: TenantStatusSource = {
    get: () => Promise.resolve(status === null ? null : { status, statusVersion: 7n }),
    loadCapabilityMatrix: () =>
      opts.matrixDown
        ? Promise.reject(new Error('db down'))
        : Promise.resolve(capabilityMatrix(1, LLD_ROWS)),
  };
  const roles: SystemRoleCheck = {
    hasSystemRole: (c, role) => {
      roleCalls.push(`${c.tenantId}:${role}`);
      return Promise.resolve(opts.admin ?? false);
    },
  };
  const resolver = new TenantStatusResolver({
    cache: { get: () => Promise.resolve(null) },
    source,
  });
  return { guard: new TenantGuard({ resolver, source, roles }), roleCalls };
}

describe('TenantGuard over every (state × capability) of R0 LLD §6.5', () => {
  for (const status of TENANT_STATUSES)
    for (const capability of CAPABILITIES) {
      const mode = lldMode(status, capability);
      it(`${status} × ${capability} → ${mode ?? 'no row (deny)'}`, async () => {
        const t = uuidv7();
        const nonAdmin = guardFor(status, { admin: false });
        const admin = guardFor(status, { admin: true });
        const run = (g: TenantGuard) => g.check(ctx(t), { capability, access: 'write' });
        if (mode === undefined || mode === 'DENY') {
          const expected =
            status === 'SECURITY_LOCK'
              ? { code: 'TENANT_LOCKED', status: 423 }
              : { code: 'TENANT_CAPABILITY_DENIED', status: 403 };
          await expect(run(nonAdmin.guard)).rejects.toMatchObject(expected);
          await expect(run(admin.guard)).rejects.toMatchObject(expected);
        } else if (mode === 'ALLOW') {
          await expect(run(nonAdmin.guard)).resolves.toMatchObject({ mode: 'ALLOW', status });
          expect(nonAdmin.roleCalls).toEqual([]);
        } else if (mode === 'ADMINS_ONLY') {
          await expect(run(nonAdmin.guard)).rejects.toMatchObject({
            code: 'TENANT_CAPABILITY_DENIED',
            status: 403,
          });
          await expect(run(admin.guard)).resolves.toMatchObject({ mode: 'ADMINS_ONLY' });
          expect(admin.roleCalls).toEqual([`${t}:TENANT_ADMIN`]);
        } else {
          await expect(run(nonAdmin.guard)).resolves.toMatchObject({ mode, adapterMode: mode });
        }
      });
    }
});

describe('TenantGuard fail-closed paths', () => {
  it('PROVISIONED, ARCHIVED and PURGED deny every capability, admin or not', async () => {
    for (const status of ['PROVISIONED', 'ARCHIVED', 'PURGED'] as const)
      for (const capability of CAPABILITIES)
        await expect(
          guardFor(status, { admin: true }).guard.check(ctx(uuidv7()), {
            capability,
            access: 'read',
          }),
        ).rejects.toMatchObject({ code: 'TENANT_CAPABILITY_DENIED', status: 403 });
  });

  it('a tenant id with no control.tenants row is denied (CONF-IMPL-R0-06)', async () => {
    await expect(
      guardFor(null, { admin: true }).guard.check(ctx(uuidv7()), {
        capability: 'SIGN_IN_READ',
        access: 'read',
      }),
    ).rejects.toMatchObject({ code: 'TENANT_CAPABILITY_DENIED', status: 403 });
  });

  it('matrix unavailable: 503 TENANT_STATUS_UNAVAILABLE for reads and writes, retried next call', async () => {
    const { guard } = guardFor('ACTIVE', { matrixDown: true });
    for (const access of ['read', 'write'] as const)
      await expect(
        guard.check(ctx(uuidv7()), { capability: 'SIGN_IN_READ', access }),
      ).rejects.toMatchObject({ code: 'TENANT_STATUS_UNAVAILABLE', status: 503 });
  });

  it('the denial title names the status, the lock does not leak detail', async () => {
    const err = await guardFor('RESTRICTED')
      .guard.check(ctx(uuidv7()), { capability: 'WRITE', access: 'write' })
      .catch((e: unknown) => e);
    expect(err).toMatchObject({
      title: 'This action is unavailable while the account is RESTRICTED',
    });
    const lock = await guardFor('SECURITY_LOCK')
      .guard.check(ctx(uuidv7()), { capability: 'WRITE', access: 'write' })
      .catch((e: unknown) => e);
    expect(lock).toMatchObject({ code: 'TENANT_LOCKED', title: 'Account is locked' });
  });
});
