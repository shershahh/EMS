// API-066 GET /api/v1/platform/kms/telemetry (`?month=YYYY-MM`, default current UTC month) -> KmsTelemetryDto.
// Auth as the other platform routes: platform JWT (realm "platform", MFA) + an ACTIVE operator row.
// [DERIVED] The LLD row's role column says only "operator": every operator role may read (as API-063 reads).
import { Controller, Get, Headers, Inject, Query } from '@nestjs/common';

import type { KmsTelemetryDto } from '@ems/crypto';
import { bearerToken, type PlatformOperator, type PlatformRole } from '@ems/identity';
import { ProblemError } from '@ems/kernel';

export const KMS_TELEMETRY_DEPS = Symbol('KMS_TELEMETRY_DEPS');

export interface KmsTelemetryDeps {
  readonly verifier: { verifyPlatform(token: string): Promise<{ sub: string }> };
  readonly directory: { bySubject(subject: string): Promise<PlatformOperator | null> };
  /** `KmsTelemetryQuery` from `@ems/crypto`. */
  readonly telemetry: { get(month?: string): Promise<KmsTelemetryDto | null> };
}

const OPERATOR_ROLES: readonly PlatformRole[] = [
  'SUPER_ADMIN',
  'PLATFORM_SRE',
  'PLATFORM_READONLY',
];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

@Controller('api/v1/platform/kms')
export class KmsTelemetryController {
  constructor(@Inject(KMS_TELEMETRY_DEPS) private readonly d: KmsTelemetryDeps) {}

  @Get('telemetry')
  async telemetry(
    @Headers() h: Record<string, unknown>,
    @Query() q: Record<string, string | undefined>,
  ): Promise<KmsTelemetryDto> {
    const claims = await this.d.verifier.verifyPlatform(bearerToken(h['authorization']));
    const op = await this.d.directory.bySubject(claims.sub);
    if (!op) throw new ProblemError('AUTH_TOKEN_INVALID');
    if (!op.roles.some((r) => OPERATOR_ROLES.includes(r)))
      throw new ProblemError('AUTHZ_FORBIDDEN');

    const month = q['month'];
    if (month !== undefined && !MONTH.test(month))
      throw new ProblemError('VALIDATION_FAILED', {
        errors: [{ path: 'month', code: 'invalid_string', message: 'month must be YYYY-MM' }],
      });
    const dto = await this.d.telemetry.get(month);
    if (!dto) throw new ProblemError('NOT_FOUND_RESOURCE');
    return dto;
  }
}
