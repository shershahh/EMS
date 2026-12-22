// API-055 POST /api/v1/webhooks/{provider} (R0 provider `idp`): signature over the RAW body, so the app must be
// created with `rawBody: true` (NestFactory option) — a missing raw body is refused, never re-serialised.
// 200 `{}` is canned for every request that passed signature verification (no state leaks to the sender).
import { Controller, Headers, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import { ProblemError } from '@ems/kernel';

import { IDENTITY_DEPS } from './auth.controller.js';
import type { IdentityApiDeps } from './identity-deps.js';

@Controller('api/v1/webhooks')
export class WebhookController {
  constructor(@Inject(IDENTITY_DEPS) private readonly d: IdentityApiDeps) {}

  @Post(':provider')
  @HttpCode(200)
  async receive(
    @Param('provider') provider: string,
    @Headers() h: Record<string, string | undefined>,
    @Req() req: FastifyRequest & { rawBody?: Buffer | string },
  ): Promise<Record<string, never>> {
    const raw = req.rawBody;
    if (raw === undefined)
      throw new ProblemError('SYSTEM_INTERNAL', { cause: new Error('rawBody is not enabled') });
    await this.d.webhooks.receive(
      { provider, rawBody: Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8'), headers: h },
      this.d.newCorrelationId(),
    );
    return {};
  }
}
