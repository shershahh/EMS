// api process entry point. Telemetry starts before anything else so every later component gets the
// registered tracer and meter providers.
import {
  HttpServerTelemetry,
  createLogger,
  redactString,
  startTelemetry,
} from '@ems/observability';

import { createApp } from './app.js';
import { loadConfig, platformSettings, tenantSettings } from './config.js';
import { PostgresReadinessCheck } from './health/postgres-readiness.js';
import { composePlatform } from './platform/compose.js';
import { composeTenantApi } from './platform/tenant-compose.js';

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

  // All-or-nothing (see config.ts): either every platform variable is set and the platform-operator API
  // is served, or none is and its routes are not registered. A partial set already failed in loadConfig.
  const settings = platformSettings(config);
  if (!settings)
    logger.warn({}, 'platform-operator API not configured: /platform routes are not served');
  const platform = settings ? composePlatform(settings, { logger }) : undefined;
  // The tenant API shares the platform's pools, Redis, KMS/crypto and job producer (same all-or-nothing gate).
  const tenantConfig = tenantSettings(config);
  const tenant =
    platform && tenantConfig
      ? composeTenantApi(tenantConfig, platform.shared, platform.deps, { logger })
      : undefined;

  const app = await createApp({
    logger,
    http: new HttpServerTelemetry(SERVICE),
    readinessChecks: [db],
    readinessTimeoutMs: config.READINESS_TIMEOUT_MS,
    ...(platform ? { platform: platform.deps } : {}),
    ...(tenant ? { tenant: tenant.deps } : {}),
  });

  let stopping = false;
  const stop = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    await app.close();
    await tenant?.close();
    await platform?.close();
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
