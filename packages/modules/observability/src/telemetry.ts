// OpenTelemetry SDK bootstrap (R0 LLD §14.1 Traces/Metrics rows, §4.6 "OTel collector India",
// §11.5 `otel-exporter` port: OTLP out). S00-C10.
//
// The SDK is wired directly (TracerProvider + MeterProvider, W3C trace context, AsyncLocalStorage
// context manager) instead of an auto-instrumentation bundle: HTTP spans are created by the edge
// hooks in `http-server.ts`, so every attribute that leaves the process is chosen here, not by a
// third-party patch. Export goes to an OTLP collector endpoint; the backend behind the collector is
// vendor-gated (OPEN-R0-03) and is not configured in code.
import {
  context,
  metrics,
  propagation,
  trace,
  type ContextManager,
  type TextMapPropagator,
} from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  MeterProvider,
  PeriodicExportingMetricReader,
  createAllowListAttributesProcessor,
  type IMetricReader,
  type ViewOptions,
} from '@opentelemetry/sdk-metrics';
import {
  BatchSpanProcessor,
  SimpleSpanProcessor,
  TracerProvider,
  type SpanExporter,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace';
import {
  ATTR_DEPLOYMENT_ENVIRONMENT_NAME,
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_NAMESPACE,
} from '@opentelemetry/semantic-conventions';

export const HTTP_SERVER_DURATION = 'http_server_duration_seconds';
/** R0 LLD §14.1: `http_server_duration_seconds{route,method,status}` — no other label may pass. */
export const HTTP_SERVER_DURATION_LABELS = ['route', 'method', 'status'] as const;

export interface TelemetryOptions {
  readonly serviceName: string;
  readonly env: string;
  /** OTLP/HTTP collector base URL, e.g. http://127.0.0.1:4318. Unset: nothing is exported. */
  readonly otlpEndpoint?: string;
  /** Tests: export spans synchronously to this exporter instead of OTLP. */
  readonly spanExporter?: SpanExporter;
  /** Tests: read metrics with this reader instead of the periodic OTLP reader. */
  readonly metricReader?: IMetricReader;
  readonly metricExportIntervalMillis?: number;
}

export interface Telemetry {
  readonly tracerProvider: TracerProvider;
  readonly meterProvider: MeterProvider;
  forceFlush(): Promise<void>;
  shutdown(): Promise<void>;
}

const views: ViewOptions[] = [
  {
    instrumentName: HTTP_SERVER_DURATION,
    attributesProcessors: [createAllowListAttributesProcessor([...HTTP_SERVER_DURATION_LABELS])],
  },
];

export function startTelemetry(options: TelemetryOptions): Telemetry {
  const resource = resourceFromAttributes({
    [ATTR_SERVICE_NAME]: options.serviceName,
    [ATTR_SERVICE_NAMESPACE]: 'ems',
    [ATTR_DEPLOYMENT_ENVIRONMENT_NAME]: options.env,
  });
  const endpoint = options.otlpEndpoint?.replace(/\/+$/, '');

  const spanProcessors: SpanProcessor[] = [];
  if (options.spanExporter !== undefined) {
    spanProcessors.push(new SimpleSpanProcessor({ exporter: options.spanExporter }));
  } else if (endpoint !== undefined) {
    spanProcessors.push(
      new BatchSpanProcessor({ exporter: new OTLPTraceExporter({ url: `${endpoint}/v1/traces` }) }),
    );
  }

  const readers: IMetricReader[] = [];
  if (options.metricReader !== undefined) {
    readers.push(options.metricReader);
  } else if (endpoint !== undefined) {
    readers.push(
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter({ url: `${endpoint}/v1/metrics` }),
        exportIntervalMillis: options.metricExportIntervalMillis ?? 60_000,
      }),
    );
  }

  const tracerProvider = new TracerProvider({ resource, spanProcessors });
  const meterProvider = new MeterProvider({ resource, readers, views });
  const contextManager: ContextManager = new AsyncLocalStorageContextManager().enable();
  const propagator: TextMapPropagator = new W3CTraceContextPropagator();

  const registered = [
    context.setGlobalContextManager(contextManager),
    propagation.setGlobalPropagator(propagator),
    trace.setGlobalTracerProvider(tracerProvider),
    metrics.setGlobalMeterProvider(meterProvider),
  ];
  if (registered.includes(false)) {
    throw new Error('OpenTelemetry globals were already registered; startTelemetry runs once.');
  }

  return {
    tracerProvider,
    meterProvider,
    async forceFlush() {
      await Promise.all([tracerProvider.forceFlush(), meterProvider.forceFlush()]);
    },
    async shutdown() {
      await Promise.all([tracerProvider.shutdown(), meterProvider.shutdown()]);
      trace.disable();
      metrics.disable();
      propagation.disable();
      context.disable();
    },
  };
}
