// Request-edge telemetry for the api (R0 LLD §4.2 request flow starts here, §14.1).
// onRequest: new request context (server-generated request_id; inbound x-correlation-id only if it
// is a short plain token), server span continuing any W3C traceparent, `x-request-id` response
// header. The rest of the request runs inside both contexts, so every log line and child span of the
// request carries the ids. onResponse: span ended with the route TEMPLATE and status, duration
// metric recorded, one access-log line (no raw URL or query string: they can carry PII).
import { context } from '@opentelemetry/api';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import {
  UNMATCHED_ROUTE,
  newRequestContext,
  runWithRequestContext,
  type HttpServerObservation,
  type HttpServerTelemetry,
  type Logger,
  type RequestContext,
} from '@ems/observability';

interface InFlight {
  readonly observation: HttpServerObservation;
  readonly requestContext: RequestContext;
}

export function installObservabilityHooks(
  fastify: FastifyInstance,
  deps: { http: HttpServerTelemetry; logger: Logger },
): void {
  const inFlight = new WeakMap<FastifyRequest, InFlight>();

  fastify.addHook('onRequest', (request, reply, done) => {
    const inbound = request.headers['x-correlation-id'];
    const requestContext = newRequestContext(typeof inbound === 'string' ? inbound : undefined);
    const observation = deps.http.begin({
      method: request.method,
      headers: request.headers,
      scheme: request.protocol,
      requestContext,
    });
    inFlight.set(request, { observation, requestContext });
    void reply.header('x-request-id', requestContext.request_id);
    runWithRequestContext(requestContext, () => context.with(observation.context, done));
  });

  fastify.addHook('onResponse', (request, reply, done) => {
    const entry = inFlight.get(request);
    if (entry !== undefined) {
      inFlight.delete(request);
      const route = request.routeOptions.url ?? UNMATCHED_ROUTE;
      runWithRequestContext(entry.requestContext, () =>
        context.with(entry.observation.context, () => {
          deps.logger.info(
            {
              http: {
                method: entry.observation.method,
                route,
                status: reply.statusCode,
                duration_ms: Math.round(reply.elapsedTime * 1000) / 1000,
              },
            },
            'request completed',
          );
          deps.http.end(entry.observation, { route, statusCode: reply.statusCode });
        }),
      );
    }
    done();
  });
}
