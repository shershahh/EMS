// CryptoService (R0 LLD §5.4.9, §5.4.9.1; frozen facade signatures §20 "Frozen Module Facades").
//
// [SPECIFIED] ESDK v2 messages, committing suite AES_256_GCM_HKDF_SHA512_COMMIT_KEY_ECDSA_P384; KMS keyring
//   + caching CMM (max age 300 s, max messages 10 000, max bytes 100 MiB); encryption context
//   {ems:tenant, ems:class, ems:purpose}; tenant id from TenantContext only; class → key with no override;
//   decrypt limited to the tenant's ACTIVE / DECRYPT_ONLY KEK ARNs; header context compared with the
//   expected one and the plaintext discarded on mismatch; key rows cached ≤ 300 s; KMS throttled/down →
//   503 CRYPTO_UNAVAILABLE when a new data key is needed (cached data keys keep working ≤ 5 min, §14.3);
//   scheduleClassShred → CRYPTO_SHRED_NOT_AVAILABLE in R0.
// [DERIVED] (recorded in Docs/execution/S05_CRYPTO_ELIGIBILITY.md, CONF-IMPL-R0-07):
//   - multi-Region-aware strict keyring (§5.4.9.1 names an "ESDK multi-Region-aware keyring" for DR; it
//     behaves as the plain strict keyring for the ap-south-1 primary ARN used at runtime);
//   - a tenant without an ACTIVE KEK row, a context / suite mismatch and an undecryptable message fail
//     closed with CryptoError (→ 500 SYSTEM_INTERNAL through the global filter; no catalog code exists);
//   - materials-cache capacity and the CMM / key-row cache bound (DEFAULT_CACHE_CAPACITY) are operational
//     knobs the LLD does not size;
//   - only messages carrying exactly the specified suite are accepted on decrypt.
// Not here (see the eligibility record): blindIndex (normalize() unspecified), PV-01/PV-02, JOB-018/019.
import { AsyncLocalStorage } from 'node:async_hooks';

import {
  AlgorithmSuiteIdentifier,
  buildAwsKmsMrkAwareStrictMultiKeyringNode,
  buildClient,
  CommitmentPolicy,
  getLocalCryptographicMaterialsCache,
  NodeCachingMaterialsManager,
  type KMS,
  type KmsNodeClientSupplier,
  type NodeAlgorithmSuite,
} from '@aws-crypto/client-node';
import { assertTenantContext, ProblemError, type TenantContext } from '@ems/kernel';

import {
  contextMatches,
  encryptionContext,
  type DataClass,
  type TenantKeyClass,
} from '../domain/encryption-context.js';
import { isKmsUnavailable } from '../infrastructure/kms-aws.js';
import type { ClassCKeyResolver, TenantKekSet, TenantKeySource } from '../ports/index.js';

/** §5.4.9 ciphertext format. */
export const ALGORITHM_SUITE =
  AlgorithmSuiteIdentifier.ALG_AES256_GCM_IV12_TAG16_HKDF_SHA512_COMMIT_KEY_ECDSA_P384;

/** §5.4.9 caching CMM limits ("max age 300 s, max messages 10 000, max bytes 100 MiB"). */
export interface DekCacheLimits {
  readonly maxAgeMs: number;
  readonly maxMessagesEncrypted: number;
  readonly maxBytesEncrypted: number;
}

export const DEK_CACHE_LIMITS: DekCacheLimits = Object.freeze({
  maxAgeMs: 300_000,
  maxMessagesEncrypted: 10_000,
  maxBytesEncrypted: 100 * 1024 * 1024,
});

/** §5.4.9.1 step 1: key rows "cached ≤ 300 s". */
export const KEY_ROW_CACHE_MS = 300_000;

/** [DERIVED] operational knob: materials-cache entries and cached CMMs / key sets per process. */
export const DEFAULT_CACHE_CAPACITY = 1_000;

export type CryptoErrorReason =
  | 'KEY_NOT_PROVISIONED'
  | 'DECRYPT_FAILED'
  | 'CONTEXT_MISMATCH'
  | 'ALGORITHM_MISMATCH'
  | 'ENCRYPT_FAILED';

/** Fail-closed crypto failure. The message never contains plaintext, key material or ciphertext. */
export class CryptoError extends Error {
  constructor(
    readonly reason: CryptoErrorReason,
    options?: { cause?: unknown },
  ) {
    super(`crypto operation refused: ${reason}`, options);
    this.name = 'CryptoError';
  }
}

