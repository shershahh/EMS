// Runtime configuration for the api deployable, read once from the environment at start-up.
// Validation errors name the variable, never its value (DATABASE_URL carries a credential).
import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const schema = z.object({
  EMS_ENV: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,31}$/)
    .default('local'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'must be a postgres:// URL'),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  READINESS_TIMEOUT_MS: z.coerce.number().int().min(100).max(10_000).default(2000),

  // Platform-operator API (R0 LLD §7.1 API-056..060, 069). All-or-nothing: see `platformSettings`.
  /** Platform-realm OIDC issuer / audience / JWKS endpoint (CONF-IMPL-R0-17; vendor-neutral, OPEN-R0-02). */
  PLATFORM_OIDC_ISSUER: z.string().min(1).optional(),
  PLATFORM_OIDC_AUDIENCE: z.string().min(1).optional(),
  PLATFORM_OIDC_JWKS_URL: z.url({ protocol: /^https?$/ }).optional(),
  PLATFORM_RO_DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, 'must be a postgres:// URL')
    .optional(),
  CONTROL_RW_DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, 'must be a postgres:// URL')
    .optional(),
  REDIS_QUEUE_URL: z
    .string()
    .regex(/^rediss?:\/\//, 'must be a redis:// URL')
    .optional(),
  REDIS_CONTROL_URL: z
    .string()
    .regex(/^rediss?:\/\//, 'must be a redis:// URL')
    .optional(),
  /** Secret-store-injected JSON `{"active":"k1","keys":{"k1":"<base64>"}}` (D-3, CONF-IMPL-R0-11). */
  JOB_ENVELOPE_KEYRING_JSON: z.string().min(1).optional(),
  /** Runtime KMS region (§5.4.9.1: runtime uses the ap-south-1 primary). */
  KMS_REGION: z.string().min(1).default('ap-south-1'),
  /** LocalStack / test only; unset in AWS (IAM role credentials). */
  KMS_ENDPOINT: z.url().optional(),
  /** KMS cost telemetry inputs (API-066): commercial data, never defaulted; unset => 'price not configured'. */
  KMS_KEY_MONTHLY_PRICE: z.coerce.number().nonnegative().optional(),
  KMS_REQUEST_PRICE: z.coerce.number().nonnegative().optional(),
  KMS_PRICE_CURRENCY: z.string().min(3).max(3).optional(),
  KMS_KEY_QUOTA: z.coerce.number().int().positive().optional(),

  // Tenant API (P10). Same all-or-nothing gate as the platform API: served only when PLATFORM_REQUIRED is set,
  // so the stack starts without AWS using the defaults below (local IdP, capture e-mail, LocalStack storage).
  /** redis-cache (authz version, config rows, webhook dedupe). Defaults to REDIS_CONTROL_URL (CONF-IMPL candidate). */
  REDIS_CACHE_URL: z
    .string()
    .regex(/^rediss?:\/\//, 'must be a redis:// URL')
    .optional(),
  /** `local` = deterministic in-process IdP (dev/test, no vendor, D-06); `oidc` = generic OIDC adapter. */
  IDP_MODE: z.enum(['local', 'oidc']).default('local'),
  /** Tenant-realm issuer / audience. `oidc` mode requires the issuer + client id. */
  TENANT_OIDC_ISSUER: z.string().min(1).optional(),
  TENANT_OIDC_AUDIENCE: z.string().min(1).default('ems-api'),
  /** Dev/test only (IDP_MODE=local): shared PKCS8 EC P-256 PEM so API and worker agree on the signing key. */
  LOCAL_IDP_PRIVATE_KEY_PEM: z.string().min(1).optional(),
  TENANT_OIDC_CLIENT_ID: z.string().min(1).optional(),
  TENANT_OIDC_CLIENT_SECRET: z.string().min(1).optional(),
  /** Dev IdP management API (apps/dev-idp, BACKLOG-IDP-VENDOR-01 replaces it): both or neither. */
  DEV_IDP_MANAGEMENT_URL: z.url({ protocol: /^https?$/ }).optional(),
  DEV_IDP_MANAGEMENT_TOKEN: z.string().min(1).optional(),
  /** Comma-separated exact-match OIDC redirect URIs (API-001) and the invite landing URI. */
  AUTH_REDIRECT_URIS: z.string().min(1).default('http://localhost:5173/auth/callback'),
  /** Secrets (comma-separated, rotation = several) of the IdP webhook HMAC (API-055). Unset = webhook refuses. */
  IDP_WEBHOOK_SECRETS: z.string().min(1).optional(),
  /** Secret-store-injected `{ "<credentials_ref>": {accessKeyId, secretAccessKey} }` (D-3, OPEN-R0-03). */
  STORAGE_CREDENTIALS_JSON: z.string().min(1).optional(),
  /** Fallback credentials for any ref when STORAGE_CREDENTIALS_JSON is unset: LocalStack/MinIO only. */
  STORAGE_LOCAL_ACCESS_KEY_ID: z.string().min(1).optional(),
  STORAGE_LOCAL_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  /** Request timeout used for the idempotency lease (LLD §8.3: lease = request timeout + 5 s). */
  REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
});

export type ApiConfig = z.infer<typeof schema>;

/** The platform-API settings once `loadConfig` has proven the set complete. */
export interface PlatformSettings {
  readonly emsEnv: string;
  readonly issuer: string;
  readonly audience: string;
  readonly jwksUrl: string;
  readonly platformRoDatabaseUrl: string;
  readonly controlRwDatabaseUrl: string;
  readonly redisQueueUrl: string;
  readonly redisControlUrl: string;
  readonly envelopeKeyringJson: string;
  readonly kmsRegion: string;
  readonly kmsEndpoint?: string;
  readonly kmsPrice: {
    readonly keyMonthlyPrice?: number;
    readonly requestPrice?: number;
    readonly currency?: string;
  };
  readonly kmsKeyQuota: number | null;
}

const PLATFORM_REQUIRED = [
  'PLATFORM_OIDC_ISSUER',
  'PLATFORM_OIDC_AUDIENCE',
  'PLATFORM_OIDC_JWKS_URL',
  'PLATFORM_RO_DATABASE_URL',
  'CONTROL_RW_DATABASE_URL',
  'REDIS_QUEUE_URL',
  'REDIS_CONTROL_URL',
  'JOB_ENVELOPE_KEYRING_JSON',
] as const;

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Fail-closed decision: the platform-operator API is served only when EVERY required platform variable
 * is set. None set => the routes are not registered (explicitly: `undefined`, the caller logs it).
 * Some set => `loadConfig` already refused to start. There is never a half-configured platform API.
 */
export function platformSettings(config: ApiConfig): PlatformSettings | undefined {
  if (PLATFORM_REQUIRED.every((k) => config[k] === undefined)) return undefined;
  return {
    emsEnv: config.EMS_ENV,
    issuer: config.PLATFORM_OIDC_ISSUER as string,
    audience: config.PLATFORM_OIDC_AUDIENCE as string,
    jwksUrl: config.PLATFORM_OIDC_JWKS_URL as string,
    platformRoDatabaseUrl: config.PLATFORM_RO_DATABASE_URL as string,
    controlRwDatabaseUrl: config.CONTROL_RW_DATABASE_URL as string,
    redisQueueUrl: config.REDIS_QUEUE_URL as string,
    redisControlUrl: config.REDIS_CONTROL_URL as string,
    envelopeKeyringJson: config.JOB_ENVELOPE_KEYRING_JSON as string,
    kmsRegion: config.KMS_REGION,
    ...(config.KMS_ENDPOINT === undefined ? {} : { kmsEndpoint: config.KMS_ENDPOINT }),
    kmsPrice: {
      ...(config.KMS_KEY_MONTHLY_PRICE === undefined
        ? {}
        : { keyMonthlyPrice: config.KMS_KEY_MONTHLY_PRICE }),
      ...(config.KMS_REQUEST_PRICE === undefined ? {} : { requestPrice: config.KMS_REQUEST_PRICE }),
      ...(config.KMS_PRICE_CURRENCY === undefined ? {} : { currency: config.KMS_PRICE_CURRENCY }),
    },
    kmsKeyQuota: config.KMS_KEY_QUOTA ?? null,
  };
}

/** Settings of the tenant-facing API (identity, authz, pipeline, org/config/storage/workflow/notification). */
export interface TenantApiSettings extends PlatformSettings {
  readonly databaseUrl: string;
  readonly redisCacheUrl: string;
  readonly idpMode: 'local' | 'oidc';
  readonly tenantIssuer: string;
  readonly tenantAudience: string;
  readonly localIdpPrivateKeyPem: string | undefined;
  readonly oidcClientId?: string;
  readonly oidcClientSecret?: string;
  readonly idpManagementUrl?: string;
  readonly idpManagementToken?: string;
  readonly redirectUris: readonly string[];
  readonly webhookSecrets: readonly string[];
  readonly storageCredentialsJson?: string;
  readonly storageLocalCredentials?: {
    readonly accessKeyId: string;
    readonly secretAccessKey: string;
  };
  readonly requestTimeoutMs: number;
}

/** Tenant-API settings, or `undefined` exactly when `platformSettings` is (same all-or-nothing gate). */
export function tenantSettings(config: ApiConfig): TenantApiSettings | undefined {
  const platform = platformSettings(config);
  if (!platform) return undefined;
  const local = config.IDP_MODE === 'local';
  const issuer = config.TENANT_OIDC_ISSUER ?? (local ? 'http://localhost/ems-local' : undefined);
  if (issuer === undefined)
    throw new ConfigError(
      'Invalid api configuration — TENANT_OIDC_ISSUER: required when IDP_MODE=oidc',
    );
  if (!local && config.TENANT_OIDC_CLIENT_ID === undefined)
    throw new ConfigError(
      'Invalid api configuration — TENANT_OIDC_CLIENT_ID: required when IDP_MODE=oidc',
    );
  return {
    ...platform,
    databaseUrl: config.DATABASE_URL,
    redisCacheUrl: config.REDIS_CACHE_URL ?? platform.redisControlUrl,
    idpMode: config.IDP_MODE,
    tenantIssuer: issuer,
    tenantAudience: config.TENANT_OIDC_AUDIENCE,
    localIdpPrivateKeyPem: config.LOCAL_IDP_PRIVATE_KEY_PEM,
    ...(config.TENANT_OIDC_CLIENT_ID === undefined
      ? {}
      : { oidcClientId: config.TENANT_OIDC_CLIENT_ID }),
    ...(config.TENANT_OIDC_CLIENT_SECRET === undefined
      ? {}
      : { oidcClientSecret: config.TENANT_OIDC_CLIENT_SECRET }),
    ...(config.DEV_IDP_MANAGEMENT_URL && config.DEV_IDP_MANAGEMENT_TOKEN
      ? {
          idpManagementUrl: config.DEV_IDP_MANAGEMENT_URL,
          idpManagementToken: config.DEV_IDP_MANAGEMENT_TOKEN,
        }
      : {}),
    redirectUris: config.AUTH_REDIRECT_URIS.split(',')
      .map((s) => s.trim())
      .filter((s) => s !== ''),
    webhookSecrets: (config.IDP_WEBHOOK_SECRETS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== ''),
    ...(config.STORAGE_CREDENTIALS_JSON === undefined
      ? {}
      : { storageCredentialsJson: config.STORAGE_CREDENTIALS_JSON }),
    ...(config.STORAGE_LOCAL_ACCESS_KEY_ID !== undefined &&
    config.STORAGE_LOCAL_SECRET_ACCESS_KEY !== undefined
      ? {
          storageLocalCredentials: {
            accessKeyId: config.STORAGE_LOCAL_ACCESS_KEY_ID,
            secretAccessKey: config.STORAGE_LOCAL_SECRET_ACCESS_KEY,
          },
        }
      : {}),
    requestTimeoutMs: config.REQUEST_TIMEOUT_MS,
  };
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

export function loadConfig(env: Record<string, string | undefined>): ApiConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new ConfigError(`Invalid api configuration — ${problems.join('; ')}`);
  }
  const config = parsed.data;
  const set = PLATFORM_REQUIRED.filter((k) => config[k] !== undefined);
  if (set.length > 0 && set.length < PLATFORM_REQUIRED.length) {
    const missing = PLATFORM_REQUIRED.filter((k) => config[k] === undefined);
    throw new ConfigError(
      `Invalid api configuration — incomplete platform-operator API configuration, missing: ${missing.join(', ')}`,
    );
  }
  // The JWKS endpoint carries signing keys: plain http is accepted only for loopback (local/test).
  const jwks = config.PLATFORM_OIDC_JWKS_URL;
  if (jwks !== undefined) {
    const u = new URL(jwks);
    if (u.protocol !== 'https:' && !LOOPBACK.has(u.hostname))
      throw new ConfigError(
        'Invalid api configuration — PLATFORM_OIDC_JWKS_URL: must be https (http only for loopback)',
      );
  }
  return config;
}
