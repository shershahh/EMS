// Test harness: the real api composition (createApp) with in-memory telemetry and a capturing log
// sink. One telemetry registration per test file (Vitest isolates files).
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { MetricReader, type ResourceMetrics } from '@opentelemetry/sdk-metrics';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace';

import {
  HTTP_SERVER_DURATION,
  HttpServerTelemetry,
  createLogger,
  startTelemetry,
  type Telemetry,
} from '@ems/observability';

import { createApp } from '../../src/app.js';
import type { ReadinessCheck } from '../../src/health/readiness.js';
import type { PlatformDeps } from '../../src/platform/platform-deps.js';
import type { TenantApiDeps } from '../../src/platform/tenant-compose.js';

export class CollectingReader extends MetricReader {
  protected async onShutdown(): Promise<void> {}
  protected async onForceFlush(): Promise<void> {}
}

export interface Harness {
  readonly spans: InMemorySpanExporter;
  readonly reader: CollectingReader;
  readonly telemetry: Telemetry;
  readonly lines: string[];
  build(
    checks: readonly ReadinessCheck[],
    timeoutMs?: number,
    platform?: PlatformDeps,
    tenant?: TenantApiDeps,
  ): Promise<NestFastifyApplication>;
  logRecords(): Record<string, unknown>[];
}

export function createHarness(): Harness {
  const spans = new InMemorySpanExporter();
  const reader = new CollectingReader();
  const telemetry = startTelemetry({
    serviceName: 'api',
    env: 'test',
    spanExporter: spans,
    metricReader: reader,
  });
  const lines: string[] = [];
  const logger = createLogger({
    service: 'api',
    env: 'test',
    level: 'trace',
    destination: { write: (line: string) => void lines.push(line) },
  });
  return {
    spans,
    reader,
    telemetry,
    lines,
    build: (checks, timeoutMs = 500, platform, tenant) =>
      createApp({
        logger,
        http: new HttpServerTelemetry('api'),
        readinessChecks: checks,
        readinessTimeoutMs: timeoutMs,
        ...(platform ? { platform } : {}),
        ...(tenant ? { tenant } : {}),
      }),
    logRecords: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

export function fakeCheck(name: string, behaviour: 'up' | 'down' | 'hang'): ReadinessCheck {
  return {
    name,
    check: (signal) => {
      if (behaviour === 'up') return Promise.resolve();
      if (behaviour === 'down') return Promise.reject(new Error(`${name} refused the connection`));
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    },
  };
}

export function durationPoints(rm: ResourceMetrics): { attributes: Record<string, unknown> }[] {
  return rm.scopeMetrics
    .flatMap((scope) => scope.metrics)
    .filter((metric) => metric.descriptor.name === HTTP_SERVER_DURATION)
    .flatMap((metric) => metric.dataPoints as { attributes: Record<string, unknown> }[]);
}
