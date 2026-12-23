// Production composition of the tenant-facing API (R0 LLD §4.3): settings -> adapters -> module services ->
// controller deps + request pipeline. Exported (not only run from main) so an integration test starts the exact
// shipped wiring. Defaults need no AWS: local IdP, capture e-mail, LocalStack/MinIO storage credentials.
import {
  AuditFacade,
  AuditQueryService,
  EnqueueVerificationJob,
  RedisVerificationStore,
  VerificationService,
} from '@ems/audit';
import type { AuditApiDeps } from '../audit/index.js';
import { RedisAuthzVersionStore, STEP_UP_MAX_AGE_SECONDS, createAuthzModule } from '@ems/authz';
import {
  ConfigRegistry,
  EntitlementGuard,
  EntitlementsView,
  createConfigService,
  createCustomFieldService,
  createEntitlementFacade,
  createFeatureFlagFacade,
  createQuotaService,
} from '@ems/config';
import {
  PlatformRoStatusSource,
  RedisControlStatusStore,
  RedisControlStatusSubscriber,
  TenantStatusResolver,
  TenantGuard,
  bindKillSwitch,
} from '@ems/control-plane';
import {
  AuditBStateHasher,
  KekBClientIpCipher,
  TenantSecretBlindIndexer,
  systemCryptoContext,
} from '@ems/crypto';
import { OutboxFacade, RedisWorkSignal } from '@ems/eventing';
import {
  HmacWebhookVerifier,
  LocalIdentityProvider,
  OidcIdentityProvider,
  OidcTokenVerifier,
  SqlSsoConfigStore,
  PersonStore,
  PgCredentialStore,
  ScimCredentialService,
  ScimService,
  SessionService,
  SqlRoleAssignments,
  SsoService,
  HttpIdpManagement,
  UnsupportedIdpManagement,
  UserAdminService,
  WebhookService,
  type IdentityDeps,
  type IdentityProviderPort,
  type RequestPrincipal,
} from '@ems/identity';
import { ProblemError, createPgIdempotencyStore, uuidv7, type TenantContext } from '@ems/kernel';
import {
  NotificationChannelService,
  NotificationFacade,
  NotificationQueryService,
  NotificationTemplateService,
  type NotificationCrypto,
} from '@ems/notification';
import { OrgFacade } from '@ems/org';
import {
  ControlRwProbeResultStore,
  FieldCryptoObjectCipher,
  PlatformRoProbeProviderCatalog,
  PlatformRoStorageConfigSource,
  StorageRouterService,
  s3ProviderFactory,
} from '@ems/storage';
import { createPrismaTenantTx } from '@ems/tenancy';
import {
  DelegationService,
  InProcessWorkflowActionRegistry,
  SandboxedConditionEvaluator,
  SqlApproverDirectory,
  WorkflowDefinitionService,
  WorkflowQueryService,
  WorkflowRuntime,
} from '@ems/workflow';
import { Redis } from 'ioredis';

import type { TenantApiSettings } from '../config.js';
import { IdempotencyService } from '../http/idempotency/idempotency.js';
import { RedisRateLimitStore } from '../http/rate-limit/redis-store.js';
import type { AuthzApiDeps } from '../authz/authz.controller.js';
import type { ConfigAdminApiDeps } from '../config-admin/index.js';
import type { IdentityApiDeps } from '../identity/index.js';
import type { NotificationApiDeps } from '../notification/index.js';
import { ConfigOrgCustomFieldValidator, type OrgApiDeps } from '../org/index.js';
import {
  StorageProviderAdminService,
  buildStorageServices,
  createObjectAccessAuthorizer,
  lookupPurpose,
  type StorageApiDeps,
  type StoragePlatformDeps,
} from '../storage/index.js';
import type { WorkflowApiDeps } from '../workflow/index.js';

