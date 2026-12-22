// worker process entry point (R0 LLD §4.3, §9.2). Composition root only: the job logic lives in ./jobs and
// the modules; ./compose.ts binds ports to adapters and starts consumers and schedulers.
import { createLogger, startTelemetry } from '@ems/observability';

import { startWorker } from './compose.js';
import { loadConfig } from './config.js';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const telemetry = startTelemetry({ serviceName: 'worker', env: config.EMS_ENV });
  const logger = createLogger({ service: 'worker', env: config.EMS_ENV, level: 'info' });
  const worker = await startWorker(config, { logger });
  logger.info({ workerId: config.WORKER_ID }, 'worker started');
  let stopping = false;
  for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.once(signal, () => {
      if (stopping) return;
      stopping = true;
      logger.info({ signal }, 'shutting down');
      worker
        .stop()
        .then(() => telemetry.shutdown())
        .then(
          () => process.exit(0),
          (err: unknown) => {
            logger.fatal({ err }, 'shutdown failed');
            process.exit(1);
          },
        );
    });
}

main().catch((err: unknown) => {
  // Config errors name variables only; never print the environment.
  process.stderr.write(
    `worker failed to start: ${err instanceof Error ? err.message : 'unknown'}\n`,
  );
  process.exit(1);
});
