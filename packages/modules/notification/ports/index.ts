// Ports of the notification module (R0 LLD §5.4.11, §11.2).
import type { TenantContext } from '@ems/kernel';

import type { Channel } from '../domain/template-renderer.js';

/**
 * The raw-SQL surface of the caller's TenantTx (Prisma interactive transaction client, R0 LLD §5.4.1).
 * `request` runs inside it, so notification rows commit or roll back with the caller's write.
 */
export interface NotificationTx {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<number>;
}

/**
 * Encrypts the request variables at rest (DB-045 `variables_enc`: "ESDK KEK-A"; §11.2 PII). Production
 * binds this to CryptoFacade.encryptField(class A); tests may inject a test cipher.
 */
export interface VariableCipher {
  encryptVariables(tenantId: string, plaintext: Uint8Array): Promise<Uint8Array>;
}

/** §11.2 Preferences: `NotificationPreferencePort` (R0 default: all on; critical ignores preferences). */
export interface NotificationPreferencePort {
  allows(
    tenantId: string,
    userAccountId: string,
    templateKey: string,
    channel: Channel,
  ): Promise<boolean>;
}

/** R0 default preference implementation: every channel on (§11.2). */
export const ALL_ON_PREFERENCES: NotificationPreferencePort = {
  allows: async () => true,
};

/**
 * Tenant default locale (§11.2 Localization: recipient → tenant default → en). The R0 LLD does not
 * name where a tenant default is stored; the production source waits on ConfigFacade (S06-C2, E1–E3).
 * Returning null falls through to `en`.
 */
export interface TenantLocaleSource {
  defaultLocale(tenantId: string): Promise<string | null>;
}

// ---- S11-C2b: dispatcher (JOB-013), cleanup (JOB-014), API-042..044 service layer ------------------

/** The kernel `tenantTx` as the notification module sees it (jobs and services open their own transactions). */
export type NotificationTenantTx = <T>(
  ctx: TenantContext,
  fn: (tx: NotificationTx) => Promise<T>,
) => Promise<T>;

/**
 * `control.capability_matrix` mode of `OUTBOUND_NOTIFY_NONCRITICAL` for the tenant's CURRENT status
 * (R0 LLD §11.2 "applied at dispatch"). `null` = the tenant has no matrix row (unlisted state): the
 * dispatcher treats it as DENY (fail closed). Throws when the status cannot be read; the job then retries.
 */
export interface NotifyCapabilitySource {
  nonCriticalMode(tenantId: string): Promise<string | null>;
}

/** Field kinds the module encrypts/decrypts at rest. `VARIABLES` = DB-045 `variables_enc` (ESDK KEK-A). */
export type NotificationFieldKind = 'REPLY_TO' | 'PUSH_ENDPOINT' | 'PUSH_KEYS';

export interface NotificationCrypto {
  decryptVariables(tenantId: string, ciphertext: Uint8Array): Promise<Uint8Array>;
  encryptField(
    tenantId: string,
    kind: NotificationFieldKind,
    plaintext: Uint8Array,
  ): Promise<Uint8Array>;
  decryptField(
    tenantId: string,
    kind: NotificationFieldKind,
    ciphertext: Uint8Array,
  ): Promise<Uint8Array>;
}

/** Resolves the delivery address of a user account (Class A, held by identity `person_pii`; S07). */
export interface RecipientAddressResolver {
  emailOf(tenantId: string, userAccountId: string): Promise<string | null>;
}

/** Outcome of one provider call. Adapters never throw for provider answers, only return one of these. */
export type SendOutcome =
  | { kind: 'SENT'; provider: string; messageId: string | null }
  | { kind: 'PERMANENT'; reason: string; endpointGone?: boolean }
  | { kind: 'TRANSIENT'; reason: string; retryAfterSeconds?: number };

export interface EmailMessage {
  to: string;
  subject: string;
  /** Rendered body; HTML-escaped by the renderer (EMAIL is HTML). */
  html: string;
  fromName: string | null;
  replyTo: string | null;
  /** Stable per notification row, for providers that deduplicate (at-least-once, JOB-013). */
  idempotencyKey: string;
}

/** §11.2 `EmailPort` (vendor OPEN-R0-03). */
export interface EmailPort {
  send(message: EmailMessage): Promise<SendOutcome>;
}

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** §11.2 `WebPushPort` (VAPID keys in the secret store; vendor/keys OPEN-R0-03). */
export interface WebPushPort {
  send(
    target: PushTarget,
    payload: string,
    opts: { idempotencyKey: string; urgent: boolean },
  ): Promise<SendOutcome>;
}

/** §11.2 per tenant per channel token bucket in redis-cache. `false` = excess; the row stays QUEUED. */
export interface NotificationRateLimiter {
  tryAcquire(tenantId: string, channel: Channel): Promise<boolean>;
}

/** Structural subset of `AuditFacade.record` (@ems/audit); the composition root passes the real facade. */
export interface NotificationAudit {
  record(
    tx: NotificationTx,
    ctx: TenantContext,
    entry: {
      action: string;
      resourceType: string;
      resourceId: string;
      before?: unknown;
      after?: unknown;
      reason?: string;
      sourceChannel: 'WEB' | 'API' | 'SCIM' | 'WEBHOOK' | 'WORKER' | 'CONSOLE';
      clientIp?: string;
      userAgent?: string;
    },
  ): Promise<unknown>;
}