import {
  ConfiguredStorageCredentialResolver,
  FlagFeatureGate,
  RedisDedupeStore,
  SsrfSafeSamlEgress,
} from './adapters.js';
import type { SharedPlatformResources } from './compose.js';
import type { PlatformDeps } from './platform-deps.js';
import {
  renderProblemResponse,
  requestPrincipalAccessor,
  type PipelineInterceptorDeps,
} from './tenant-pipeline.js';
import type { TenantAuthDeps } from './tenant-pipeline.js';

export interface TenantApiLogger {
  info(o: Record<string, unknown>, msg: string): void;
  warn(o: Record<string, unknown>, msg: string): void;
  error(o: Record<string, unknown>, msg: string): void;
}

export interface TenantApiDeps {
  readonly identity: IdentityApiDeps;
  readonly authz: AuthzApiDeps;
  readonly org: OrgApiDeps;
  readonly configAdmin: ConfigAdminApiDeps;
  readonly workflow: WorkflowApiDeps;
  readonly notification: NotificationApiDeps;
  readonly storage: StorageApiDeps;
  readonly storagePlatform: StoragePlatformDeps;
  readonly audit: AuditApiDeps;
  readonly pipeline: PipelineInterceptorDeps;
  readonly auth: Omit<TenantAuthDeps, 'logger'>;
  /** redis-cache backed sliding-window store of the rate limiter (LLD §14.1). */
  readonly rateLimitStore: RedisRateLimitStore;
}

export interface ComposedTenantApi {
  readonly deps: TenantApiDeps;
  close(): Promise<void>;
}

const noopLogger: TenantApiLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

/** Purposes of the Class A fields the notification module stores (CONF-IMPL candidate: names derived). */
const NOTIFY_PURPOSE: Record<string, string> = {
  VARIABLES: 'notification.variables',
  REPLY_TO: 'notification.reply_to',
  PUSH_ENDPOINT: 'notification.push_endpoint',
  PUSH_KEYS: 'notification.push_keys',
};

/** Resolves when the ioredis connection is ready; rejects after `ms`. */
function untilReady(r: Redis, ms: number): Promise<void> {
  if (r.status === 'ready') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      r.off('ready', onReady);
      reject(new Error('redis subscriber not ready in time'));
    }, ms);
    const onReady = (): void => {
      clearTimeout(timer);
      resolve();
    };
    r.once('ready', onReady);
  });
}

