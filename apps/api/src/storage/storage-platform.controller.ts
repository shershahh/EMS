// Platform storage API: API-064 GET /platform/storage-providers, API-065 POST /platform/storage-providers/{id}/probe.
// Auth = platform JWT + ACTIVE operator row, as `PlatformController` (CONF-IMPL-R0-17).
import { Controller, Get, Headers, HttpCode, Inject, Param, Post } from '@nestjs/common';

import { ProblemError } from '@ems/kernel';
import { bearerToken, type PlatformOperator, type PlatformRole } from '@ems/identity';

import type { StoragePlatformDeps } from './storage-deps.js';
import { STORAGE_PLATFORM_DEPS } from './storage-token.js';

const IK = /^[A-Za-z0-9._~:-]{8,128}$/;

@Controller('api/v1/platform/storage-providers')
export class StoragePlatformController {
  constructor(@Inject(STORAGE_PLATFORM_DEPS) private readonly d: StoragePlatformDeps) {}

  private async operator(
    h: Record<string, unknown>,
    allowed: readonly PlatformRole[],
  ): Promise<PlatformOperator> {
    const claims = await this.d.verifier.verifyPlatform(bearerToken(h['authorization']));
    const op = await this.d.directory.bySubject(claims.sub);
    if (!op) throw new ProblemError('AUTH_TOKEN_INVALID');
    if (!op.roles.some((r) => allowed.includes(r))) throw new ProblemError('AUTHZ_FORBIDDEN');
    return op;
  }

  @Get()
  async list(@Headers() h: Record<string, unknown>) {
    await this.operator(h, ['SUPER_ADMIN', 'PLATFORM_SRE', 'PLATFORM_READONLY']);
    return this.d.providers.list();
  }

  @Post(':id/probe')
  @HttpCode(202)
  async probe(@Headers() h: Record<string, unknown>, @Param('id') id: string) {
    await this.operator(h, ['SUPER_ADMIN', 'PLATFORM_SRE']);
    const key = h['idempotency-key'];
    if (typeof key !== 'string' || !IK.test(key))
      throw new ProblemError('VALIDATION_FAILED', {
        detail: 'Idempotency-Key header (8-128 chars) is required',
      });
    const r = await this.d.providers.probe(id);
    if (!r) throw new ProblemError('NOT_FOUND_RESOURCE');
    return r;
  }
}
