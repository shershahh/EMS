// Tenant secrets HMAC-A / HMAC-B / AUDIT-B (R0 LLD §5.4.9, §5.4.9.1): 32-byte secrets stored in
// `control.tenant_keys.wrapped_material` as an ESDK message under the class KEK (HMAC-A under KEK-A;
// HMAC-B and AUDIT-B under KEK-B). The plaintext secret never leaves this module: callers get MACs.
// [SPECIFIED] 32 bytes, wrap with the class KEK, ACTIVE row, secrets cached ≤ 300 s (§5.4.9.1 "key rows
//   cached ≤ 300 s"). [DERIVED, CONF-IMPL-R0-15] the secret is 32 CSPRNG bytes wrapped through the same
//   ESDK path as field encryption (the LLD's `GenerateDataKey` wording yields the same 32 bytes under the
//   same KEK); the wrap's purpose is `tenant_keys.<purpose lower-case>`, binding each wrapped secret to
//   its role so an HMAC-B message cannot be replayed as the AUDIT-B key; a tenant with no ACTIVE row
//   fails closed (never an all-zero or default key).
import { createHmac, randomBytes } from 'node:crypto';

import { tenantContext, uuidv7, type TenantContext } from '@ems/kernel';

import type { TenantKeyClass } from '../domain/encryption-context.js';
import type { WrappedKeySource } from '../ports/index.js';
import { CryptoError, KEY_ROW_CACHE_MS, type CryptoFieldFacade } from './crypto-service.js';

export const TENANT_SECRET_PURPOSES = ['HMAC_A', 'HMAC_B', 'AUDIT_B'] as const;
export type TenantSecretPurpose = (typeof TENANT_SECRET_PURPOSES)[number];

const classOf = (p: TenantSecretPurpose): TenantKeyClass => (p === 'HMAC_A' ? 'A' : 'B');
export const wrapPurpose = (p: TenantSecretPurpose): string => `tenant_keys.${p.toLowerCase()}`;

/** Context for system-initiated crypto (key operations, audit staging) that has no user request. */
export function systemCryptoContext(tenantId: string, actorId: string): TenantContext {
  return tenantContext({
    tenantId,
    actor: { type: 'SYSTEM', id: actorId },
    source: 'SCHEDULER',
    correlationId: uuidv7(),
    requestId: uuidv7(),
  });
}

export interface TenantSecretKeysOptions {
  readonly crypto: CryptoFieldFacade;
  readonly source: WrappedKeySource;
  readonly now?: () => number;
  readonly cacheCapacity?: number;
}

export class TenantSecretKeys {
  private readonly cache = new Map<
    string,
    { secret: Buffer; version: number; expiresAt: number }
  >();
  private readonly now: () => number;
  private readonly capacity: number;

  constructor(private readonly opts: TenantSecretKeysOptions) {
    this.now = opts.now ?? Date.now;
    this.capacity = opts.cacheCapacity ?? 1_000;
  }

  /** HMAC-SHA256 under the tenant's ACTIVE secret of `purpose`. */
  async hmac(tenantId: string, purpose: TenantSecretPurpose, data: Uint8Array): Promise<Buffer> {
    const { secret } = await this.load(tenantId, purpose);
    return createHmac('sha256', secret).update(data).digest();
  }

  /**
   * HMAC-SHA256 under the tenant's ACTIVE secret of `purpose`, together with that secret's version, read from
   * the same cache entry (so the MAC and the version can never come from different rotations). Used by the
   * HMAC-A blind index, which stores the version beside the index (`bidx_key_version`).
   */
  async hmacWithVersion(
    tenantId: string,
    purpose: TenantSecretPurpose,
    data: Uint8Array,
  ): Promise<{ readonly mac: Buffer; readonly keyVersion: number }> {
    const { secret, version } = await this.load(tenantId, purpose);
    return { mac: createHmac('sha256', secret).update(data).digest(), keyVersion: version };
  }

  /** Version of the tenant's ACTIVE secret of `purpose` (same cache entry as `hmac`; fails closed when none). */
  async activeVersion(tenantId: string, purpose: TenantSecretPurpose): Promise<number> {
    return (await this.load(tenantId, purpose)).version;
  }

  /**
   * PV-02 core: a fresh 32-byte secret wrapped under the class KEK. The caller (provisioning saga)
   * inserts the row `(tenant, purpose, version, kms_key_arn = wrapping KEK, wrapped_material)`.
   */
  async wrapNewSecret(tenantId: string, purpose: TenantSecretPurpose): Promise<Buffer> {
    const secret = randomBytes(32);
    try {
      return await this.opts.crypto.encryptField(
        systemCryptoContext(tenantId, 'provisioning'),
        classOf(purpose),
        wrapPurpose(purpose),
        secret,
      );
    } finally {
      secret.fill(0);
    }
  }

  evictTenant(tenantId: string): void {
    for (const k of [...this.cache.keys()]) if (k.startsWith(`${tenantId}|`)) this.cache.delete(k);
  }

  private async load(tenantId: string, purpose: TenantSecretPurpose) {
    const key = `${tenantId}|${purpose}`;
    const t = this.now();
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > t) return hit;
    const row = await this.opts.source.activeWrapped(tenantId, purpose);
    if (!row) throw new CryptoError('KEY_NOT_PROVISIONED');
    const secret = await this.opts.crypto.decryptField(
      systemCryptoContext(tenantId, 'tenant-secrets'),
      classOf(purpose),
      wrapPurpose(purpose),
      row.wrapped,
    );
    if (secret.length !== 32) {
      secret.fill(0);
      throw new CryptoError('DECRYPT_FAILED');
    }
    const value = { secret, version: row.version, expiresAt: t + KEY_ROW_CACHE_MS };
    this.cache.delete(key);
    this.cache.set(key, value);
    while (this.cache.size > this.capacity)
      this.cache.delete(this.cache.keys().next().value as string);
    return value;
  }
}