export function composeTenantApi(
  s: TenantApiSettings,
  shared: SharedPlatformResources,
  platformDeps: PlatformDeps,
  opts: { readonly logger?: TenantApiLogger } = {},
): ComposedTenantApi {
  const log = opts.logger ?? noopLogger;
  const { platformRo, controlRw, redisControl, enqueue, crypto, secrets } = shared;

  const tenancy = createPrismaTenantTx({
    connectionString: s.databaseUrl,
    onAfterCommitError: (e) => log.error({ err: String(e) }, 'after-commit hook failed'),
  });
  const tenantTx = tenancy.tenantTx as never;
  const redisCache = new Redis(s.redisCacheUrl, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  const redisQueue = new Redis(s.redisQueueUrl);
  const redisSub = redisControl.duplicate();
  for (const r of [redisCache, redisQueue, redisSub]) r.on('error', () => undefined);

  // --- audit / outbox -----------------------------------------------------------------------------------
  const audit = new AuditFacade({
    stateHasher: new AuditBStateHasher(secrets),
    ipCipher: new KekBClientIpCipher(crypto),
    tenantTx,
  });
  const outbox = new OutboxFacade({
    workSignal: new RedisWorkSignal(redisQueue),
    onSignalError: (e) => log.warn({ err: String(e) }, 'outbox work signal failed'),
  });

  // --- identity provider + verifier --------------------------------------------------------------------
  let idp: IdentityProviderPort;
  if (s.idpMode === 'local') {
    idp = new LocalIdentityProvider({
      issuer: s.tenantIssuer,
      audience: s.tenantAudience,
      ...(s.localIdpPrivateKeyPem
        ? { privateKeyPem: s.localIdpPrivateKeyPem.replace(/\\n/g, '\n') }
        : {}),
    });
  } else {
    idp = new OidcIdentityProvider({
      issuer: s.tenantIssuer,
      clientId: s.oidcClientId as string,
      ...(s.oidcClientSecret ? { clientSecret: s.oidcClientSecret } : {}),
      fetch,
      allowInsecureHttp: s.emsEnv !== 'production' && s.tenantIssuer.startsWith('http://'),
      management:
        s.idpManagementUrl && s.idpManagementToken
          ? new HttpIdpManagement({
              vendor: 'dev-idp',
              baseUrl: s.idpManagementUrl,
              bearerToken: s.idpManagementToken,
            })
          : UnsupportedIdpManagement('oidc'),
    });
  }
  const tenantVerifier = new OidcTokenVerifier({
    tenant: {
      issuer: s.tenantIssuer,
      audience: s.tenantAudience,
      jwks: { fetch: () => idp.jwks() },
    },
  });

  // --- authz --------------------------------------------------------------------------------------------
  const authz = createAuthzModule({
    tenantTx,
    versions: new RedisAuthzVersionStore(redisCache),
    audit: audit as never,
    outbox: outbox as never,
    principal: requestPrincipalAccessor,
    onVersionStoreError: (e) => log.warn({ err: String(e) }, 'authz version store unavailable'),
  });

  // --- control-plane TenantGuard -----------------------------------------------------------------------
  const statusResolver = new TenantStatusResolver({
    cache: new RedisControlStatusStore(redisControl),
    source: new PlatformRoStatusSource(platformRo),
  });
  // redisSub inherits enableOfflineQueue=false from redisControl, so SUBSCRIBE issued before the socket is
  // ready is rejected ("Stream isn't writeable"): wait for 'ready' first or the kill-switch silently degrades to TTL.
  const innerSubscriber = new RedisControlStatusSubscriber(redisSub);
  const killSwitch = bindKillSwitch(
    {
      subscribe: async (onChange) => {
        await untilReady(redisSub, 10_000);
        return innerSubscriber.subscribe(onChange);
      },
    },
    statusResolver,
  ).catch((e: unknown) => {
    log.warn({ err: String(e) }, 'kill-switch subscription failed; status TTL bounds staleness');
    return async () => undefined;
  });
  const tenantGuard = new TenantGuard({
    resolver: statusResolver,
    source: new PlatformRoStatusSource(platformRo),
    roles: authz.facade,
  });

  // --- entitlements / flags / quotas / config -----------------------------------------------------------
  const entitlements = createEntitlementFacade({ redisControl, platformRoPool: platformRo });
  const flags = createFeatureFlagFacade(platformRo);
  const quotas = createQuotaService({
    tenantTx,
    outbox: outbox as never,
    redisControl,
    platformRoPool: platformRo,
  });
  const configService = createConfigService({
    registry: new ConfigRegistry(),
    tenantTx,
    entitlements,
    outbox: outbox as never,
    audit: audit as never,
    redisControl,
    redisCache,
    newId: uuidv7,
    onCacheError: (e) => log.warn({ err: String(e) }, 'config cache unavailable'),
  });
  const customFields = createCustomFieldService({
    tenantTx,
    outbox: outbox as never,
    audit: audit as never,
    newId: uuidv7,
  });

  // --- identity -----------------------------------------------------------------------------------------
  const identityDeps: IdentityDeps = {
    tenantTx,
    persons: new PersonStore({
      crypto: crypto as never,
      blind: new TenantSecretBlindIndexer(secrets),
    }),
    audit: audit as never,
    outbox: outbox as never,
    roles: new SqlRoleAssignments(),
    idp,
    credentials: new PgCredentialStore(controlRw),
    inviteRedirectUri: s.redirectUris[0] ?? '',
    onBackgroundError: (what, e) =>
      log.warn({ what, err: String(e) }, 'identity background task failed'),
  };
  const users = new UserAdminService(identityDeps);
  const features = new FlagFeatureGate(flags);
  const sessions = new SessionService(identityDeps, {
    verifier: tenantVerifier,
    users,
    redirectUriAllowlist: s.redirectUris,
    // Sign-in gate (capability class AUTH): the tenant status must permit SIGN_IN_READ.
    assertTenantAllowsLogin: async (ctx) => {
      // The USER context is required: ADMINS_ONLY (OFFBOARDING) admits TENANT_ADMIN via hasSystemRole (LLD F-07),
      // which is false for any non-USER actor.
      await tenantGuard.check(ctx, { capability: 'SIGN_IN_READ', access: 'read' });
    },
  });

  const allowed = async (ctx: TenantContext, permission: string): Promise<boolean> => {
    try {
      return (await authz.facade.check(ctx, permission, { scopeAttributes: {} })).allowed;
    } catch {
      return false; // fail closed
    }
  };
  const identity: IdentityApiDeps = {
    sessions,
    users,
    scim: new ScimService(identityDeps, { features }),
    scimTokens: new ScimCredentialService(identityDeps, features),
    sso: new SsoService(identityDeps, new SsrfSafeSamlEgress(), new SqlSsoConfigStore()),
    webhooks: new WebhookService(
      identityDeps,
      new HmacWebhookVerifier(() => s.webhookSecrets),
      new RedisDedupeStore(redisCache),
    ),
    audit: audit as never,
    async guard(p: RequestPrincipal, kind) {
      await tenantGuard.check(p.ctx, {
        capability: kind === 'R' ? 'SIGN_IN_READ' : 'WRITE',
        access: kind === 'R' ? 'read' : 'write',
      });
    },
    async authorize(p: RequestPrincipal, permission, o) {
      const d = await authz.facade.check(p.ctx, permission, { scopeAttributes: {} });
      if (!d.allowed) throw new ProblemError('AUTHZ_FORBIDDEN');
      if (o?.stepUp || d.stepUpRequired) {
        const fresh =
          Math.floor(Date.now() / 1000) - p.authTime <= STEP_UP_MAX_AGE_SECONDS &&
          p.amr.includes('mfa');
        if (!fresh) throw new ProblemError('AUTH_STEP_UP_REQUIRED');
      }
    },
    canReadClassA: (p: RequestPrincipal) => allowed(p.ctx, 'data.class_a.read'),
    async meExtras(p: RequestPrincipal) {
      const status = await statusResolver.resolve(p.ctx.tenantId, 'read');
      const modules = await entitlements.listModules(p.ctx.tenantId).catch(() => []);
      const catalog = await authz.facade.permissionCatalog(p.ctx).catch(() => new Map());
      const permissions: string[] = [];
      for (const key of catalog.keys()) if (await allowed(p.ctx, key)) permissions.push(key);
      return {
        tenant: {
          id: p.ctx.tenantId,
          status: status.snapshot?.status ?? 'UNKNOWN',
          capabilities: null,
        },
        permissions,
        entitlements: modules.filter((m) => m.enabled).map((m) => m.code),
      };
    },
    newCorrelationId: uuidv7,
  };

  // --- org ----------------------------------------------------------------------------------------------
  const org = new OrgFacade({
    tenantTx,
    customFieldValidator: new ConfigOrgCustomFieldValidator(customFields),
    audit: audit as never,
    outbox: outbox as never,
    addressCipher: {
      encrypt: (tenantId, plaintext) =>
        crypto.encryptField(
          systemCryptoContext(tenantId, 'org'),
          'A',
          'org.location.address',
          Buffer.from(plaintext),
        ),
      decrypt: (tenantId, ciphertext) =>
        crypto.decryptField(
          systemCryptoContext(tenantId, 'org'),
          'A',
          'org.location.address',
          ciphertext,
        ),
    },
  });

  // --- storage ------------------------------------------------------------------------------------------
  const credentials = new ConfiguredStorageCredentialResolver(
    s.storageCredentialsJson,
    s.storageLocalCredentials,
  );
  const router = new StorageRouterService(
    new PlatformRoStorageConfigSource(platformRo),
    credentials,
    s3ProviderFactory,
  );
  const storageServices = buildStorageServices({
    tenantTx,
    router,
    outbox: outbox as never,
    audit: audit as never,
    enqueue: enqueue as never,
    cipher: new FieldCryptoObjectCipher(crypto as never),
    quota: {
      // `storage_gb` limit (decimal GB) -> bytes; no limit set => null (the upload service denies per D-02).
      async limitBytes(tenantId) {
        const limit = await quotas.limitOf(tenantId, 'storage_gb');
        return limit === null ? null : Math.floor(Number(limit) * 1024 ** 3);
      },
    },
    authorizer: createObjectAccessAuthorizer({
      has: (ctx, permission) => allowed(ctx, permission),
    }),
  });
  const storage: StorageApiDeps = {
    services: storageServices,
    principal: requestPrincipalAccessor,
    permissions: { has: (ctx, permission) => allowed(ctx, permission) },
    lookupPurpose: (ctx, code) => lookupPurpose(tenantTx, ctx, code),
    async assertModuleEntitled(ctx, ownerModule) {
      // D-01: a module code in ref.modules is entitlement-gated; tenant-core areas (not codes) carry no gate.
      const modules = await entitlements.listModules(ctx.tenantId).catch(() => null);
      if (modules === null) throw new ProblemError('ENTITLEMENT_MODULE_DISABLED'); // fail closed
      const m = modules.find((x) => x.code === ownerModule);
      if (m && !m.enabled) throw new ProblemError('ENTITLEMENT_MODULE_DISABLED');
    },
  };
  const storagePlatform: StoragePlatformDeps = {
    verifier: platformDeps.verifier,
    directory: platformDeps.directory,
    providers: new StorageProviderAdminService({
      catalog: new PlatformRoProbeProviderCatalog(platformRo),
      credentials,
      store: new ControlRwProbeResultStore(controlRw),
    }),
  };

  // --- notification -------------------------------------------------------------------------------------
  const notifyCrypto: NotificationCrypto = {
    decryptVariables: async (tenantId, ciphertext) =>
      crypto.decryptField(
        systemCryptoContext(tenantId, 'notification'),
        'A',
        NOTIFY_PURPOSE['VARIABLES']!,
        Buffer.from(ciphertext),
      ),
    encryptField: async (tenantId, kind, plaintext) =>
      crypto.encryptField(
        systemCryptoContext(tenantId, 'notification'),
        'A',
        NOTIFY_PURPOSE[kind]!,
        Buffer.from(plaintext),
      ),
    decryptField: async (tenantId, kind, ciphertext) =>
      crypto.decryptField(
        systemCryptoContext(tenantId, 'notification'),
        'A',
        NOTIFY_PURPOSE[kind]!,
        Buffer.from(ciphertext),
      ),
  };
  const notification: NotificationApiDeps = {
    authz: { guard: authz.guard as never, facade: authz.facade },
    principal: requestPrincipalAccessor,
    templates: new NotificationTemplateService({ tenantTx, audit: audit as never }),
    channels: new NotificationChannelService({
      tenantTx,
      audit: audit as never,
      crypto: notifyCrypto,
    }),
    queries: new NotificationQueryService({ tenantTx, crypto: notifyCrypto }),
  };
  // Producer side (`NotificationFacade.request`, used by the workflow `notify` node). Dispatch runs in the worker.
  const notificationFacade = new NotificationFacade({
    cipher: {
      encryptVariables: async (tenantId, plaintext) =>
        crypto.encryptField(
          systemCryptoContext(tenantId, 'notification'),
          'A',
          NOTIFY_PURPOSE['VARIABLES']!,
          Buffer.from(plaintext),
        ),
    },
    // [CONF-IMPL candidate] no approved source for a tenant default locale in R0: fall through to `en`.
    tenantLocale: { defaultLocale: async () => null },
  });

  // --- workflow -----------------------------------------------------------------------------------------
  const conditions = new SandboxedConditionEvaluator();
  const actions = new InProcessWorkflowActionRegistry();
  const directory = new SqlApproverDirectory();
  const runtime = new WorkflowRuntime({
    events: outbox as never,
    conditions,
    actions,
    directory,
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
          jobName: 'workflow.timer.fire',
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
  const workflow: WorkflowApiDeps = {
    authz: { guard: authz.guard as never, facade: authz.facade },
    principal: requestPrincipalAccessor,
    tenantTx,
    definitions: new WorkflowDefinitionService({ conditions, actions }),
    queries: new WorkflowQueryService(),
    runtime,
    delegations: new DelegationService(directory),
    conditions,
    audit: audit as never,
    entitlements,
  };

  // --- remaining controller deps ------------------------------------------------------------------------
  const authzApi: AuthzApiDeps = { module: authz, principal: requestPrincipalAccessor };
  const orgApi: OrgApiDeps = {
    org,
    authz: authz.facade,
    guard: authz.guard,
    principal: requestPrincipalAccessor,
  };
  const configAdmin: ConfigAdminApiDeps = {
    entitlements: new EntitlementsView(entitlements, quotas),
    config: configService,
    customFields,
    guard: authz.guard,
    principal: requestPrincipalAccessor,
  };

  // --- pipeline -----------------------------------------------------------------------------------------
  const idempotencyStore = createPgIdempotencyStore(tenancy.tenantTx as never);
  const pipeline: PipelineInterceptorDeps = {
    entitlementGuard: new EntitlementGuard({
      entitlements,
      tenantIdOf: (context: never) =>
        requestPrincipalAccessor.contextOf(
          (context as { switchToHttp(): { getRequest(): unknown } }).switchToHttp().getRequest(),
        )?.tenantId,
    }),
    idempotencyFor: (url) =>
      new IdempotencyService({
        store: idempotencyStore,
        crypto: {
          encryptField: (ctx, cls, purpose, plaintext) =>
            crypto.encryptField(ctx as TenantContext, cls as 'A', purpose, plaintext),
          decryptField: (ctx, cls, purpose, ciphertext) =>
            crypto.decryptField(ctx as TenantContext, cls as 'A', purpose, ciphertext),
        },
        cryptoCtx: (scope) => scope.context,
        // OPEN (idempotency.ts): purpose and hashed headers must be supplied; derived values, CONF candidate.
        responsePurpose: 'idempotency.response',
        hashedHeaders: ['content-type'],
        renderProblem: renderProblemResponse(url, (err, code) =>
          log.error({ err, problem: { code } }, 'request failed'),
        ),
        requestTimeoutMs: s.requestTimeoutMs,
      }),
  };

  const auditApi: AuditApiDeps = {
    verification: new VerificationService({
      store: new RedisVerificationStore(redisCache),
      enqueuer: new EnqueueVerificationJob(enqueue),
      audit,
    }),
    query: new AuditQueryService({
      tenantTx: tenantTx as never,
      audit,
      ipReader: new KekBClientIpCipher(crypto),
    }),
    authz: authz.facade,
    guard: authz.guard as never,
    principal: requestPrincipalAccessor,
  };

  return {
    deps: {
      identity,
      authz: authzApi,
      org: orgApi,
      configAdmin,
      workflow,
      notification,
      storage,
      storagePlatform,
      audit: auditApi,
      pipeline,
      auth: {
        sessions,
        guard: tenantGuard,
        newCorrelationId: uuidv7,
      },
      rateLimitStore: new RedisRateLimitStore(redisCache),
    },
    async close() {
      await (await killSwitch)().catch(() => undefined);
      redisSub.disconnect();
      redisCache.disconnect();
      redisQueue.disconnect();
      await tenancy.close();
    },
  };
}
