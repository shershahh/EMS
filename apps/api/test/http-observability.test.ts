// LLD-R0-API-054 contract (200/503, per-dependency report, no error details) and LLD-R0-TEST-057 at
// mechanism level through the real api wiring (NestJS + Fastify + observability hooks). The DB is
// replaced by fake readiness ports here; readyz-postgres.int.test.ts covers the real database.
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createHarness, durationPoints, fakeCheck } from './support/harness.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMAIL = 'ravi.kumar@example.co.in';

const harness = createHarness();
let upApp: NestFastifyApplication;

beforeAll(async () => {
  upApp = await harness.build([fakeCheck('db', 'up')]);
});
afterAll(async () => {
  await upApp.close();
  await harness.telemetry.shutdown();
});
beforeEach(() => {
  harness.spans.reset();
  harness.lines.length = 0;
});

describe('LLD-R0-API-054', () => {
  it('GET /healthz answers 200 without consulting dependencies', async () => {
    const downApp = await harness.build([fakeCheck('db', 'down')]);
    try {
      const res = await downApp.inject({ method: 'GET', url: '/healthz' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'ok' });
      expect(res.headers['cache-control']).toBe('no-store');
    } finally {
      await downApp.close();
    }
  });

  it('GET /readyz answers 200 and reports each dependency when all are up', async () => {
    const res = await upApp.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ready', checks: { db: 'up' } });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('GET /readyz answers 503 naming the failed dependency, without error details', async () => {
    const app = await harness.build([fakeCheck('db', 'up'), fakeCheck('kms', 'down')]);
    try {
      const res = await app.inject({ method: 'GET', url: '/readyz' });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({ status: 'not_ready', checks: { db: 'up', kms: 'down' } });
      expect(res.body).not.toContain('refused');
      const warn = harness.logRecords().find((r) => r['msg'] === 'readiness check failed');
      expect(warn).toMatchObject({
        level: 'warn',
        dependency: 'kms',
        code: 'EMS_READINESS_DEPENDENCY_DOWN',
        request_id: res.headers['x-request-id'],
      });
    } finally {
      await app.close();
    }
  });

  it('GET /readyz answers 503 when a dependency hangs past the timeout', async () => {
    const app = await harness.build([fakeCheck('db', 'hang')], 200);
    try {
      const started = performance.now();
      const res = await app.inject({ method: 'GET', url: '/readyz' });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({ status: 'not_ready', checks: { db: 'down' } });
      expect(performance.now() - started).toBeLessThan(2000);
    } finally {
      await app.close();
    }
  });
});

describe('LLD-R0-TEST-057 (mechanism level, api edge)', () => {
  it('ties the response, the server span and every log line of a request to one request_id', async () => {
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const res = await upApp.inject({
      method: 'GET',
      url: '/readyz',
      headers: {
        traceparent: `00-${traceId}-00f067aa0ba902b7-01`,
        'x-correlation-id': 'corr-123',
      },
    });
    const requestId = res.headers['x-request-id'];
    expect(requestId).toMatch(UUID);

    const [span] = harness.spans.getFinishedSpans();
    expect(span?.name).toBe('GET /readyz');
    expect(span?.spanContext().traceId).toBe(traceId);
    expect(span?.attributes).toMatchObject({
      request_id: requestId,
      correlation_id: 'corr-123',
      'http.route': '/readyz',
      'http.request.method': 'GET',
      'http.response.status_code': 200,
    });

    const access = harness.logRecords().find((r) => r['msg'] === 'request completed');
    expect(access).toMatchObject({
      service: 'api',
      request_id: requestId,
      correlation_id: 'corr-123',
      trace_id: traceId,
      span_id: span?.spanContext().spanId,
      http: { method: 'GET', route: '/readyz', status: 200 },
    });
  });

  it('records no raw path, query or PII for unmatched routes, and refuses unsafe correlation ids', async () => {
    const res = await upApp.inject({
      method: 'GET',
      url: `/people/${EMAIL}?phone=9876543210`,
      headers: { 'x-correlation-id': `<script>${EMAIL}</script>` },
    });
    expect(res.statusCode).toBe(404);

    const [span] = harness.spans.getFinishedSpans();
    expect(span?.attributes['http.route']).toBe('unmatched');
    expect(span?.attributes['correlation_id']).toBe(res.headers['x-request-id']);

    const { resourceMetrics } = await harness.reader.collect();
    const telemetryText = JSON.stringify({
      spans: harness.spans
        .getFinishedSpans()
        .map((s) => ({ name: s.name, attributes: s.attributes })),
      metrics: durationPoints(resourceMetrics),
      logs: harness.lines,
    });
    expect(telemetryText).not.toContain(EMAIL);
    expect(telemetryText).not.toContain('9876543210');
  });

  it('labels http_server_duration_seconds with {route, method, status} only', async () => {
    await upApp.inject({ method: 'GET', url: '/healthz' });
    const { resourceMetrics } = await harness.reader.collect();
    const points = durationPoints(resourceMetrics);
    expect(points.length).toBeGreaterThan(0);
    for (const point of points) {
      expect(Object.keys(point.attributes).sort()).toEqual(['method', 'route', 'status']);
    }
    expect(points.map((p) => p.attributes['route'])).toContain('/healthz');
  });
});
