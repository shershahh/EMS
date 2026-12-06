// HTTP server telemetry at the edge (R0 LLD §14.1, §4.2 request flow). Framework-agnostic: the api
// app calls `begin` in its first request hook and `end` when the response is sent.
//
// Attribute policy: only the HTTP method, the route TEMPLATE, the status code, the scheme and the
// request/correlation ids are recorded. Raw paths, query strings and headers are never recorded,
// because they can carry PII; an unmatched request is labelled `unmatched`.
import {
  SpanKind,
  SpanStatusCode,
  context,
  metrics,
  propagation,
  trace,
  type Context,
  type Histogram,
  type Span,
  type Tracer,
} from '@opentelemetry/api';
import {
  ATTR_HTTP_REQUEST_METHOD,
  ATTR_HTTP_RESPONSE_STATUS_CODE,
  ATTR_HTTP_ROUTE,
  ATTR_URL_SCHEME,
} from '@opentelemetry/semantic-conventions';

import { TELEMETRY_ATTR, type RequestContext } from './request-context.js';
import { HTTP_SERVER_DURATION } from './telemetry.js';

const KNOWN_METHODS = new Set([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
  'CONNECT',
  'TRACE',
]);
export const UNMATCHED_ROUTE = 'unmatched';

export type HeaderBag = Record<string, string | string[] | undefined>;

export interface HttpServerObservation {
  readonly span: Span;
  /** The context in which the rest of the request must run (span active). */
  readonly context: Context;
  readonly method: string;
  readonly startedAt: number;
}

function normaliseMethod(method: string): string {
  const upper = method.toUpperCase();
  return KNOWN_METHODS.has(upper) ? upper : '_OTHER';
}

const headerGetter = {
  keys: (carrier: HeaderBag) => Object.keys(carrier),
  get: (carrier: HeaderBag, key: string) => carrier[key.toLowerCase()],
};

export class HttpServerTelemetry {
  private readonly tracer: Tracer;
  private readonly duration: Histogram;

  /** Construct after `startTelemetry`: metrics have no proxy provider, so an earlier meter is a no-op. */
  constructor(serviceName: string) {
    this.tracer = trace.getTracer(`ems.${serviceName}.http`);
    this.duration = metrics
      .getMeter(`ems.${serviceName}.http`)
      .createHistogram(HTTP_SERVER_DURATION, {
        unit: 's',
        description: 'HTTP server request duration',
        advice: {
          explicitBucketBoundaries: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.3, 0.5, 1, 2.5, 5, 10],
        },
      });
  }

  begin(input: {
    method: string;
    headers: HeaderBag;
    scheme: 'http' | 'https';
    requestContext: RequestContext;
  }): HttpServerObservation {
    const method = normaliseMethod(input.method);
    // W3C traceparent from the caller, if any, becomes the parent of the server span.
    const parent = propagation.extract(context.active(), input.headers, headerGetter);
    const span = this.tracer.startSpan(
      method,
      {
        kind: SpanKind.SERVER,
        attributes: {
          [ATTR_HTTP_REQUEST_METHOD]: method,
          [ATTR_URL_SCHEME]: input.scheme,
          [TELEMETRY_ATTR.requestId]: input.requestContext.request_id,
          [TELEMETRY_ATTR.correlationId]: input.requestContext.correlation_id,
        },
      },
      parent,
    );
    return {
      span,
      context: trace.setSpan(parent, span),
      method,
      startedAt: performance.now(),
    };
  }

  end(observation: HttpServerObservation, result: { route?: string; statusCode: number }): void {
    const route = result.route ?? UNMATCHED_ROUTE;
    const { span } = observation;
    span.updateName(`${observation.method} ${route}`);
    span.setAttribute(ATTR_HTTP_ROUTE, route);
    span.setAttribute(ATTR_HTTP_RESPONSE_STATUS_CODE, result.statusCode);
    if (result.statusCode >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
    span.end();

    this.duration.record((performance.now() - observation.startedAt) / 1000, {
      route,
      method: observation.method,
      status: String(result.statusCode),
    });
  }
}
