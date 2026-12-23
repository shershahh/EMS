// Worker wiring of the R0 modules (P10): ports -> adapters -> module services -> job handlers (R0 LLD §9.2).
// Pure composition: no job logic here (that lives in ./jobs and the modules). Called once by `startWorker`.
//
// Consumers registered (LLD §9.2 catalog):
//   queue `platform`      JOB-020 identity.revoke_sessions · JOB-024 authz.cache.invalidate ·
//                         JOB-023 workflow.on_user_deactivated · JOB-011 workflow.timer.fire · JOB-012 workflow.sweep ·
//                         JOB-015 storage.expire_sweep · EVT-003 config.entitlements.rebuild · EVT-013 config.cache.invalidate
//   queue `notifications` JOB-013 notification.dispatch (also the EVT-004 consumer) · JOB-014 notification.cleanup
//   queue `documents`     JOB-010 storage.scan · JOB-025 storage.object.delete_provider (only when CLAMAV_HOST is set)
import type { AuditFacade } from '@ems/audit';
import { RedisAuthzVersionStore, AuthzCacheInvalidator } from '@ems/authz';
import {
  ConfigRegistry,
  createConfigService,
  createEntitlementFacade,
  createEntitlementsChangedConsumer,
  createConfigValueChangedConsumer,
  syncFlagRegistry,
  CONFIG_CACHE_INVALIDATE_CONSUMER,
  ENTITLEMENTS_REBUILD_CONSUMER,
} from '@ems/config';
import {
  type CryptoService,
  type TenantSecretKeys,
  TenantSecretBlindIndexer,
  systemCryptoContext,
} from '@ems/crypto';
import {
  InboxFacade,
  OutboxFacade,
  RedisWorkSignal,
  type EventJob,
  type EventingTenantTx,
  type RelayedEvent,
} from '@ems/eventing';
import {
  LocalIdentityProvider,
  OidcIdentityProvider,
  PersonStore,
  PgCredentialStore,
  SqlRoleAssignments,
  HttpIdpManagement,
  UnsupportedIdpManagement,
  UserAdminService,
  type IdentityDeps,
  type IdentityProviderPort,
} from '@ems/identity';
import {
  tenantContext,
  uuidv7,
  type EnqueueService,
  type EnvelopeKeyring,
  type TenantContext,
} from '@ems/kernel';
import {
  CaptureEmailPort,
  CaptureWebPushPort,
  VapidWebPushAdapter,
  type WebPushPort,
  NotificationCleanup,
  NotificationDispatcher,
  NotificationFacade,
  RedisNotificationRateLimiter,
  SmtpEmailAdapter,
  type EmailPort,
  type NotificationCrypto,
  type NotifyCapabilitySource,
  type RecipientAddressResolver,
} from '@ems/notification';
import {
  ClamdMalwareScanner,
  ControlRwProbeResultStore,
  FieldCryptoObjectCipher,
  LifecycleService,
  MagicByteSniffer,
  PlatformRoProbeProviderCatalog,
  PlatformRoStorageConfigSource,
  ScanService,
  StorageRouterService,
  s3ProviderFactory,
  type StorageCredentialResolver,
} from '@ems/storage';
import {
  InProcessWorkflowActionRegistry,
  SandboxedConditionEvaluator,
  SqlApproverDirectory,
  WorkflowRuntime,
} from '@ems/workflow';
import type { Redis } from 'ioredis';
import type pg from 'pg';

import type { WorkerConfig } from './config.js';
import {
  NOTIFICATION_CLEANUP_JOB,
  notificationCleanupHandler,
  notificationCleanupSchedulerTick,
} from './jobs/notification/cleanup-job.js';
import {
  DISPATCH_JOB,
  dispatchHandler,
  dispatchSchedulerTick,
} from './jobs/notification/dispatch-job.js';
import type { JobLike, TenantLister } from './jobs/ports.js';
import {
  STORAGE_DELETE_PROVIDER_JOB,
  STORAGE_EXPIRE_SWEEP_JOB,
  STORAGE_SCAN_JOB,
  deleteProviderHandler,
  expireSweepHandler,
  expireSweepSchedulerTick,
  providerProbeTick,
  scanHandler,
} from './jobs/storage/storage-jobs.js';
import {
  ON_USER_DEACTIVATED_CONSUMER,
  SWEEP_JOB,
  TIMER_FIRE_JOB,
  onUserDeactivatedHandler,
  sweepHandler,
  sweepSchedulerTick,
  timerFireHandler,
} from './jobs/workflow/workflow-jobs.js';

