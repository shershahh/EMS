// Worker composition: ports → adapters, consumers, schedulers. Exported (not only run from main) so the
// integration test starts the exact production wiring against real PostgreSQL and Redis.
import {
  type IdentityProvisioning,
  LifecycleService,
  chainHooks,
  tenantAuditHook,
  RedisControlStatusStore,
  pgControlTx,
  statusRepublishHook,
} from '@ems/control-plane';
import {
  BullMqDlqInspector,
  BullMqPublisher,
  PermanentJobError,
  createEventWorker,
  type EventingTenantTx,
} from '@ems/eventing';
import { EnqueueService, envelopeKeyringFromJson } from '@ems/kernel';
import { createPrismaTenantTx } from '@ems/tenancy';
import { Redis } from 'ioredis';
import { PgIdpOrgMappings } from '@ems/identity';
import { IdpBackedIdentityProvisioning } from './idp-provisioning.js';
import { AUDIT_VERIFY_JOB, auditVerifyHandler } from './jobs/audit/verify-chain.js';
import { RedisVerificationStore, type AuditFacade } from '@ems/audit';
import pg from 'pg';

import type { WorkerConfig } from './config.js';
import { AUDIT_CHAIN_JOB, auditChainHandler, auditSchedulerTick } from './jobs/audit-jobs.js';
import {
  AUDIT_EXPORT_JOB,
  EXPORT_QUEUE,
  auditExportHandler,
  exportSchedulerTick,
  type AuditExportWiring,
} from './jobs/export-jobs.js';
import { CLEANUP_JOB, cleanupHandler, cleanupSchedulerTick } from './jobs/cleanup-jobs.js';
import {
  AwsKmsInventoryReader,
  DR_REGION,
  KmsRequestTally,
  RedisKmsTelemetryStore,
  TenantSecretBlindIndexer,
} from '@ems/crypto';
import { RedisControlStatusSubscriber } from '@ems/control-plane';
import {
  platformChainExportTick,
  PLATFORM_CHAIN_EXPORT_JOB,
} from './jobs/audit/platform-chain-export.js';
import {
  KMS_TELEMETRY_EVERY_MS,
  KMS_TELEMETRY_JOB,
  kmsTelemetryTick,
} from './jobs/kms/kms-jobs.js';
import {
  createKillSwitchProbeJob,
  KILLSWITCH_PROBE_INTERVAL_MS,
} from './jobs/killswitch/killswitch-job.js';
import {
  PARTITION_CHECK_EVERY_MS,
  PARTITION_CHECK_JOB,
  partitionCheckTick,
} from './jobs/partition/partition-jobs.js';
import { controlRelayTick, dlqMonitorTick, startLoop } from './jobs/platform-jobs.js';
import type { JobLike } from './jobs/ports.js';
import { RELAY_TENANT_JOB, relaySchedulerTick, relayTenantHandler } from './jobs/relay-jobs.js';
import { PROVISIONING_STEP_JOB, provisioningHandler } from './jobs/provisioning-jobs.js';
import { createWorkerMetrics } from './metrics.js';
import { buildCryptoWiring } from './crypto-wiring.js';
import {
  CONTROL_RECONCILE_EVERY_MS,
  CONTROL_RECONCILE_JOB,
  controlReconcileTick,
} from './jobs/control/reconcile-job.js';
import { HMAC_REINDEX_JOB, hmacReindexHandler } from './jobs/crypto/hmac-reindex-job.js';
import { connectionFromUrl } from './redis-connection.js';
import { buildModuleWiring } from './module-wiring.js';
import { PlatformRoTenantLister } from './tenants.js';

/** Hourly/daily platform jobs also run once this long after start, so their first result is not an interval away. */
const FIRST_RUN_DELAY_MS = 5_000;

export interface WorkerLogger {
  info(o: Record<string, unknown>, msg: string): void;
  warn(o: Record<string, unknown>, msg: string): void;
  error(o: Record<string, unknown>, msg: string): void;
}

export interface StartWorkerOptions {
  /** PV-05/06 identity-provider adapter (S07); absent => the saga fails closed at PV-05 (OPEN-R0-02). */
  readonly identityProvisioning?: IdentityProvisioning;
  /** Test seam: replaces the KMS-backed AuditFacade (stub hashers). Production builds it from config. */
  readonly auditFacade?: AuditFacade;
  /**
   * JOB-008 audit export wiring (KEK-B cipher + tenant WORM provider). Absent => JOB-008 is neither
   * scheduled nor consumed (no production credentials / KMS in this process): it never half-runs.
   */
  readonly auditExport?: AuditExportWiring;
  readonly logger?: WorkerLogger;
  /** Loop cadences (ms); tests shorten them. */
  readonly intervals?: Partial<{
    relayScheduler: number;
    auditScheduler: number;
    cleanupScheduler: number;
    exportScheduler: number;
    controlRelay: number;
    approvalExpiry: number;
    dlqMonitor: number;
  }>;
}

