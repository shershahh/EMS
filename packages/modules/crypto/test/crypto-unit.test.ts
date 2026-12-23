// Unit tests (no Docker, no network) for the S05-C1 crypto module: domain rules, KMS error
// classification, the Class C alias resolver, and the CryptoService paths that fail before any KMS call.
import { isProblemError, tenantContext, uuidv7, type TenantContext } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import { CryptoError, CryptoService, KEY_ROW_CACHE_MS } from '../application/crypto-service.js';
import {
  contextMatches,
  encryptionContext,
  ESDK_PUBLIC_KEY_CONTEXT,
  isPurpose,
} from '../domain/encryption-context.js';
import {
  classCAlias,
  isKmsThrottle,
  isKmsUnavailable,
  KmsClassCKeyResolver,
} from '../infrastructure/kms-aws.js';
import type { TenantKekSet, TenantKeySource } from '../ports/index.js';

const ctx = (tenantId = uuidv7()): TenantContext =>
  tenantContext({
    tenantId,
    actor: { type: 'USER', id: 'u1' },
    source: 'JWT',
    correlationId: uuidv7(),
    requestId: uuidv7(),
  });

const noKms = () => {
  throw new Error('KMS must not be called');
};

describe('encryption context (§5.4.9)', () => {
  it('binds exactly ems:tenant, ems:class and ems:purpose', () => {
    expect(encryptionContext('t1', 'A', 'person_pii.value_enc')).toEqual({
      'ems:tenant': 't1',
      'ems:class': 'A',
      'ems:purpose': 'person_pii.value_enc',
    });
    expect(encryptionContext('t1', 'C', 'object')['ems:purpose']).toBe('object');
  });

  it.each([
    ['empty', ''],
    ['no column', 'person_pii'],
    ['schema-qualified', 'app.person_pii.value_enc'],
    ['upper case', 'Person_pii.value_enc'],
    ['spaces', 'person pii.value'],
    ['not a string', 42],
  ])('rejects purpose %s', (_l, p) => {
    expect(isPurpose(p)).toBe(false);
    expect(() => encryptionContext('t1', 'A', p as string)).toThrow(TypeError);
  });

  it('rejects classes other than A, B, C', () => {
    expect(() => encryptionContext('t1', 'D' as 'A', 'object')).toThrow(TypeError);
  });

  it('header comparison: equal context or ESDK signing key only; any other difference is a mismatch', () => {
    const e = encryptionContext('t1', 'B', 'object');
    expect(contextMatches({ ...e }, e)).toBe(true);
    expect(contextMatches({ ...e, [ESDK_PUBLIC_KEY_CONTEXT]: 'pk' }, e)).toBe(true);
    expect(contextMatches({ ...e, 'ems:tenant': 't2' }, e)).toBe(false);
    expect(contextMatches({ ...e, 'ems:class': 'A' }, e)).toBe(false);
    expect(contextMatches({ ...e, extra: 'x' }, e)).toBe(false);
    const missing = Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'ems:purpose'));
    expect(contextMatches(missing, e)).toBe(false);
  });
});

describe('KMS error classification (§14.3 "KMS throttled/down")', () => {
  it('throttling and transient KMS failures are "unavailable"; client and policy errors are not', () => {
    expect(isKmsThrottle({ name: 'ThrottlingException' })).toBe(true);
    expect(isKmsUnavailable({ name: 'ThrottlingException' })).toBe(true);
    expect(isKmsUnavailable({ name: 'KMSInternalException' })).toBe(true);
    expect(isKmsUnavailable({ name: 'DependencyTimeoutException' })).toBe(true);
    expect(isKmsUnavailable({ name: 'Error', code: 'ECONNREFUSED' })).toBe(true);
    expect(isKmsUnavailable({ name: 'X', $metadata: { httpStatusCode: 503 } })).toBe(true);
    for (const name of [
      'AccessDeniedException',
      'NotFoundException',
      'DisabledException',
      'KMSInvalidStateException',
      'InvalidCiphertextException',
      'IncorrectKeyException',
    ])
      expect(`${name}:${isKmsUnavailable({ name, $metadata: { httpStatusCode: 400 } })}`).toBe(
        `${name}:false`,
      );
    expect(isKmsUnavailable(null)).toBe(false);
  });
});