export type JobHandler = (job: JobLike) => Promise<void>;

export const REVOKE_SESSIONS_CONSUMER = 'identity.revoke_sessions';
export const AUTHZ_CACHE_INVALIDATE_CONSUMER = 'authz.cache.invalidate';

export interface ModuleWiringDeps {
  readonly config: WorkerConfig;
  readonly keyring: EnvelopeKeyring;
  readonly tenantTx: unknown; // kernel TenantTx (Prisma, app_rw)
  readonly platformRo: pg.Pool;
  readonly controlRw: pg.Pool;
  readonly redisControl: Redis;
  readonly redisCache: Redis;
  readonly redisQueue: Redis;
  readonly enqueue: EnqueueService;
  readonly tenants: TenantLister;
  readonly audit: AuditFacade;
  readonly crypto: CryptoService;
  readonly secrets: TenantSecretKeys;
  readonly storageCredentials: StorageCredentialResolver;
  readonly log: {
    info(o: Record<string, unknown>, msg: string): void;
    warn(o: Record<string, unknown>, msg: string): void;
    error(o: Record<string, unknown>, msg: string): void;
  };
}

export interface ModuleWiring {
  /** Identity deps, reused by the PV-05/PV-06 provisioning adapter (apps/worker/src/idp-provisioning.ts). */
  readonly identityDeps: IdentityDeps;
  readonly platformHandlers: ReadonlyMap<string, JobHandler>;
  readonly notificationHandlers: ReadonlyMap<string, JobHandler>;
  /** `undefined` when no scanner is configured: the documents queue is then not consumed (fail closed). */
  readonly documentHandlers: ReadonlyMap<string, JobHandler> | undefined;
  /** Schedulers/loops to start: `[name, intervalMs, tick]`. */
  readonly loops: readonly (readonly [string, number, () => Promise<unknown>])[];
  /** One-shot start-up work (flag registry sync, D-07). */
  startup(): Promise<void>;
}

const NOTIFY_PURPOSE: Record<string, string> = {
  VARIABLES: 'notification.variables',
  REPLY_TO: 'notification.reply_to',
  PUSH_ENDPOINT: 'notification.push_endpoint',
  PUSH_KEYS: 'notification.push_keys',
};

/** Capability mode of OUTBOUND_NOTIFY_NONCRITICAL for the tenant's current status (platform_ro, LLD §11.2). */
export class PlatformRoNotifyCapabilitySource implements NotifyCapabilitySource {
  constructor(private readonly pool: pg.Pool) {}
  async nonCriticalMode(tenantId: string): Promise<string | null> {
    const r = await this.pool.query<{ mode: string }>(
      `SELECT m.mode FROM control.tenants t
         JOIN control.capability_matrix m ON m.state = t.status AND m.capability = 'OUTBOUND_NOTIFY_NONCRITICAL'
        WHERE t.id = $1`,
      [tenantId],
    );
    return r.rows[0]?.mode ?? null;
  }
}

/** Class A e-mail of an ACTIVE user (identity `person_pii`), decrypted outside any TenantTx. */
export class PersonPiiRecipientResolver implements RecipientAddressResolver {
  constructor(
    private readonly tenantTx: (
      ctx: TenantContext,
      fn: (tx: {
        $queryRaw<T>(q: TemplateStringsArray, ...v: unknown[]): PromiseLike<T>;
      }) => Promise<unknown>,
    ) => Promise<unknown>,
    private readonly crypto: Pick<CryptoService, 'decryptField'>,
  ) {}

