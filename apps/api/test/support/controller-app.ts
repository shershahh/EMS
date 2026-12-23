// Minimal Nest-on-Fastify app for controller unit tests (no Docker, no DB): one controller, its dependency
// providers, and the real ProblemExceptionFilter so error responses are the production RFC 9457 envelope.
import 'reflect-metadata';

import { Module, type Provider, type Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';

import type { Logger } from '@ems/observability';

import { ProblemExceptionFilter } from '../../src/http/problem-filter.js';

const silentLogger = {
  error: () => undefined,
  warn: () => undefined,
  info: () => undefined,
  debug: () => undefined,
} as unknown as Logger;

// No decorator syntax here: tsconfig.json (which sets experimentalDecorators) only covers `src`.
class TestModule {}
Module({})(TestModule);

export async function buildControllerApp(
  controllers: Type<unknown>[],
  providers: Provider[],
): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    { module: TestModule, controllers, providers },
    new FastifyAdapter({ logger: false }),
    { logger: false, abortOnError: false },
  );
  app.useGlobalFilters(new ProblemExceptionFilter(silentLogger));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
