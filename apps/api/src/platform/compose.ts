// Production composition of the platform-operator API (R0 LLD §7.1 API-056..060, 069): config -> adapters ->
// `PlatformDeps`. Exported (not only run from main) so an integration test starts the exact shipped wiring,
// like apps/worker/src/compose.ts does for the worker.
//
// Least privilege: the api registers tenants (`ProvisioningService.start`, API-056) and enqueues the JOB-016
// first step; it never advances the saga (the worker does). So the saga-only collaborators that need tenant
// data access (`TenantSeeder`, PV-04) and the identity provider (PV-05/06, OPEN-R0-02) are fail-closed here.
import { KMS } from '@aws-sdk/client-kms';
import { KmsRequestTally, KmsTelemetryQuery, RedisKmsTelemetryStore, utcMonth } from '@ems/crypto';
import { BullMqDlqStore, DlqService } from '@ems/eventing';
import {
  createDlqReplayAuditor,
  createDlqReplayCounter,
  registerDlqSizeGauge,
} from '../platform-ops/dlq/dlq-wiring.js';
import { createEntitlementFacade, createFeatureFlagFacade } from '@ems/config';
import {
  EntitlementAdminService,
  FeatureFlagAdminService,
  LifecycleService,
  NotConfiguredIdentityProvisioning,
  PlatformQueryService,
  ProvisioningService,
  RedisControlStatusStore,
  RedisEntitlementMirror,
  RedisQuotaMirror,
  pgControlTx,
  type TenantSeeder,
} from '@ems/control-plane';
import {
  ClassCAdminEmailVault,
  CryptoService,
  KmsClassCKeyResolver,
  KmsKeyProvisioner,
  PlatformRoTenantKeySource,
  PlatformRoWrappedKeySource,
  TenantSecretKeys,
  kmsClientProvider,
} from '@ems/crypto';
import { BullMqPublisher } from '@ems/eventing';
import { OidcTokenVerifier, PlatformRoOperatorDirectory } from '@ems/identity';
import { EnqueueService, envelopeKeyringFromJson, uuidv7 } from '@ems/kernel';
import { Redis } from 'ioredis';
import pg from 'pg';

import type { PlatformSettings } from '../config.js';

import { HttpJwksSource } from './http-jwks-source.js';
import type { PlatformDeps, PlatformOpsDeps } from './platform-deps.js';
import { connectionFromUrl } from './redis-connection.js';

// Mirrors apps/worker/src/jobs/provisioning-jobs.ts (JOB-016). Apps may not import apps, so the three
// constants are restated; the worker consumes exactly this job name on queue `platform`.
export const PROVISIONING_STEP_JOB = 'control.provisioning.step';
export const PROVISIONING_ACTOR = 'system:provisioning';

export interface PlatformLogger {
  warn(o: Record<string, unknown>, msg: string): void;
}

export interface PlatformComposeOptions {
  readonly logger?: PlatformLogger;
  readonly now?: () => number;
}

/** Process-wide adapters the tenant composition (`composeTenantApi`) reuses instead of opening its own. */
export interface SharedPlatformResources {
  readonly platformRo: pg.Pool;
  readonly controlRw: pg.Pool;
  readonly redisControl: Redis;
  readonly enqueue: EnqueueService;
  readonly keyring: ReturnType<typeof envelopeKeyringFromJson>;
  readonly crypto: CryptoService;
  readonly secrets: TenantSecretKeys;
  readonly verifier: OidcTokenVerifier;
}

export interface ComposedPlatform {
  readonly deps: PlatformDeps;
  readonly shared: SharedPlatformResources;
  close(): Promise<void>;
}

/** Cadence of the API-process KMS request tally flush (JOB-019's hourly snapshot reads the counters). */
const KMS_TALLY_FLUSH_MS = 60_000;

/** PV-04 runs in the worker; an api-side call is a wiring bug and must fail closed, not seed. */
class WorkerOnlyTenantSeeder implements TenantSeeder {
  seed(): Promise<void> {
    return Promise.reject(new Error('tenant seeding runs in the worker, not the api'));
  }
}