  async emailOf(tenantId: string, userAccountId: string): Promise<string | null> {
    const ctx = systemCryptoContext(tenantId, 'notification-dispatch');
    const rows = (await this.tenantTx(ctx, (tx) =>
      Promise.resolve(
        tx.$queryRaw<{ value_enc: Uint8Array }[]>`
          SELECT e.value_enc FROM app.user_accounts u
            JOIN app.person_pii e ON e.tenant_id = u.tenant_id AND e.person_id = u.person_id AND e.field_key = 'email'
           WHERE u.tenant_id = ${tenantId}::uuid AND u.id = ${userAccountId}::uuid AND u.status = 'ACTIVE'`,
      ),
    )) as { value_enc: Uint8Array }[];
    const enc = rows[0]?.value_enc;
    if (!enc) return null;
    // Same purpose string as identity's PersonStore (PURPOSE_PII_VALUE).
    return (
      await this.crypto.decryptField(ctx, 'A', 'person_pii.value_enc', Buffer.from(enc))
    ).toString('utf8');
  }
}

export function buildModuleWiring(d: ModuleWiringDeps): ModuleWiring {
  const { config: c, keyring, enqueue, log } = d;
  const tenantTx = d.tenantTx as never;
  const eventingTx = d.tenantTx as EventingTenantTx;
  const outbox = new OutboxFacade({
    workSignal: new RedisWorkSignal(d.redisQueue),
    onSignalError: (e) => log.warn({ err: String(e) }, 'outbox work signal failed'),
  });
  const inbox = new InboxFacade({ tenantTx: eventingTx, keyring });
  const systemCtx = (tenantId: string, actor: string): TenantContext =>
    tenantContext({
      tenantId,
      actor: { type: 'SYSTEM', id: actor },
      source: 'ENVELOPE',
      correlationId: uuidv7(),
      requestId: uuidv7(),
    });

  // Consume-then-effect (same pattern as @ems/config consumers): `consume` verifies the signed envelope and marks
  // the inbox; external effects (IdP, Redis) run after it, also on DUPLICATE, so a retried failed effect is applied.
  const eventHandler =
    (consumer: string, effect: (event: RelayedEvent) => Promise<void>): JobHandler =>
    async (job) => {
      const ej = job as unknown as EventJob;
      let seen: RelayedEvent | undefined;
      await inbox.consume(consumer, ej, async (_tx, event) => {
        seen = event;
      });
      const event = seen ?? ej.data.event;
      if (event) await effect(event);
    };

  // --- identity (JOB-020) -----------------------------------------------------------------------------
  let idp: IdentityProviderPort;
  if (c.IDP_MODE === 'local') {
    idp = new LocalIdentityProvider({
      issuer: c.TENANT_OIDC_ISSUER ?? 'http://localhost/ems-local',
      audience: c.TENANT_OIDC_AUDIENCE,
      ...(c.LOCAL_IDP_PRIVATE_KEY_PEM
        ? { privateKeyPem: c.LOCAL_IDP_PRIVATE_KEY_PEM.replace(/\\n/g, '\n') }
        : {}),
    });
  } else {
    if (!c.TENANT_OIDC_ISSUER || !c.TENANT_OIDC_CLIENT_ID)
      throw new Error(
        'TENANT_OIDC_ISSUER and TENANT_OIDC_CLIENT_ID are required when IDP_MODE=oidc',
      );
    idp = new OidcIdentityProvider({
      issuer: c.TENANT_OIDC_ISSUER,
      clientId: c.TENANT_OIDC_CLIENT_ID,
      ...(c.TENANT_OIDC_CLIENT_SECRET ? { clientSecret: c.TENANT_OIDC_CLIENT_SECRET } : {}),
      fetch,
      allowInsecureHttp: c.EMS_ENV !== 'production' && c.TENANT_OIDC_ISSUER.startsWith('http://'),
      management:
        c.DEV_IDP_MANAGEMENT_URL && c.DEV_IDP_MANAGEMENT_TOKEN
          ? new HttpIdpManagement({
              vendor: 'dev-idp',
              baseUrl: c.DEV_IDP_MANAGEMENT_URL,
              bearerToken: c.DEV_IDP_MANAGEMENT_TOKEN,
            })
          : UnsupportedIdpManagement('oidc'),
    });
  }
  const credentials = new PgCredentialStore(d.controlRw);
  const identityDeps: IdentityDeps = {
    tenantTx,
    persons: new PersonStore({
      crypto: d.crypto as never,
      blind: new TenantSecretBlindIndexer(d.secrets),
    }),
    audit: d.audit as never,
    outbox: outbox as never,
    roles: new SqlRoleAssignments(),
    idp,
    credentials,
    inviteRedirectUri: '',
    onBackgroundError: (what, e) =>
      log.warn({ what, err: String(e) }, 'identity background task failed'),
  };
  const users = new UserAdminService(identityDeps);
  const revokeSessions = eventHandler(REVOKE_SESSIONS_CONSUMER, async (event) => {
    const payload = event.payload as { toStatus?: string; userId?: string };
    if (event.eventType === 'control.tenant.status_changed') {
      if (payload.toStatus !== 'SECURITY_LOCK') return; // JOB-020: EVT-001 only for SECURITY_LOCK
      const org = await credentials.orgExternalId(event.tenantId);
      if (org !== null) await idp.revokeTenantSessions({ orgExternalId: org });
    } else if (
      event.eventType === 'identity.user.deactivated' &&
      typeof payload.userId === 'string'
    ) {
      await users.revokeUserSessions(
        systemCtx(event.tenantId, 'system:revoke-sessions'),
        payload.userId,
      );
    }
  });

  // --- authz (JOB-024) --------------------------------------------------------------------------------
  const invalidator = new AuthzCacheInvalidator(new RedisAuthzVersionStore(d.redisCache));
  const authzInvalidate = eventHandler(AUTHZ_CACHE_INVALIDATE_CONSUMER, async (event) => {
    await invalidator.handle(event.tenantId);
  });

  // --- config (EVT-003, EVT-013) ----------------------------------------------------------------------
  const entitlements = createEntitlementFacade({
    redisControl: d.redisControl,
    platformRoPool: d.platformRo,
  });
  const configService = createConfigService({
    registry: new ConfigRegistry(),
    tenantTx,
    entitlements,
    outbox: outbox as never,
    audit: d.audit as never,
    redisControl: d.redisControl,
    redisCache: d.redisCache,
    newId: uuidv7,
  });
  const entitlementsRebuild = createEntitlementsChangedConsumer({
    inbox: inbox as never,
    entitlements,
  });
  const cacheInvalidate = createConfigValueChangedConsumer({
    inbox: inbox as never,
    config: configService,
  });

  // --- notification (JOB-013/014, EVT-004) ------------------------------------------------------------
  const notifyCtx = (tenantId: string) => systemCryptoContext(tenantId, 'notification');
  const notifyCrypto: NotificationCrypto = {
    decryptVariables: (tenantId, ciphertext) =>
      d.crypto.decryptField(
        notifyCtx(tenantId),
        'A',
        NOTIFY_PURPOSE['VARIABLES']!,
        Buffer.from(ciphertext),
      ),
    encryptField: (tenantId, kind, plaintext) =>
      d.crypto.encryptField(
        notifyCtx(tenantId),
        'A',
        NOTIFY_PURPOSE[kind]!,
        Buffer.from(plaintext),
      ),
    decryptField: (tenantId, kind, ciphertext) =>
      d.crypto.decryptField(
        notifyCtx(tenantId),
        'A',
        NOTIFY_PURPOSE[kind]!,
        Buffer.from(ciphertext),
      ),
  };
  let email: EmailPort;
  if (c.EMAIL_MODE === 'smtp') {
    if (!c.SMTP_HOST || !c.SMTP_FROM)
      throw new Error('SMTP_HOST and SMTP_FROM are required when EMAIL_MODE=smtp');
    email = new SmtpEmailAdapter({
      host: c.SMTP_HOST,
      port: c.SMTP_PORT,
      security: c.SMTP_SECURITY,
      fromAddress: c.SMTP_FROM,
      ...(c.SMTP_USER && c.SMTP_PASSWORD
        ? { auth: { user: c.SMTP_USER, password: c.SMTP_PASSWORD } }
        : {}),
    });
  } else {
    email = new CaptureEmailPort();
    log.warn(
      {},
      'EMAIL_MODE=capture: e-mail is captured in memory, not delivered (development only)',
    );
  }
  let push: WebPushPort;
  if (c.WEBPUSH_MODE === 'vapid') {
    const {
      WEBPUSH_VAPID_PUBLIC_KEY: pub,
      WEBPUSH_VAPID_PRIVATE_KEY: priv,
      WEBPUSH_VAPID_SUBJECT: sub,
    } = c;
    if (!pub || !priv || !sub)
      throw new Error(
        'WEBPUSH_VAPID_PUBLIC_KEY, WEBPUSH_VAPID_PRIVATE_KEY and WEBPUSH_VAPID_SUBJECT are required when WEBPUSH_MODE=vapid',
      );
    push = new VapidWebPushAdapter({
      subject: sub,
      ...(c.WEBPUSH_TTL_SECONDS === undefined ? {} : { ttlSeconds: c.WEBPUSH_TTL_SECONDS }),
      keys: () => Promise.resolve({ publicKey: pub, privateKey: priv }),
    });
  } else {
    push = new CaptureWebPushPort();
    log.warn(
      {},
      'WEBPUSH_MODE=capture: push is captured in memory, not delivered (development only)',
    );
  }
  const dispatcher = new NotificationDispatcher({
    tenantTx,
    crypto: notifyCrypto,
    capability: new PlatformRoNotifyCapabilitySource(d.platformRo),
    rateLimiter: new RedisNotificationRateLimiter(d.redisCache as never),
    recipients: new PersonPiiRecipientResolver(tenantTx, d.crypto),
    email,
    // Real Web Push needs VAPID keys from the secret store (OPEN-R0-03): captured until then.
    push,
    observe: (o) => log.info({ ...o }, 'notification dispatch'),
  });
  const cleanup = new NotificationCleanup({ tenantTx });
  const dispatchPayloadJob = dispatchHandler({ keyring, dispatcher });
  // EVT-004 arrives as a relayed event (`{event, envelope}`); scheduler/post-commit triggers as `{payload, envelope}`.
  const dispatchJob: JobHandler = async (job) => {
    const data = job.data as { event?: unknown };
    if (data.event !== undefined)
      return eventHandler(DISPATCH_JOB, async (event) => {
        await dispatcher.dispatchTenant(event.tenantId);
      })(job);
    return dispatchPayloadJob(job);
  };

  // --- workflow (JOB-011/012/023) ---------------------------------------------------------------------
  const notificationFacade = new NotificationFacade({
    cipher: {
      encryptVariables: (tenantId, plaintext) =>
        d.crypto.encryptField(
          notifyCtx(tenantId),
          'A',
          NOTIFY_PURPOSE['VARIABLES']!,
          Buffer.from(plaintext),
        ),
    },
    tenantLocale: { defaultLocale: async () => null },
  });
  const conditions = new SandboxedConditionEvaluator();
  const runtime = new WorkflowRuntime({
    events: outbox as never,
    conditions,
    actions: new InProcessWorkflowActionRegistry(),
    directory: new SqlApproverDirectory(),
    notifier: {
      async notify(tx, tenantId, input) {
        await notificationFacade.request(tx as never, tenantId, {
          recipientUserId: input.recipientUserId,
          templateKey: input.templateKey,
          variables: input.variables,
          dedupeKey: input.dedupeKey,
          critical: false,
        });
      },
    },
    timers: {
      schedule: async (tenantId, timer) => {
        await enqueue.enqueue({
          queue: 'platform',
          jobName: TIMER_FIRE_JOB,
          tenantId,
          jobId: `wftimer__${timer.id}`,
          payload: { tenantId, timerId: timer.id },
          actorId: 'system:workflow',
          delayMs: Math.max(0, timer.dueAt.getTime() - Date.now()),
        });
      },
    },
    onScheduleError: (e) => log.warn({ err: String(e) }, 'workflow timer scheduling failed'),
  });
  const wfRuntime = runtime as never;

  // --- storage (JOB-010/015/021/025) ------------------------------------------------------------------
  const router = new StorageRouterService(
    new PlatformRoStorageConfigSource(d.platformRo),
    d.storageCredentials,
    s3ProviderFactory,
  );
  const cipher = new FieldCryptoObjectCipher(d.crypto as never);
  const lifecycle = new LifecycleService<TenantContext>({
    tenantTx,
    router,
    audit: d.audit as never,
    enqueue: enqueue as never,
  });
  const documentHandlers = c.CLAMAV_HOST
    ? new Map<string, JobHandler>([
        [
          STORAGE_SCAN_JOB,
          scanHandler({
            keyring,
            scan: new ScanService<TenantContext>({
              tenantTx,
              router,
              scanner: new ClamdMalwareScanner({
                endpoint: { host: c.CLAMAV_HOST, port: c.CLAMAV_PORT },
                maxStreamBytes: c.CLAMAV_MAX_STREAM_BYTES,
              }),
              cipher,
              sniffer: new MagicByteSniffer(),
              outbox: outbox as never,
              audit: d.audit as never,
              alerts: {
                infected: (a) => log.error({ ...a }, 'infected upload quarantined (EVT-022)'),
              },
            }),
          }),
        ],
        [STORAGE_DELETE_PROVIDER_JOB, deleteProviderHandler({ keyring, lifecycle })],
      ])
    : undefined;
  if (!documentHandlers)
    log.warn(
      {},
      'CLAMAV_HOST unset: `documents` queue (storage.scan, delete_provider) is not consumed',
    );
  const probeDeps = {
    catalog: new PlatformRoProbeProviderCatalog(d.platformRo),
    credentials: d.storageCredentials,
    store: new ControlRwProbeResultStore(d.controlRw),
    onError: (providerId: string, e: unknown) =>
      log.error({ providerId, err: String(e) }, 'storage provider probe failed'),
  };

  const wfCommon = { keyring, tenantTx: eventingTx, runtime: wfRuntime } as const;
  const platformHandlers = new Map<string, JobHandler>([
    [REVOKE_SESSIONS_CONSUMER, revokeSessions],
    [AUTHZ_CACHE_INVALIDATE_CONSUMER, authzInvalidate],
    [ENTITLEMENTS_REBUILD_CONSUMER, entitlementsRebuild as unknown as JobHandler],
    [CONFIG_CACHE_INVALIDATE_CONSUMER, cacheInvalidate as unknown as JobHandler],
    [
      ON_USER_DEACTIVATED_CONSUMER,
      onUserDeactivatedHandler({
        inbox: inbox as never,
        runtime: wfRuntime,
      }) as unknown as JobHandler,
    ],
    [TIMER_FIRE_JOB, timerFireHandler(wfCommon)],
    [
      SWEEP_JOB,
      sweepHandler({
        ...wfCommon,
        enqueue,
        onStuck: (t, ids) =>
          log.error({ tenantId: t, instances: ids.length }, 'workflow_stuck_total'),
      }),
    ],
    [STORAGE_EXPIRE_SWEEP_JOB, expireSweepHandler({ keyring, lifecycle })],
  ]);
  const notificationHandlers = new Map<string, JobHandler>([
    [DISPATCH_JOB, dispatchJob],
    [NOTIFICATION_CLEANUP_JOB, notificationCleanupHandler({ keyring, cleanup })],
  ]);

  const tenants = d.tenants;
  return {
    identityDeps,
    platformHandlers,
    notificationHandlers,
    documentHandlers,
    loops: [
      [
        'workflow.sweep.scheduler',
        c.WORKFLOW_SWEEP_INTERVAL_MS,
        () => sweepSchedulerTick({ tenants, enqueue }),
      ],
      ['storage.expire.scheduler', 3_600_000, () => expireSweepSchedulerTick({ tenants, enqueue })],
      [
        'notification.dispatch.scheduler',
        c.NOTIFICATION_SWEEP_INTERVAL_MS,
        () => dispatchSchedulerTick({ tenants, enqueue }),
      ],
      [
        'notification.cleanup.scheduler',
        86_400_000,
        () => notificationCleanupSchedulerTick({ tenants, enqueue }),
      ],
      ['storage.provider.probe', 86_400_000, () => providerProbeTick(probeDeps)],
    ],
    async startup() {
      const r = await syncFlagRegistry(d.controlRw);
      log.info(
        { inserted: r.inserted.length, updated: r.updated.length },
        'feature flag registry synced',
      );
    },
  };
}