describe('Class C key alias (§5.4.9 KMS lifecycle table)', () => {
  it('is alias/ems/{env}/platform/class-c and refuses a malformed env', () => {
    expect(classCAlias('staging')).toBe('alias/ems/staging/platform/class-c');
    expect(() => classCAlias('../x')).toThrow(TypeError);
    expect(() => classCAlias('')).toThrow(TypeError);
  });

  it('resolves through DescribeKey and caches the ARN for at most the TTL', async () => {
    let calls = 0;
    let t = 0;
    const kms = {
      describeKey: (a: { KeyId: string }) => {
        calls++;
        expect(a.KeyId).toBe('alias/ems/dev/platform/class-c');
        return Promise.resolve({ KeyMetadata: { Arn: `arn:${calls}` } });
      },
    } as unknown as ConstructorParameters<typeof KmsClassCKeyResolver>[0];
    const r = new KmsClassCKeyResolver(kms, 'dev', 1_000, () => t);
    expect(await r.arn()).toBe('arn:1');
    t = 999;
    expect(await r.arn()).toBe('arn:1');
    t = 1_000;
    expect(await r.arn()).toBe('arn:2');
    expect(calls).toBe(2);
  });
});

describe('CryptoService paths that need no KMS call', () => {
  const none: TenantKekSet = { active: null, decryptable: [] };

  it('scheduleClassShred is CRYPTO_SHRED_NOT_AVAILABLE (501) in R0', async () => {
    const svc = new CryptoService({
      keys: { kekSet: () => Promise.resolve(none) },
      classC: { arn: () => Promise.reject(new Error('unused')) },
      kms: noKms,
    });
    const err: unknown = await svc.scheduleClassShred(uuidv7(), 'A').catch((e: unknown) => e);
    expect(isProblemError(err) && err.code).toBe('CRYPTO_SHRED_NOT_AVAILABLE');
    expect(isProblemError(err) && err.status).toBe(501);
  });

  it('a tenant with no KEK rows fails closed (KEY_NOT_PROVISIONED) for encrypt and decrypt', async () => {
    const svc = new CryptoService({
      keys: { kekSet: () => Promise.resolve(none) },
      classC: { arn: () => Promise.reject(new Error('unused')) },
      kms: noKms,
    });
    for (const p of [
      svc.encryptField(ctx(), 'A', 'object', Buffer.from('x')),
      svc.decryptField(ctx(), 'B', 'object', Buffer.from('x')),
    ]) {
      const err: unknown = await p.catch((e: unknown) => e);
      expect(err).toBeInstanceOf(CryptoError);
      expect((err as CryptoError).reason).toBe('KEY_NOT_PROVISIONED');
    }
  });

  it('rejects malformed context, class, purpose and non-Buffer input before any lookup', async () => {
    let lookups = 0;
    const svc = new CryptoService({
      keys: {
        kekSet: () => {
          lookups++;
          return Promise.resolve(none);
        },
      },
      classC: { arn: () => Promise.reject(new Error('unused')) },
      kms: noKms,
    });
    const c = ctx();
    const bad: Array<() => Promise<unknown>> = [
      () =>
        svc.encryptField(
          { ...c, tenantId: 'not-a-uuid' } as TenantContext,
          'A',
          'object',
          Buffer.alloc(1),
        ),
      () => svc.encryptField(c, 'Z' as 'A', 'object', Buffer.alloc(1)),
      () => svc.encryptField(c, 'A', 'app.x.y', Buffer.alloc(1)),
      () => svc.encryptField(c, 'A', 'object', 'text' as unknown as Buffer),
      () => svc.decryptField(c, 'A', 'object', 'text' as unknown as Buffer),
    ];
    for (const f of bad) await expect(f()).rejects.toThrow(TypeError);
    expect(lookups).toBe(0);
  });

  it('caches an ACTIVE key set ≤ 300 s, but never caches "not provisioned"', async () => {
    let t = 0;
    const calls: string[] = [];
    let provisioned = false;
    const keys: TenantKeySource = {
      kekSet: (tenantId, cls) => {
        calls.push(`${tenantId}|${cls}`);
        return Promise.resolve(
          provisioned
            ? {
                active: 'arn:aws:kms:ap-south-1:0:key/k',
                decryptable: ['arn:aws:kms:ap-south-1:0:key/k'],
              }
            : none,
        );
      },
    };
    // KMS is reached only after a key set resolves; make that call fail fast and observable.
    const svc = new CryptoService({
      keys,
      classC: { arn: () => Promise.reject(new Error('unused')) },
      kms: () =>
        ({
          encrypt: () =>
            Promise.reject(Object.assign(new Error('x'), { name: 'AccessDeniedException' })),
          decrypt: () =>
            Promise.reject(Object.assign(new Error('x'), { name: 'AccessDeniedException' })),
          generateDataKey: () =>
            Promise.reject(Object.assign(new Error('x'), { name: 'AccessDeniedException' })),
        }) as never,
      now: () => t,
    });
    const c = ctx();
    const run = () => svc.encryptField(c, 'A', 'object', Buffer.from('x')).catch(() => undefined);
    await run();
    await run();
    expect(calls).toHaveLength(2); // not provisioned: looked up every time
    provisioned = true;
    await run();
    await run();
    expect(calls).toHaveLength(3); // cached after the first ACTIVE answer
    t = KEY_ROW_CACHE_MS;
    await run();
    expect(calls).toHaveLength(4); // expired after 300 s
  });

  it('a non-transient KMS error fails closed as CryptoError, never CRYPTO_UNAVAILABLE', async () => {
    const svc = new CryptoService({
      keys: {
        kekSet: () =>
          Promise.resolve({
            active: 'arn:aws:kms:ap-south-1:0:key/k',
            decryptable: ['arn:aws:kms:ap-south-1:0:key/k'],
          }),
      },
      classC: { arn: () => Promise.reject(new Error('unused')) },
      kms: () =>
        ({
          generateDataKey: () =>
            Promise.reject(Object.assign(new Error('denied'), { name: 'AccessDeniedException' })),
        }) as never,
    });
    const err: unknown = await svc
      .encryptField(ctx(), 'A', 'object', Buffer.from('x'))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CryptoError);
    expect((err as CryptoError).reason).toBe('ENCRYPT_FAILED');
    expect((err as Error).message).not.toMatch(/denied/);
  });

  it('a throttled KMS without a cached data key → 503 CRYPTO_UNAVAILABLE', async () => {
    const svc = new CryptoService({
      keys: {
        kekSet: () =>
          Promise.resolve({
            active: 'arn:aws:kms:ap-south-1:0:key/k',
            decryptable: ['arn:aws:kms:ap-south-1:0:key/k'],
          }),
      },
      classC: { arn: () => Promise.reject(new Error('unused')) },
      kms: () =>
        ({
          generateDataKey: () =>
            Promise.reject(Object.assign(new Error('slow down'), { name: 'ThrottlingException' })),
        }) as never,
    });
    const err: unknown = await svc
      .encryptField(ctx(), 'B', 'object', Buffer.from('x'))
      .catch((e: unknown) => e);
    expect(isProblemError(err) && err.code).toBe('CRYPTO_UNAVAILABLE');
    expect(isProblemError(err) && err.status).toBe(503);
  });
});
