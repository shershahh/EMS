// Composition of the api HTTP application (NestJS on Fastify, R0 LLD §4.3). Used by main.ts and by
// the integration tests, so tests exercise the same wiring that ships.
import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';

import type { HttpServerTelemetry, Logger } from '@ems/observability';

import { AppModule } from './app.module.js';
import { ReadinessService, type ReadinessCheck } from './health/readiness.js';
import { installRateLimit } from './http/rate-limit/rate-limit-hook.js';
import { installObservabilityHooks } from './http/observability-hooks.js';
import { ProblemExceptionFilter } from './http/problem-filter.js';
import { registerScimContentType } from './identity/index.js';
import type { PlatformDeps } from './platform/platform-deps.js';
import type { TenantApiDeps } from './platform/tenant-compose.js';
import { classifyTenantRequest, installTenantAuth } from './platform/tenant-pipeline.js';
import { registerStorageContentParser } from './storage/index.js';
import { NestLoggerAdapter } from './nest-logger.js';

export interface AppDependencies {
  readonly logger: Logger;
  readonly http: HttpServerTelemetry;
  readonly readinessChecks: readonly ReadinessCheck[];
  readonly readinessTimeoutMs: number;
  /** Platform-operator API (API-056..060, 069); omitted until the identity/control wiring exists. */
  readonly platform?: PlatformDeps;
  /** Tenant-facing API + request pipeline (JWT -> tenant guard -> rate limit -> authz -> entitlement -> idempotency). */
  readonly tenant?: TenantApiDeps;
}

export async function createApp(deps: AppDependencies): Promise<NestFastifyApplication> {
  // Fastify's own logger stays off (so it writes no request logs either): every log line goes
  // through the EMS masking logger.
  const adapter = new FastifyAdapter({ logger: false });
  if (deps.tenant) {
    // Content-type parsers must exist before the routes are registered by `init()`.
    const fastify = adapter.getInstance();
    registerScimContentType(fastify);
    registerStorageContentParser(fastify);
  }
  const readiness = new ReadinessService(
    deps.readinessChecks,
    deps.readinessTimeoutMs,
    deps.logger,
  );
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.forRoot({
      readiness,
      ...(deps.platform ? { platform: deps.platform } : {}),
      ...(deps.tenant ? { tenant: deps.tenant } : {}),
    }),
    adapter,
    {
      logger: new NestLoggerAdapter(deps.logger),
      abortOnError: false,
      // API-055 verifies the webhook signature over the raw body.
      rawBody: true,
    },
  );
  const fastify = app.getHttpAdapter().getInstance();
  installObservabilityHooks(fastify, deps);
  if (deps.tenant) {
    // Order matters: the auth hook sets the principal the rate limiter classifies on.
    installTenantAuth(fastify, { ...deps.tenant.auth, logger: deps.logger });
    installRateLimit(fastify, {
      store: deps.tenant.rateLimitStore,
      classify: classifyTenantRequest,
      onStoreError: (e) => deps.logger.warn({ err: String(e) }, 'rate limit store unavailable'),
    });
  }
  // R0 LLD §7.4: every error response is an RFC 9457 problem from the frozen catalog.
  app.useGlobalFilters(new ProblemExceptionFilter(deps.logger));
  await app.init();
  return app;
}
