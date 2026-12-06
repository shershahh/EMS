// api process entry point. Telemetry starts before anything else so every later component gets the
// registered tracer and meter providers.
import {
  HttpServerTelemetry,
  createLogger,
  redactString,
  startTelemetry,
} from '@ems/observability';

import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { PostgresReadinessCheck } from './health/postgres-readiness.js';

const SERVICE = 'api';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const telemetry = startTelemetry({
    serviceName: SERVICE,
    env: config.EMS_ENV,
    ...(config.OTEL_EXPORTER_OTLP_ENDPOINT === undefined
      ? {}
      : { otlpEndpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT }),
  });
  const logger = createLogger({ service: SERVICE, env: config.EMS_ENV, level: config.LOG_LEVEL });
  const db = new PostgresReadinessCheck(config.DATABASE_URL, config.READINESS_TIMEOUT_MS, logger);

  const app = await createApp({
    logger,
    http: new HttpServerTelemetry(SERVICE),
    readinessChecks: [db],
    readinessTimeoutMs: config.READINESS_TIMEOUT_MS,
  });

  let stopping = false;
  const stop = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    await app.close();
    await db.close();
    await telemetry.shutdown();
  };
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      stop(signal).then(
        () => process.exit(0),
        (err: unknown) => {
          logger.fatal({ err }, 'shutdown failed');
          process.exit(1);
        },
      );
    });
  }

  await app.listen({ host: config.HOST, port: config.PORT });
  logger.info({ host: config.HOST, port: config.PORT }, 'api listening');
}

main().catch((err: unknown) => {
  // The logger may not exist yet (bad configuration), so this one line is masked by hand.
  const message = err instanceof Error ? `${err.name}: ${err.message}` : 'unknown start-up error';
  const line = { level: 'fatal', msg: 'api failed to start', error: redactString(message) };
  process.stderr.write(`${JSON.stringify(line)}\n`);
  process.exit(1);
});
