// Composition of the api HTTP application (NestJS on Fastify, R0 LLD §4.3). Used by main.ts and by
// the integration tests, so tests exercise the same wiring that ships.
import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';

import type { HttpServerTelemetry, Logger } from '@ems/observability';

import { AppModule } from './app.module.js';
import { ReadinessService, type ReadinessCheck } from './health/readiness.js';
import { installObservabilityHooks } from './http/observability-hooks.js';
import { ProblemExceptionFilter } from './http/problem-filter.js';
import { NestLoggerAdapter } from './nest-logger.js';

export interface AppDependencies {
  readonly logger: Logger;
  readonly http: HttpServerTelemetry;
  readonly readinessChecks: readonly ReadinessCheck[];
  readonly readinessTimeoutMs: number;
}

export async function createApp(deps: AppDependencies): Promise<NestFastifyApplication> {
  // Fastify's own logger stays off (so it writes no request logs either): every log line goes
  // through the EMS masking logger.
  const adapter = new FastifyAdapter({ logger: false });
  const readiness = new ReadinessService(
    deps.readinessChecks,
    deps.readinessTimeoutMs,
    deps.logger,
  );
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.forRoot({ readiness }),
    adapter,
    { logger: new NestLoggerAdapter(deps.logger), abortOnError: false },
  );
  installObservabilityHooks(app.getHttpAdapter().getInstance(), deps);
  // R0 LLD §7.4: every error response is an RFC 9457 problem from the frozen catalog.
  app.useGlobalFilters(new ProblemExceptionFilter(deps.logger));
  await app.init();
  return app;
}
