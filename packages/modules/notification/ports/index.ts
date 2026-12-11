// Ports of the notification module (R0 LLD §5.4.11, §11.2).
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