export function composePlatform(
  s: PlatformSettings,
  opts: PlatformComposeOptions = {},
): ComposedPlatform {
  const now = opts.now ?? Date.now;
  const platformRo = new pg.Pool({ connectionString: s.platformRoDatabaseUrl, max: 3 });
  const controlRw = new pg.Pool({ connectionString: s.controlRwDatabaseUrl, max: 4 });
  for (const p of [platformRo, controlRw]) p.on('error', () => undefined);
  const redisControl = new Redis(s.redisControlUrl, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  redisControl.on('error', () => undefined);

  const publisher = new BullMqPublisher(connectionFromUrl(s.redisQueueUrl));
  const enqueue = new EnqueueService({
    port: publisher,
    keyring: envelopeKeyringFromJson(s.envelopeKeyringJson),
  });

  const verifier = new OidcTokenVerifier({
    // The tenant realm is not served by this process's platform routes; reuse the platform realm config so
    // the constructor contract holds, while `verifyPlatform` is the only method the controller calls.
    tenant: { issuer: s.issuer, audience: s.audience, jwks: new HttpJwksSource(s.jwksUrl) },
    platform: { issuer: s.issuer, audience: s.audience, jwks: new HttpJwksSource(s.jwksUrl) },
  });

  // Same adapter graph as apps/worker/src/crypto-wiring.ts (KMS is called lazily, never at construction).
  // Process-local tally, flushed into the monthly counters every KMS_TALLY_FLUSH_MS and on close.
  const kmsTally = new KmsRequestTally();
  const provider = kmsClientProvider({
    tally: kmsTally,
    region: s.kmsRegion,
    ...(s.kmsEndpoint ? { endpoint: s.kmsEndpoint } : {}),
  });
  const crypto = new CryptoService({
    keys: new PlatformRoTenantKeySource(platformRo),
    classC: new KmsClassCKeyResolver(provider(s.kmsRegion), s.emsEnv),
    kms: provider,
  });
  const kms = new KMS({
    region: s.kmsRegion,
    ...(s.kmsEndpoint ? { endpoint: s.kmsEndpoint } : {}),
  });
  const secrets = new TenantSecretKeys({
    crypto,
    source: new PlatformRoWrappedKeySource(platformRo),
  });
  const keyring = envelopeKeyringFromJson(s.envelopeKeyringJson);
  const provisioning = new ProvisioningService({
    tx: pgControlTx(controlRw),
    keys: new KmsKeyProvisioner(kms, s.emsEnv),
    secrets,
    seeder: new WorkerOnlyTenantSeeder(),
    idp: new NotConfiguredIdentityProvisioning(),
    vault: new ClassCAdminEmailVault(crypto),
  });

  const directory = new PlatformRoOperatorDirectory(platformRo);
  const dlqQueues = ['platform', 'notifications', 'documents', 'exports'] as const;
  const dlqStore = new BullMqDlqStore(connectionFromUrl(s.redisQueueUrl));
  registerDlqSizeGauge(dlqStore, dlqQueues);
  const kmsStore = new RedisKmsTelemetryStore(redisControl);
  const flushKmsTally = async (): Promise<void> => {
    const d = kmsTally.drain();
    if (d.requests === 0 && d.throttled === 0) return;
    try {
      await kmsStore.addRequests(utcMonth(new Date()), d);
    } catch {
      // Telemetry only: a Redis outage must not affect request handling; the delta is dropped.
    }
  };
  const tallyTimer = setInterval(() => void flushKmsTally(), KMS_TALLY_FLUSH_MS);
  tallyTimer.unref();

  const ops: PlatformOpsDeps = {
    dlq: {
      verifier,
      directory,
      dlq: new DlqService({
        store: dlqStore,
        enqueue,
        queues: dlqQueues,
      }),
      auditReplay: createDlqReplayAuditor(pgControlTx(controlRw)),
      onReplay: createDlqReplayCounter(),
      newCorrelationId: uuidv7,
    },
    kmsTelemetry: {
      verifier,
      directory,
      telemetry: new KmsTelemetryQuery(kmsStore, s.kmsPrice, s.kmsKeyQuota),
    },
  };

  const deps: PlatformDeps = {
    ops,
    verifier,
    directory,
    queries: new PlatformQueryService(platformRo),
    lifecycle: new LifecycleService({
      tx: pgControlTx(controlRw),
      publisher: new RedisControlStatusStore(redisControl),
      onPublishError: (id, e) =>
        opts.logger?.warn({ tenantId: id, err: String(e) }, 'kill-switch publish failed'),
    }),
    entitlements: new EntitlementAdminService({
      tx: pgControlTx(controlRw),
      entitlements: new RedisEntitlementMirror(
        createEntitlementFacade({ redisControl, platformRoPool: platformRo }),
        redisControl,
      ),
      quotas: new RedisQuotaMirror(redisControl),
      onMirrorError: (id, e) =>
        opts.logger?.warn({ tenantId: id, err: String(e) }, 'entitlement mirror refresh failed'),
    }),
    flags: createFeatureFlagFacade(platformRo),
    flagAdmin: new FeatureFlagAdminService({ tx: pgControlTx(controlRw) }),
    provisioning,
    enqueueProvisioning: (tenantId) =>
      enqueue.enqueue({
        queue: 'platform',
        jobName: PROVISIONING_STEP_JOB,
        tenantId,
        jobId: `provision__${tenantId}__${String(Math.floor(now() / 1000))}`,
        payload: { tenantId },
        actorId: PROVISIONING_ACTOR,
      }),
    newCorrelationId: uuidv7,
  };

  return {
    deps,
    shared: { platformRo, controlRw, redisControl, enqueue, keyring, crypto, secrets, verifier },
    async close() {
      clearInterval(tallyTimer);
      await flushKmsTally();
      await dlqStore.close();
      await publisher.close();
      redisControl.disconnect();
      await Promise.all([platformRo.end(), controlRw.end()]);
    },
  };
}
