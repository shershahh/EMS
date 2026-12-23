// Crypto ports (R0 LLD §4.4: application → ports → infrastructure).
import type { TenantKeyClass } from '../domain/encryption-context.js';

/** KMS key ARNs of one tenant's class KEK (§5.4.9.1 steps 1 and 3). */
export interface TenantKekSet {
  /** ARN of the `ACTIVE` row, or `null` when the tenant has none (not provisioned). */
  readonly active: string | null;
  /** ARNs of the `ACTIVE` and `DECRYPT_ONLY` rows: the only keys a decrypt may use. */
  readonly decryptable: readonly string[];
}

/**
 * `control.tenant_keys` read through `platform_ro` (§5.1 ownership: crypto module reads its key
 * inventory). Throws when the database cannot be reached.
 */
export interface TenantKeySource {
  kekSet(tenantId: string, cls: TenantKeyClass): Promise<TenantKekSet>;
}

/**
 * The platform Class C key `alias/ems/{env}/platform/class-c` (§5.4.9, CONF-R0-09), resolved to its
 * key ARN (an ESDK strict keyring needs key ARNs, not aliases, to decrypt).
 */
export interface ClassCKeyResolver {
  arn(): Promise<string>;
}

export interface WrappedKey {
  readonly version: number;
  /** ESDK message of the 32-byte secret under the class KEK. */
  readonly wrapped: Buffer;
}

/** ACTIVE HMAC-A / HMAC-B / AUDIT-B rows of `control.tenant_keys` (§5.4.9, DB-018). */
export interface WrappedKeySource {
  activeWrapped(
    tenantId: string,
    purpose: 'HMAC_A' | 'HMAC_B' | 'AUDIT_B',
  ): Promise<WrappedKey | null>;
}
