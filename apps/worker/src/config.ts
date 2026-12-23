// Worker runtime configuration (env, read once). Errors name the variable, never its value.
import { z } from 'zod';

const url = (scheme: RegExp, what: string) => z.string().regex(scheme, `must be a ${what} URL`);

const schema = z.object({
  EMS_ENV: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,31}$/)
    .default('local'),
  DATABASE_URL: url(/^postgres(ql)?:\/\//, 'postgres://'), // app_rw, through PgBouncer
  PLATFORM_RO_DATABASE_URL: url(/^postgres(ql)?:\/\//, 'postgres://'),
  CONTROL_RW_DATABASE_URL: url(/^postgres(ql)?:\/\//, 'postgres://'),
  REDIS_QUEUE_URL: url(/^rediss?:\/\//, 'redis://'),
  REDIS_CONTROL_URL: url(/^rediss?:\/\//, 'redis://'),
  /** Secret-store-injected JSON `{"active":"k1","keys":{"k1":"<base64>"}}` (D-3, CONF-IMPL-R0-11). */
  JOB_ENVELOPE_KEYRING_JSON: z.string().min(1),
  WORKER_ID: z
    .string()
    .min(1)
    .default(`worker-${String(process.pid)}`),
  /** Runtime KMS region (§5.4.9.1: runtime uses the ap-south-1 primary). */
  KMS_REGION: z.string().min(1).default('ap-south-1'),
  /** LocalStack / test only; unset in AWS (IAM role credentials). */
  KMS_ENDPOINT: z.string().url().optional(),
  /** JOB-017 kill-switch probe: UUID of the synthetic probe tenant (redis-control only). Unset => the probe loop is not started. */
  KILLSWITCH_PROBE_TENANT_ID: z.string().uuid().optional(),
  /** JOB-009: tenant id whose storage mapping holds the platform WORM bucket. Needs AUDIT_EXPORT_ENABLED. Unset => platform export is not started. */
  PLATFORM_AUDIT_EXPORT_STORAGE_TENANT_ID: z.string().uuid().optional(),
  /** JOB-008 needs KEK-B, a WORM provider per tenant and its credentials; off until they exist (D-3/D-4). */
  AUDIT_EXPORT_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** COMPLIANCE in production, GOVERNANCE elsewhere (§R-05, OPEN-R0-06). */
  AUDIT_EXPORT_WORM_MODE: z.enum(['COMPLIANCE', 'GOVERNANCE']).default('GOVERNANCE'),
  /** Secret-store-injected `{ "<credentials_ref>": {accessKeyId, secretAccessKey} }` (D-3, OPEN-R0-03). */
  STORAGE_CREDENTIALS_JSON: z.string().min(1).optional(),
  CONCURRENCY: z.coerce.number().int().min(1).max(100).default(20),

  // P10 wiring. Defaults start the stack without AWS: local IdP, capture e-mail, LocalStack storage credentials.
  /** redis-cache (authz version, notification rate limit). Defaults to REDIS_CONTROL_URL (CONF-IMPL candidate). */
  REDIS_CACHE_URL: url(/^rediss?:\/\//, 'redis://').optional(),
  IDP_MODE: z.enum(['local', 'oidc']).default('local'),
  TENANT_OIDC_ISSUER: z.string().min(1).optional(),
  TENANT_OIDC_AUDIENCE: z.string().min(1).default('ems-api'),
  /** Dev/test only (IDP_MODE=local): shared PKCS8 EC P-256 PEM so API and worker agree on the signing key. */
  LOCAL_IDP_PRIVATE_KEY_PEM: z.string().min(1).optional(),
  TENANT_OIDC_CLIENT_ID: z.string().min(1).optional(),
  TENANT_OIDC_CLIENT_SECRET: z.string().min(1).optional(),
  /** Dev IdP management API (apps/dev-idp, BACKLOG-IDP-VENDOR-01 replaces it): both or neither. */
  DEV_IDP_MANAGEMENT_URL: z.url({ protocol: /^https?$/ }).optional(),
  DEV_IDP_MANAGEMENT_TOKEN: z.string().min(1).optional(),
  /** `capture` keeps rendered mail in memory (dev); `smtp` needs the SMTP_* variables. */
  EMAIL_MODE: z.enum(['capture', 'smtp']).default('capture'),
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
  SMTP_SECURITY: z.enum(['implicit', 'starttls', 'none']).default('starttls'),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  SMTP_FROM: z.string().min(3).optional(),
  /** `capture` keeps push messages in memory (dev); `vapid` delivers real Web Push and needs the WEBPUSH_VAPID_* variables (generate: node tools/gen-vapid-keys.mjs). */
  WEBPUSH_MODE: z.enum(['capture', 'vapid']).default('capture'),
  WEBPUSH_VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  WEBPUSH_VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  WEBPUSH_VAPID_SUBJECT: z.string().min(1).optional(),
  WEBPUSH_TTL_SECONDS: z.coerce.number().int().min(0).max(2_419_200).optional(),
  /** Fallback storage credentials for any `credentials_ref` when STORAGE_CREDENTIALS_JSON is unset: LocalStack/MinIO only. */
  STORAGE_LOCAL_ACCESS_KEY_ID: z.string().min(1).optional(),
  STORAGE_LOCAL_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  /** ClamAV clamd endpoint. Unset => the `documents` queue (storage.scan JOB-010, JOB-025) is NOT consumed (fail closed). */
  CLAMAV_HOST: z.string().min(1).optional(),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65_535).default(3310),
  /** Must equal clamd `StreamMaxLength` (no LLD value; CONF-IMPL-R0-S10 candidate). Default 25 MiB. */
  CLAMAV_MAX_STREAM_BYTES: z.coerce.number().int().min(1).default(26_214_400),
  /** Aggregate cadence of the per-tenant schedulers (ms). */
  WORKFLOW_SWEEP_INTERVAL_MS: z.coerce.number().int().min(1000).default(60_000),
  NOTIFICATION_SWEEP_INTERVAL_MS: z.coerce.number().int().min(1000).default(60_000),
});

export type WorkerConfig = z.infer<typeof schema>;
export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

export function loadConfig(env: Record<string, string | undefined>): WorkerConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success)
    throw new ConfigError(
      `Invalid worker configuration — ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  return parsed.data;
}