/** Subset of the frozen §20 CryptoFacade implemented in S05-C1. */
export interface CryptoFieldFacade {
  encryptField(
    ctx: TenantContext,
    cls: DataClass,
    purpose: string,
    plaintext: Buffer,
  ): Promise<Buffer>;
  decryptField(
    ctx: TenantContext,
    cls: DataClass,
    purpose: string,
    ciphertext: Buffer,
  ): Promise<Buffer>;
  scheduleClassShred(tenantId: string, cls: TenantKeyClass): Promise<never>;
}

type KmsLike = Pick<KMS, 'encrypt' | 'decrypt' | 'generateDataKey'>;

export interface CryptoServiceOptions {
  readonly keys: TenantKeySource;
  readonly classC: ClassCKeyResolver;
  /** ESDK client provider (region → KMS client), from `kmsClientProvider`. */
  readonly kms: (region: string) => KmsLike;
  /** Overrides for tests that prove the limits are honoured; defaults are the §5.4.9 values. */
  readonly dekCacheLimits?: Partial<DekCacheLimits>;
  readonly cacheCapacity?: number;
  readonly now?: () => number;
}

interface Timed<T> {
  readonly value: T;
  readonly expiresAt: number;
}

export class CryptoService implements CryptoFieldFacade {
  private readonly esdk = buildClient(CommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT);
  private readonly limits: DekCacheLimits;
  private readonly capacity: number;
  private readonly now: () => number;
  private readonly materials;
  private readonly cmms = new Map<string, Timed<NodeCachingMaterialsManager>>();
  private readonly kekSets = new Map<string, Timed<TenantKekSet>>();
  /** KMS errors seen during the current operation (the ESDK folds them into one message). */
  private readonly kmsErrors = new AsyncLocalStorage<unknown[]>();
  private readonly clientProvider: (region: string) => KmsLike;

  constructor(private readonly opts: CryptoServiceOptions) {
    this.limits = { ...DEK_CACHE_LIMITS, ...opts.dekCacheLimits };
    this.capacity = opts.cacheCapacity ?? DEFAULT_CACHE_CAPACITY;
    this.now = opts.now ?? Date.now;
    this.materials = getLocalCryptographicMaterialsCache<NodeAlgorithmSuite>(this.capacity);
    this.clientProvider = (region) => this.recording(opts.kms(region));
  }

  async encryptField(
    ctx: TenantContext,
    cls: DataClass,
    purpose: string,
    plaintext: Buffer,
  ): Promise<Buffer> {
    assertTenantContext(ctx);
    if (!Buffer.isBuffer(plaintext)) throw new TypeError('plaintext must be a Buffer');
    const context = encryptionContext(ctx.tenantId, cls, purpose);
    return this.guard(async () => {
      const arn =
        cls === 'C' ? await this.opts.classC.arn() : (await this.kekSet(ctx.tenantId, cls)).active;
      if (!arn) throw new CryptoError('KEY_NOT_PROVISIONED');
      const cmm = this.cmm(`enc|${cls}|${cls === 'C' ? '-' : ctx.tenantId}|${arn}`, {
        generatorKeyId: arn,
      });
      const { result } = await this.esdk.encrypt(cmm, plaintext, {
        encryptionContext: { ...context },
        suiteId: ALGORITHM_SUITE,
      });
      return result;
    }, 'ENCRYPT_FAILED');
  }

  async decryptField(
    ctx: TenantContext,
    cls: DataClass,
    purpose: string,
    ciphertext: Buffer,
  ): Promise<Buffer> {
    assertTenantContext(ctx);
    if (!Buffer.isBuffer(ciphertext)) throw new TypeError('ciphertext must be a Buffer');
    const expected = encryptionContext(ctx.tenantId, cls, purpose);
    return this.guard(async () => {
      const arns =
        cls === 'C'
          ? [await this.opts.classC.arn()]
          : (await this.kekSet(ctx.tenantId, cls)).decryptable;
      if (arns.length === 0) throw new CryptoError('KEY_NOT_PROVISIONED');
      const cmm = this.cmm(
        `dec|${cls}|${cls === 'C' ? '-' : ctx.tenantId}|${[...arns].sort().join(',')}`,
        {
          keyIds: [...arns],
        },
      );
      const { plaintext, messageHeader } = await this.esdk.decrypt(cmm, ciphertext);
      if (messageHeader.suiteId !== ALGORITHM_SUITE) {
        plaintext.fill(0);
        throw new CryptoError('ALGORITHM_MISMATCH');
      }
      if (!contextMatches(messageHeader.encryptionContext, expected)) {
        plaintext.fill(0);
        throw new CryptoError('CONTEXT_MISMATCH');
      }
      return plaintext;
    }, 'DECRYPT_FAILED');
  }

