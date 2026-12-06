// LLD-R0-TEST-057 at mechanism level (S00-C10; full pass after the S01 request context binds real
// tenants and actors): spans and logs carry `request_id`, `tenant_id`, `actor_id` from one request
// context, and `http_server_duration_seconds` admits only {route, method, status} labels.
import { context, trace } from '@opentelemetry/api';
import { MetricReader, type ResourceMetrics } from '@opentelemetry/sdk-metrics';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  HTTP_SERVER_DURATION,
  HttpServerTelemetry,
  bindIdentity,
  createLogger,
  newRequestContext,
  runOutsideRequestContext,
  runWithRequestContext,
  startTelemetry,
  type Telemetry,
} from '../src/index.js';
import { PII_SAMPLES } from './pii-corpus.js';

class CollectingReader extends MetricReader {
  protected async onShutdown(): Promise<void> {}
  protected async onForceFlush(): Promise<void> {}
}

const spans = new InMemorySpanExporter();
const reader = new CollectingReader();
let telemetry: Telemetry;

beforeAll(() => {
  telemetry = startTelemetry({
    serviceName: 'test',
    env: 'test',
    spanExporter: spans,
    metricReader: reader,
  });
});
afterAll(async () => {
  await telemetry.shutdown();
});

function durationPoints(rm: ResourceMetrics): { attributes: Record<string, unknown> }[] {
  return rm.scopeMetrics
    .flatMap((scope) => scope.metrics)
    .filter((metric) => metric.descriptor.name === HTTP_SERVER_DURATION)
    .flatMap((metric) => metric.dataPoints as { attributes: Record<string, unknown> }[]);
}

describe('LLD-R0-TEST-057 (mechanism level)', () => {
  it('puts request_id, tenant_id and actor_id on the span and on every log line of the request', () => {
    const lines: string[] = [];
    const logger = createLogger({
      service: 'test',
      env: 'test',
      destination: { write: (line: string) => void lines.push(line) },
    });
    const http = new HttpServerTelemetry('test');
    const rc = newRequestContext();

    runWithRequestContext(rc, () => {
      const obs = http.begin({ method: 'get', headers: {}, scheme: 'http', requestContext: rc });
      context.with(obs.context, () => {
        logger.info('before identity');
        bindIdentity({
          tenant_id: '0190f3c2-7d1e-7a00-8000-000000000001',
          actor_id: '0190f3c2-7d1e-7a00-8000-000000000002',
        });
        logger.info('after identity');
        http.end(obs, { route: '/v1/things/:id', statusCode: 200 });
      });
    });

    const [span] = spans.getFinishedSpans();
    expect(span?.attributes).toMatchObject({
      request_id: rc.request_id,
      tenant_id: '0190f3c2-7d1e-7a00-8000-000000000001',
      actor_id: '0190f3c2-7d1e-7a00-8000-000000000002',
      'http.route': '/v1/things/:id',
      'http.request.method': 'GET',
    });
    const [before, after] = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    for (const record of [before, after]) {
      expect(record).toMatchObject({
        request_id: rc.request_id,
        trace_id: span?.spanContext().traceId,
        span_id: span?.spanContext().spanId,
      });
    }
    expect(before).not.toHaveProperty('tenant_id');
    expect(after).toMatchObject({
      tenant_id: '0190f3c2-7d1e-7a00-8000-000000000001',
      actor_id: '0190f3c2-7d1e-7a00-8000-000000000002',
    });
  });

  it('continues the caller trace from a W3C traceparent header', () => {
    spans.reset();
    const http = new HttpServerTelemetry('test');
    const rc = newRequestContext();
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const obs = http.begin({
      method: 'GET',
      headers: { traceparent: `00-${traceId}-00f067aa0ba902b7-01` },
      scheme: 'http',
      requestContext: rc,
    });
    http.end(obs, { route: '/readyz', statusCode: 200 });
    const [span] = spans.getFinishedSpans();
    expect(span?.spanContext().traceId).toBe(traceId);
    expect(span?.parentSpanContext?.spanId).toBe('00f067aa0ba902b7');
  });

  it('refuses identifiers that are not opaque ids, and binding outside a request', () => {
    expect(() => bindIdentity({ tenant_id: 'x' })).toThrow(/outside a request context/);
    runWithRequestContext(newRequestContext(), () => {
      expect(() => bindIdentity({ actor_id: PII_SAMPLES.email })).toThrow(/opaque id/);
    });
  });

  it('keeps only {route, method, status} on http_server_duration_seconds', async () => {
    const http = new HttpServerTelemetry('test');
    const obs = http.begin({
      method: 'POST',
      headers: {},
      scheme: 'https',
      requestContext: newRequestContext(),
    });
    http.end(obs, { statusCode: 404 });

    // A direct recording with extra labels is cut down to the allowlist by the SDK view.
    const { metrics } = await import('@opentelemetry/api');
    metrics
      .getMeter('ems.test.http')
      .createHistogram(HTTP_SERVER_DURATION)
      .record(0.01, { route: '/x', method: 'GET', status: '200', email: PII_SAMPLES.email });

    const { resourceMetrics, errors } = await reader.collect();
    expect(errors).toEqual([]);
    const points = durationPoints(resourceMetrics);
    expect(points.length).toBeGreaterThan(0);
    for (const point of points) {
      expect(Object.keys(point.attributes).sort()).toEqual(['method', 'route', 'status']);
    }
    expect(points.map((p) => p.attributes['route'])).toContain('unmatched');
    expect(JSON.stringify(points)).not.toContain(PII_SAMPLES.email);
  });

  it('detaches callbacks from the request and span they were created in', () => {
    const lines: string[] = [];
    const logger = createLogger({
      service: 'test',
      env: 'test',
      destination: { write: (line: string) => void lines.push(line) },
    });
    const http = new HttpServerTelemetry('test');
    const rc = newRequestContext();
    runWithRequestContext(rc, () => {
      const obs = http.begin({ method: 'GET', headers: {}, scheme: 'http', requestContext: rc });
      context.with(obs.context, () => {
        runOutsideRequestContext(() => logger.warn('pool event'));
      });
      http.end(obs, { route: '/x', statusCode: 200 });
    });
    const record = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(record).not.toHaveProperty('request_id');
    expect(record).not.toHaveProperty('trace_id');
  });

  it('records no trace id on log lines outside a span', () => {
    const lines: string[] = [];
    const logger = createLogger({
      service: 'test',
      env: 'test',
      destination: { write: (line: string) => void lines.push(line) },
    });
    expect(trace.getActiveSpan()).toBeUndefined();
    logger.info('idle');
    expect(JSON.parse(lines[0] ?? '{}')).not.toHaveProperty('trace_id');
  });
});
