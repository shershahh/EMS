// @ems/observability — LLD-R0-DOM-013 (R0 LLD §5.4.13, §14.1). S00-C10 bootstrap.
export {
  REDACTED,
  REDACTION_PATTERNS,
  isSensitiveKey,
  redactString,
  redactValue,
  type RedactionPattern,
} from './redact.js';
export {
  TELEMETRY_ATTR,
  bindIdentity,
  currentRequestContext,
  newRequestContext,
  runOutsideRequestContext,
  runWithRequestContext,
  type RequestContext,
} from './request-context.js';
export {
  createLogger,
  maskingDestination,
  type LogLevel,
  type Logger,
  type LoggerOptions,
} from './logger.js';
export {
  HTTP_SERVER_DURATION,
  HTTP_SERVER_DURATION_LABELS,
  startTelemetry,
  type Telemetry,
  type TelemetryOptions,
} from './telemetry.js';
export {
  HttpServerTelemetry,
  UNMATCHED_ROUTE,
  type HeaderBag,
  type HttpServerObservation,
} from './http-server.js';
