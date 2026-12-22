// Small port adapters of the api composition root (R0 LLD §4.3). Each is a few lines over an existing facade or
// Node built-in; the vendor-facing ones (IdP, storage credentials, e-mail) are config-driven in tenant-compose.ts.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

import type { DedupeStore, FeatureGate, SamlMetadataEgress } from '@ems/identity';
import type { StorageCredentialResolver, StorageCredentials } from '@ems/storage';
import type { Redis } from 'ioredis';
import { z } from 'zod';

/** `credentials_ref` -> access keys. A JSON secret-store document wins; the local pair is the dev fallback. */
export class ConfiguredStorageCredentialResolver implements StorageCredentialResolver {
  private readonly docs: Readonly<Record<string, StorageCredentials>>;
  constructor(
    json: string | undefined,
    private readonly localFallback?: { accessKeyId: string; secretAccessKey: string },
  ) {
    if (json === undefined) {
      this.docs = {};
      return;
    }
    const parsed = z
      .record(
        z.string(),
        z.object({
          accessKeyId: z.string().min(1),
          secretAccessKey: z.string().min(1),
          sessionToken: z.string().min(1).optional(),
        }),
      )
      .safeParse(JSON.parse(json));
    if (!parsed.success)
      throw new Error(
        'STORAGE_CREDENTIALS_JSON does not match { ref: {accessKeyId, secretAccessKey} }',
      );
    this.docs = parsed.data as Record<string, StorageCredentials>;
  }
  resolve(ref: string): Promise<StorageCredentials> {
    const c = this.docs[ref] ?? this.localFallback;
    // Names the ref, never a secret.
    return c
      ? Promise.resolve(c as StorageCredentials)
      : Promise.reject(new Error(`no storage credentials for ref ${ref}`));
  }
}

/** API-055 once-only claim: `SET key 1 NX EX ttl` on redis-cache (key already carries provider + event id). */
export class RedisDedupeStore implements DedupeStore {
  constructor(private readonly redis: Pick<Redis, 'set'>) {}
  async claim(key: string, ttlSeconds: number): Promise<boolean> {
    return (await this.redis.set(key, '1', 'EX', ttlSeconds, 'NX')) === 'OK';
  }
}

/** `identity.enterprise_sso` per tenant through the feature-flag facade (D-07 registry). */
export class FlagFeatureGate implements FeatureGate {
  constructor(
    private readonly flags: {
      isEnabled(key: string, ctx?: { tenantId?: string }): Promise<boolean>;
    },
  ) {}
  isEnabled(tenantId: string, flag: string): Promise<boolean> {
    return this.flags.isEnabled(flag, { tenantId });
  }
}

const privateV4 = (a: number[]): boolean =>
  a[0] === 10 ||
  a[0] === 127 ||
  a[0] === 0 ||
  (a[0] === 169 && a[1] === 254) ||
  (a[0] === 172 && a[1]! >= 16 && a[1]! <= 31) ||
  (a[0] === 192 && a[1] === 168) ||
  (a[0] === 100 && a[1]! >= 64 && a[1]! <= 127);

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return privateV4(ip.split('.').map(Number));
  const v6 = ip.toLowerCase();
  if (v6 === '::1' || v6 === '::') return true;
  if (v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80')) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
  return mapped ? privateV4(mapped[1]!.split('.').map(Number)) : false;
}

/**
 * SSRF guard for SAML metadata fetches (API-013): https only, no literal or resolved private/loopback address.
 * [CONF-IMPL candidate] the LLD says "allowed https destination" without a list; this is the smallest derived rule.
 */
export class SsrfSafeSamlEgress implements SamlMetadataEgress {
  async assertAllowed(url: URL): Promise<void> {
    if (url.protocol !== 'https:') throw new Error('SAML metadata must be fetched over https');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const addresses = isIP(host)
      ? [host]
      : (await lookup(host, { all: true })).map((a) => a.address);
    if (addresses.length === 0 || addresses.some(isPrivateAddress))
      throw new Error('SAML metadata host resolves to a non-public address');
  }
}