  scheduleClassShred(tenantId: string, cls: TenantKeyClass): Promise<never> {
    void tenantId;
    void cls;
    // §5.4.9 "R0 declares the signature and returns CRYPTO_SHRED_NOT_AVAILABLE" (implementation R2b).
    return Promise.reject(new ProblemError('CRYPTO_SHRED_NOT_AVAILABLE'));
  }

  /** Drops cached key rows for a tenant (e.g. after a key-row change by provisioning). */
  evictTenant(tenantId: string): void {
    for (const k of [...this.kekSets.keys()])
      if (k.startsWith(`${tenantId}|`)) this.kekSets.delete(k);
  }

  private async kekSet(tenantId: string, cls: TenantKeyClass): Promise<TenantKekSet> {
    const key = `${tenantId}|${cls}`;
    const t = this.now();
    const hit = this.kekSets.get(key);
    if (hit && hit.expiresAt > t) return hit.value;
    const value = await this.opts.keys.kekSet(tenantId, cls);
    // A tenant without an ACTIVE row is not cached: provisioning may add it at any moment.
    if (value.active !== null)
      this.bounded(this.kekSets, key, { value, expiresAt: t + KEY_ROW_CACHE_MS });
    else this.kekSets.delete(key);
    return value;
  }

  private cmm(
    key: string,
    keyring: { generatorKeyId?: string; keyIds?: string[] },
  ): NodeCachingMaterialsManager {
    const t = this.now();
    const hit = this.cmms.get(key);
    if (hit && hit.expiresAt > t) return hit.value;
    const backingMaterials = buildAwsKmsMrkAwareStrictMultiKeyringNode({
      ...keyring,
      // The SDK v3 output types differ from the ESDK's interface only under exactOptionalPropertyTypes.
      clientProvider: this.clientProvider as unknown as KmsNodeClientSupplier,
    });
    const value = new NodeCachingMaterialsManager({
      backingMaterials,
      cache: this.materials,
      partition: key,
      maxAge: this.limits.maxAgeMs,
      maxMessagesEncrypted: this.limits.maxMessagesEncrypted,
      maxBytesEncrypted: this.limits.maxBytesEncrypted,
    });
    this.bounded(this.cmms, key, { value, expiresAt: t + KEY_ROW_CACHE_MS });
    return value;
  }

  private bounded<T>(map: Map<string, T>, key: string, value: T): void {
    map.delete(key);
    map.set(key, value);
    while (map.size > this.capacity) map.delete(map.keys().next().value as string);
  }

  /** Wraps a KMS client so errors are visible to `guard` even when the ESDK folds them. */
  private recording(client: KmsLike): KmsLike {
    const record = <T>(p: Promise<T>): Promise<T> =>
      p.catch((e: unknown) => {
        this.kmsErrors.getStore()?.push(e);
        throw e;
      });
    return {
      encrypt: (a: Parameters<KmsLike['encrypt']>[0]) => record(client.encrypt(a)),
      decrypt: (a: Parameters<KmsLike['decrypt']>[0]) => record(client.decrypt(a)),
      generateDataKey: (a: Parameters<KmsLike['generateDataKey']>[0]) =>
        record(client.generateDataKey(a)),
    } as KmsLike;
  }

  private guard<T>(op: () => Promise<T>, fallback: CryptoErrorReason): Promise<T> {
    const seen: unknown[] = [];
    return this.kmsErrors.run(seen, async () => {
      try {
        return await op();
      } catch (e) {
        if (e instanceof CryptoError || e instanceof ProblemError) throw e;
        const transient = seen.find(isKmsUnavailable) ?? (isKmsUnavailable(e) ? e : undefined);
        if (transient !== undefined)
          throw new ProblemError('CRYPTO_UNAVAILABLE', { cause: transient });
        throw new CryptoError(fallback, { cause: e });
      }
    });
  }
}
