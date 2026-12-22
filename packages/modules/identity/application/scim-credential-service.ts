// API-012: issue / revoke SCIM bearer tokens. The secret is opaque, 256 bits of CSPRNG output, shown once; only
// SHA-256(secret) is stored (control.credential_mappings, LLD-R0-DB-009 / ADR-005). `identity.scim.manage` with
// step-up is the caller's AuthorizationGuard. The feature flag `identity.enterprise_sso` must be on.
import { createHash, randomBytes } from 'node:crypto';

import { ProblemError, uuidv7, type TenantContext } from '@ems/kernel';

import { validationFailed } from '../domain/user-account.js';
import type { ScimCredentialRecord } from '../ports/index.js';
import { nowOf, type IdentityDeps } from './deps.js';
import { SCIM_FLAG } from './scim-service.js';
import type { RequestMeta } from './user-admin-service.js';

const ONE_YEAR_MS = 366 * 24 * 3600 * 1000;

export interface IssuedScimToken {
  readonly id: string;
  readonly prefix: string;
  /** Shown exactly once. */
  readonly secret: string;
}

export class ScimCredentialService {
  constructor(
    private readonly d: IdentityDeps,
    private readonly features: { isEnabled(tenantId: string, flag: string): Promise<boolean> },
  ) {}

  async issue(
    ctx: TenantContext,
    input: { name: unknown; expiresAt?: unknown },
    meta: RequestMeta,
  ): Promise<IssuedScimToken> {
    if (!(await this.features.isEnabled(ctx.tenantId, SCIM_FLAG)))
      throw new ProblemError('AUTHZ_FORBIDDEN', {
        detail: 'SCIM provisioning is not enabled for this tenant.',
      });
    const { name } = input;
    if (typeof name !== 'string' || name.trim() === '' || name.length > 100)
      throw validationFailed('name', 'invalid', 'name must be 1..100 characters');
    const now = nowOf(this.d);
    let expiresAt: Date | null = null;
    if (input.expiresAt !== undefined && input.expiresAt !== null) {
      expiresAt =
        typeof input.expiresAt === 'string' ? new Date(input.expiresAt) : new Date(Number.NaN);
      if (Number.isNaN(expiresAt.getTime()) || expiresAt <= now)
        throw validationFailed('expiresAt', 'invalid', 'expiresAt must be a future ISO date-time');
      if (expiresAt.getTime() - now.getTime() > ONE_YEAR_MS)
        throw validationFailed('expiresAt', 'too_far', 'expiresAt must be at most one year ahead');
    }
    // `ems_` + 4 random chars form the 8-char display prefix; the remaining 256-bit tail stays unpredictable.
    const secret = `ems_${randomBytes(33).toString('base64url')}`;
    const id = uuidv7();
    const prefix = secret.slice(0, 8);
    await this.d.credentials.create({
      id,
      tenantId: ctx.tenantId,
      secretSha256: createHash('sha256').update(secret, 'utf8').digest(),
      prefix,
      name: name.trim(),
      expiresAt,
      createdBy: ctx.actor.id,
    });
    try {
      await this.d.tenantTx(ctx, (tx) =>
        this.d.audit.record(tx, ctx, {
          action: 'identity.scim_token.issue',
          resourceType: 'scim_credential',
          resourceId: id,
          sourceChannel: meta.sourceChannel,
        }),
      );
    } catch (e) {
      await this.d.credentials.revoke(ctx.tenantId, id, now); // never leave an unaudited credential active
      throw e;
    }
    return { id, prefix, secret };
  }

  async revoke(ctx: TenantContext, id: string, meta: RequestMeta): Promise<void> {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new ProblemError('NOT_FOUND_RESOURCE');
    const rec = await this.d.credentials.revoke(ctx.tenantId, id, nowOf(this.d));
    if (!rec) throw new ProblemError('NOT_FOUND_RESOURCE');
    await this.d.tenantTx(ctx, (tx) =>
      this.d.audit.record(tx, ctx, {
        action: 'identity.scim_token.revoke',
        resourceType: 'scim_credential',
        resourceId: id,
        reason: 'revoked by tenant administrator',
        sourceChannel: meta.sourceChannel,
      }),
    );
  }

  list(ctx: TenantContext): Promise<readonly ScimCredentialRecord[]> {
    return this.d.credentials.list(ctx.tenantId);
  }
}
