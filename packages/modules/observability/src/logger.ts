// Structured JSON logger with PII masking (R0 LLD §14.1 "Logs" row, LLD-R0-TEST-055).
//
// Record shape: {ts, level, msg, service, env, tenant_id, request_id, correlation_id, actor_id,
// trace_id, span_id, code}. Context fields are present only when known.
//
// Masking happens twice:
//   1. before serialization: every argument passes `redactValue` (sensitive keys + patterns), so
//      text is masked before JSON escaping can hide a pattern behind `\n` or `\"`;
//   2. at the sink: every serialized line is parsed and masked again as data (`redactValue`), which
//      catches what never passes `logMethod` (child bindings, mixins, future options).
// Every logger in a service must come from here; framework loggers are routed to it.
import { trace } from '@opentelemetry/api';
import { pino, type DestinationStream, type Logger as PinoLogger } from 'pino';

import { redactString, redactValue } from './redact.js';
import { currentRequestContext } from './request-context.js';

export type Logger = PinoLogger;
export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export interface LoggerOptions {
  readonly service: string;
  readonly env: string;
  readonly level?: LogLevel;
  /** The sink. Defaults to stdout. Tests pass a capturing stream. */
  readonly destination?: DestinationStream;
}

/**
 * Wraps a sink so no serialized line reaches it unmasked. Each line is parsed and masked as data
 * (sensitive keys + patterns on unescaped text), which also covers what bypasses `logMethod`, such
 * as child-logger bindings. A line that is not JSON is pattern-masked as text.
 */
export function maskingDestination(inner: DestinationStream): DestinationStream {
  return {
    write: (line: string) => {
      let masked: string;
      try {
        masked = `${JSON.stringify(redactValue(JSON.parse(line)))}\n`;
      } catch {
        masked = redactString(line);
      }
      inner.write(masked);
    },
  };
}

function redactArgs(args: unknown[]): unknown[] {
  const [first, ...rest] = args;
  // pino treats a leading Error specially; normalise it to {err} so its text is masked like any field.
  const head = first instanceof Error ? { err: redactValue(first) } : redactValue(first);
  return [head, ...rest.map((arg) => redactValue(arg))];
}

export function createLogger(options: LoggerOptions): Logger {
  const sink = maskingDestination(
    options.destination ?? pino.destination({ dest: 1, sync: false }),
  );
  return pino(
    {
      level: options.level ?? 'info',
      base: { service: options.service, env: options.env },
      messageKey: 'msg',
      timestamp: () => `,"ts":"${new Date().toISOString()}"`,
      formatters: { level: (label) => ({ level: label }) },
      // Errors are already flattened to {type, message, stack} by `redactArgs`; pino's standard
      // `err` serializer would overwrite `type` with the plain object's constructor name.
      serializers: { err: (err: unknown) => err },
      hooks: {
        logMethod(args, method) {
          method.apply(this, redactArgs(args) as Parameters<typeof method>);
        },
      },
      mixin() {
        const fields: Record<string, string> = {};
        const ctx = currentRequestContext();
        if (ctx !== undefined) {
          fields['request_id'] = ctx.request_id;
          fields['correlation_id'] = ctx.correlation_id;
          if (ctx.tenant_id !== undefined) fields['tenant_id'] = ctx.tenant_id;
          if (ctx.actor_id !== undefined) fields['actor_id'] = ctx.actor_id;
        }
        const spanContext = trace.getActiveSpan()?.spanContext();
        if (spanContext !== undefined) {
          fields['trace_id'] = spanContext.traceId;
          fields['span_id'] = spanContext.spanId;
        }
        return fields;
      },
    },
    sink,
  );
}