export interface RunningWorker {
  stop(): Promise<void>;
}

const SWEEP_EVERY_MS = 30_000;
const QUEUES = ['platform', 'notifications', 'documents', 'exports'] as const;
const noop: WorkerLogger = { info: () => undefined, warn: () => undefined, error: () => undefined };

export async function startWorker(
  config: WorkerConfig,
  opts: StartWorkerOptions = {},
): Promise<RunningWorker> {
  const log = opts.logger ?? noop;
  const every = {
    relayScheduler: 1_000,
    auditScheduler: 5_000,
    cleanupScheduler: 3_600_000,
    exportScheduler: 300_000,
    controlRelay: 1_000,
    approvalExpiry: 60_000,
    dlqMonitor: 60_000,
    ...opts.intervals,
  };
  const keyring = envelopeKeyringFromJson(config.JOB_ENVELOPE_KEYRING_JSON);
  const queueConn = connectionFromUrl(config.REDIS_QUEUE_URL);

  const tenancy = createPrismaTenantTx({
    connectionString: config.DATABASE_URL,
    onAfterCommitError: (e) => log.error({ err: String(e) }, 'after-commit hook failed'),
  });
  const platformRo = new pg.Pool({ connectionString: config.PLATFORM_RO_DATABASE_URL, max: 3 });
  const controlRw = new pg.Pool({ connectionString: config.CONTROL_RW_DATABASE_URL, max: 4 });
  for (const p of [platformRo, controlRw]) p.on('error', () => undefined);
  const redisQueue = new Redis(config.REDIS_QUEUE_URL);
  const redisControl = new Redis(config.REDIS_CONTROL_URL, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  const redisCache = new Redis(config.REDIS_CACHE_URL ?? config.REDIS_CONTROL_URL, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  for (const r of [redisQueue, redisControl, redisCache]) r.on('error', () => undefined);

  const publisher = new BullMqPublisher(queueConn);
  const enqueue = new EnqueueService({ port: publisher, keyring });
  const tenants = new PlatformRoTenantLister(platformRo);
  const tenantTx = tenancy.tenantTx as unknown as EventingTenantTx;
  const statusStore = new RedisControlStatusStore(redisControl);
  const lifecycle = new LifecycleService({
    tx: pgControlTx(controlRw),
    publisher: statusStore,
    onPublishError: (id, e) =>
      log.warn({ tenantId: id, err: String(e) }, 'kill-switch publish failed'),
  });

  const kmsTally = new KmsRequestTally();
  const cryptoWiring = buildCryptoWiring(config, platformRo, kmsTally);
  const auditFacade = opts.auditFacade ?? cryptoWiring.audit(tenancy.tenantTx as never);

  const handlers = new Map<string, (job: JobLike) => Promise<void>>([
    [
      RELAY_TENANT_JOB,
      relayTenantHandler({
        keyring,
        redis: redisQueue,
        relay: {
          tenantTx,
          queue: publisher,
          keyring,
          workerId: config.WORKER_ID,
          onDead: (d) => log.error(d, 'outbox row dead'),
        },
      }),
    ],
    [AUDIT_CHAIN_JOB, auditChainHandler({ keyring, tenantTx: tenancy.tenantTx as never })],
    [CLEANUP_JOB, cleanupHandler({ keyring, tenantTx })],
  ]);

  // P10: module services and their job handlers (identity, authz, config, notification, workflow, storage).
  const modules = buildModuleWiring({
    config,
    keyring,
    tenantTx: tenancy.tenantTx,
    platformRo,
    controlRw,
    redisControl,
    redisCache,
    redisQueue,
    enqueue,
    tenants,
    audit: auditFacade,
    crypto: cryptoWiring.crypto,
    secrets: cryptoWiring.secrets,
    storageCredentials: cryptoWiring.storageCredentials,
    log,
  });
  for (const [name, handler] of modules.platformHandlers) handlers.set(name, handler);
  // PV-05/PV-06: IdP-backed provisioning (dev IdP now, a real vendor adapter later through the same port).
  handlers.set(
    PROVISIONING_STEP_JOB,
    provisioningHandler({
      keyring,
      service: cryptoWiring.provisioning({
        tx: pgControlTx(controlRw),
        tenantTx: tenancy.tenantTx as never,
        idp:
          opts.identityProvisioning ??
          new IdpBackedIdentityProvisioning({
            identity: modules.identityDeps,
            mappings: new PgIdpOrgMappings(controlRw),
          }),
      }),
    }),
  );
  // JOB-018 (operator-triggered): bring a tenant's HMAC-A blind indexes to the ACTIVE key version after a rotation.
  handlers.set(
    HMAC_REINDEX_JOB,
    hmacReindexHandler({
      keyring,
      tenantTx,
      crypto: cryptoWiring.crypto,
      secrets: cryptoWiring.secrets,
      blind: new TenantSecretBlindIndexer(cryptoWiring.secrets),
      onResult: (r) => log.info({ ...r }, 'crypto.hmac.reindex done'),
    }),
  );
  // API-046 chain verification (tenant job on the platform queue); result state lives in redis-cache (shared with the API).
  handlers.set(
    AUDIT_VERIFY_JOB,
    auditVerifyHandler({
      keyring,
      tenantTx: tenancy.tenantTx as never,
      store: new RedisVerificationStore(redisCache),
      // `audit.verify.rows` (LLD API-046): the worker has no OTel dependency yet, so rows are logged per batch.
      onRows: (rows, tenantId) => log.info({ tenantId, rows }, 'audit.verify.rows'),
    }),
  );
  await modules.startup();
  // Consumers of the `notifications` and `documents` queues (§9.2); a job without a handler is loud, not lost.
  const queueConsumer = (
    queue: string,
    table: ReadonlyMap<string, (job: JobLike) => Promise<void>>,
  ) =>
    createEventWorker({
      queue,
      connection: queueConn,
      concurrency: Math.min(config.CONCURRENCY, queue === 'documents' ? 4 : 20),
      processor: async (job) => {
        const handler = table.get(job.name);
        if (!handler) throw new PermanentJobError(`no handler registered for job ${job.name}`);
        await handler(job);
      },
      onDeadLetter: (d) => log.error({ ...d }, 'job dead-lettered'),
    });
  const notificationConsumer = queueConsumer('notifications', modules.notificationHandlers);
  const documentConsumer = modules.documentHandlers
    ? queueConsumer('documents', modules.documentHandlers)
    : null;

  const exportWiring = opts.auditExport ?? cryptoWiring.auditExport;
  const exportConsumer = exportWiring
    ? createEventWorker({
        queue: EXPORT_QUEUE,
        connection: queueConn,
        concurrency: Math.min(config.CONCURRENCY, 4),
        processor: async (job) => {
          if (job.name !== AUDIT_EXPORT_JOB)
            throw new PermanentJobError(`no handler registered for job ${job.name}`);
          await auditExportHandler({
            keyring,
            tenantTx: tenancy.tenantTx as never,
            wiring: exportWiring,
          })(job);
        },
        onDeadLetter: (d) => log.error({ ...d }, 'job dead-lettered'),
      })
    : null;

  const consumer = createEventWorker({
    queue: 'platform',
    connection: queueConn,
    concurrency: config.CONCURRENCY,
    processor: async (job) => {
      const handler = handlers.get(job.name);
      // An unregistered consumer (for example identity.revoke_sessions before S07) must be loud, not lost.
      if (!handler) throw new PermanentJobError(`no handler registered for job ${job.name}`);
      await handler(job);
    },
    onDeadLetter: (d) => log.error({ ...d }, 'job dead-lettered'),
  });

  const workerMetrics = createWorkerMetrics();
  const dlq = new BullMqDlqInspector(queueConn, QUEUES);
  const probeSub = config.KILLSWITCH_PROBE_TENANT_ID ? redisControl.duplicate() : undefined;
  probeSub?.on('error', () => undefined);
  const probe =
    config.KILLSWITCH_PROBE_TENANT_ID && probeSub
      ? createKillSwitchProbeJob({
          publisher: new RedisControlStatusStore(redisControl),
          subscriber: new RedisControlStatusSubscriber(probeSub),
          probeTenantId: config.KILLSWITCH_PROBE_TENANT_ID,
          onSample: (smp) => {
            workerMetrics.recordKillSwitch(smp);
            log.info(
              { ...smp, statusVersion: String(smp.statusVersion) },
              'killswitch.propagation.ms',
            );
          },
          onSloBreach: (i) => log.error(i, 'kill-switch SLO breach'),
        })
      : undefined;
  const exportStoreFor = cryptoWiring.auditExport?.storeFor;
  const platformExportTenant = config.PLATFORM_AUDIT_EXPORT_STORAGE_TENANT_ID;
  const platformExportWormMode = cryptoWiring.auditExport?.wormMode ?? 'GOVERNANCE';
  const platformExportTick =
    platformExportTenant && cryptoWiring.auditExport && exportStoreFor
      ? await (async () => {
          const store = await exportStoreFor(platformExportTenant);
          return platformChainExportTick({
            tx: pgControlTx(controlRw) as never,
            store,
            wormMode: platformExportWormMode,
          });
        })()
      : undefined;
  const onError = (name: string, e: unknown) =>
    log.error({ loop: name, err: String(e) }, 'loop failed');
  let lastSweep = 0;
  const stops = [
    startLoop(
      'relay.scheduler',
      every.relayScheduler,
      async () => {
        const now = Date.now();
        const sweep = now - lastSweep >= SWEEP_EVERY_MS;
        if (sweep) lastSweep = now;
        await relaySchedulerTick({ redis: redisQueue, tenants, enqueue }, { sweep });
      },
      onError,
    ),
    startLoop(
      'audit.scheduler',
      every.auditScheduler,
      () => auditSchedulerTick({ tenants, enqueue }),
      onError,
    ),
    ...(exportWiring
      ? [
          startLoop(
            'export.scheduler',
            every.exportScheduler,
            () => exportSchedulerTick({ tenants, enqueue }),
            onError,
          ),
        ]
      : []),
    startLoop(
      'cleanup.scheduler',
      every.cleanupScheduler,
      () => cleanupSchedulerTick({ tenants, enqueue }),
      onError,
    ),
    startLoop(
      'relay.control',
      every.controlRelay,
      () =>
        controlRelayTick({
          tx: pgControlTx(controlRw),
          queue: publisher,
          keyring,
          workerId: config.WORKER_ID,
          beforePublish: chainHooks(
            statusRepublishHook(statusStore),
            tenantAuditHook({ audit: auditFacade, tenantTx: tenancy.tenantTx as never }),
          ),
          onDead: (d) => log.error(d, 'control outbox row dead'),
        }),
      onError,
    ),
    startLoop(
      'approvals.expiry',
      every.approvalExpiry,
      () => lifecycle.expirePending(`expiry-${String(Date.now())}`),
      onError,
    ),
    startLoop(
      KMS_TELEMETRY_JOB,
      KMS_TELEMETRY_EVERY_MS,
      () =>
        kmsTelemetryTick({
          inventory: new AwsKmsInventoryReader(
            new Map([
              [config.KMS_REGION, cryptoWiring.kmsClient(config.KMS_REGION)],
              [DR_REGION, cryptoWiring.kmsClient(DR_REGION)],
            ]) as never,
          ),
          store: new RedisKmsTelemetryStore(redisControl),
          drainTally: () => kmsTally.drain(),
        }),
      onError,
      FIRST_RUN_DELAY_MS,
    ),
    startLoop(
      PARTITION_CHECK_JOB,
      PARTITION_CHECK_EVERY_MS,
      async () => {
        const r = await partitionCheckTick({
          pool: platformRo,
          onAlert: (code, res) => log.error({ code, ...res }, 'partition check alert'),
        });
        return r;
      },
      onError,
      FIRST_RUN_DELAY_MS,
    ),
    startLoop(
      CONTROL_RECONCILE_JOB,
      CONTROL_RECONCILE_EVERY_MS,
      () =>
        controlReconcileTick({
          pool: platformRo,
          enqueue,
          onOrphans: (o) => log.error({ orphans: o }, 'tenants without routing or storage config'),
        }),
      onError,
      FIRST_RUN_DELAY_MS,
    ),
    ...(probe
      ? [
          startLoop(
            'control.killswitch.probe',
            KILLSWITCH_PROBE_INTERVAL_MS,
            () => probe.tick(),
            onError,
          ),
        ]
      : []),
    ...(platformExportTick
      ? [startLoop(PLATFORM_CHAIN_EXPORT_JOB, 60_000, platformExportTick, onError)]
      : []),
    ...modules.loops.map(([name, interval, tick]) => startLoop(name, interval, tick, onError)),
    startLoop(
      'dlq.monitor',
      every.dlqMonitor,
      () =>
        dlqMonitorTick({
          inspector: dlq,
          onDepth: (queue, depth) => workerMetrics.setDlqDepth(queue, depth),
          onAlert: (queue, depth) => log.error({ queue, depth }, 'DLQ is not empty'),
        }),
      onError,
    ),
  ];

  return {
    async stop() {
      await Promise.all(stops.map((s) => s()));
      await probe?.close();
      probeSub?.disconnect();
      await consumer.close();
      await exportConsumer?.close();
      await notificationConsumer.close();
      await documentConsumer?.close();
      await Promise.all([publisher.close(), dlq.close()]);
      redisQueue.disconnect();
      redisControl.disconnect();
      redisCache.disconnect();
      await Promise.all([platformRo.end(), controlRw.end(), tenancy.close()]);
    },
  };
}
