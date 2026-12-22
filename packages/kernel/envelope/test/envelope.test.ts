// LLD-R0-TEST-017 (isolation, Gate 13): envelope verification — missing, expired (> 24 h), bad HMAC,
// unknown kid, payloadHash mismatch, tenant ≠ event tenant → permanent failure. Plus the happy path,
// key rotation overlap and keyring loading.
import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  ENVELOPE_MAX_AGE_SECONDS,
  EnvelopeInvalidError,
  StaticEnvelopeKeyring,
  canonicalJson,
  envelopeKeyringFromJson,
  mintEnvelope,
  payloadHash,
  verifyEnvelope,
} from '../index.js';

const T = '0190a000-0000-7000-8000-000000000001';
const T2 = '0190a000-0000-7000-8000-000000000002';
const NOW = 1_800_000_000;
const payload = { b: 2, a: { z: 1, y: [1, 2] } };
const k1 = randomBytes(32);
const k2 = randomBytes(32);
const ring = new StaticEnvelopeKeyring('k1', { k1, k2 });

const mint = (over: Partial<Parameters<typeof mintEnvelope>[1]> = {}) =>
  mintEnvelope(ring, {
    tenantId: T,
    actorId: 'system:outbox-relay',
    actorType: 'SYSTEM',
    jobName: 'storage.scan',
    payload,
    nowSeconds: NOW,
    ...over,
  });

const reason = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(EnvelopeInvalidError);
    expect((e as EnvelopeInvalidError).code).toBe('SYSTEM_ENVELOPE_INVALID');
    return (e as EnvelopeInvalidError).reason;
  }
  return undefined;
};

const verify = (
  envelope: unknown,
  over: { payload?: unknown; tenantId?: string; nowSeconds?: number } = {},
) => verifyEnvelope(ring, { envelope, payload, tenantId: T, nowSeconds: NOW, ...over });

describe('canonical JSON / payload hash', () => {
  it('is key-order independent and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 1, c: undefined }] })).toBe('{"a":[{"d":1}],"b":1}');
    expect(payloadHash({ a: 1, b: 2 })).toBe(payloadHash({ b: 2, a: 1 }));
    expect(payloadHash({ a: 1 })).not.toBe(payloadHash({ a: 2 }));
  });
});

describe('mint + verify', () => {
  it('round-trips; shape matches §9.2 (22-char nonce, 64-hex hashes, kid of the active key)', () => {
    const e = mint();
    expect(e).toMatchObject({ v: 1, kid: 'k1', tenantId: T, jobName: 'storage.scan' });
    expect(e.nonce).toHaveLength(22);
    expect(e.hmac).toMatch(/^[0-9a-f]{64}$/);
    expect(verify(e)).toEqual(e);
    expect(verify(e, { payload: { a: { y: [1, 2], z: 1 }, b: 2 } })).toEqual(e); // key order irrelevant
  });

  it('mints a fresh nonce every time', () => {
    expect(mint().nonce).not.toBe(mint().nonce);
  });
});

describe('TEST-017 permanent failures', () => {
  it('missing', () => {
    expect(reason(() => verify(undefined))).toBe('MISSING');
    expect(reason(() => verify(null))).toBe('MISSING');
  });
  it('malformed', () => {
    expect(reason(() => verify({ v: 1 }))).toBe('MALFORMED');
    expect(reason(() => verify({ ...mint(), nonce: 'short' }))).toBe('MALFORMED');
  });
  it('expired: older than 24 h fails, exactly 24 h passes', () => {
    const e = mint();
    expect(reason(() => verify(e, { nowSeconds: NOW + ENVELOPE_MAX_AGE_SECONDS + 1 }))).toBe(
      'EXPIRED',
    );
    expect(() => verify(e, { nowSeconds: NOW + ENVELOPE_MAX_AGE_SECONDS })).not.toThrow();
  });
  it('not yet valid: iat more than 60 s in the future', () => {
    expect(reason(() => verify(mint({ nowSeconds: NOW + 61 })))).toBe('NOT_YET_VALID');
    expect(() => verify(mint({ nowSeconds: NOW + 60 }))).not.toThrow();
  });
  it('bad HMAC: any tampered signed field', () => {
    const e = mint();
    for (const patch of [
      { jobName: 'other.job' },
      { actorId: 'user:x' },
      { actorType: 'USER' as const },
      { iat: NOW + 1 },
      { tenantId: T2 },
    ]) {
      expect(reason(() => verify({ ...e, ...patch }, { tenantId: patch.tenantId ?? T }))).toBe(
        'BAD_HMAC',
      );
    }
    expect(reason(() => verify({ ...e, hmac: '0'.repeat(64) }))).toBe('BAD_HMAC');
  });
  it('unknown kid', () => {
    expect(reason(() => verify({ ...mint(), kid: 'retired' }))).toBe('UNKNOWN_KID');
  });
  it('payloadHash mismatch (payload swapped after signing)', () => {
    expect(reason(() => verify(mint(), { payload: { ...payload, b: 3 } }))).toBe(
      'PAYLOAD_HASH_MISMATCH',
    );
  });
  it('tenant ≠ event tenant (validly signed for tenant A, delivered with tenant B event)', () => {
    expect(reason(() => verify(mint(), { tenantId: T2 }))).toBe('TENANT_MISMATCH');
  });
  it('job name mismatch (an envelope minted for another consumer)', () => {
    expect(
      reason(() =>
        verifyEnvelope(ring, {
          envelope: mint(),
          payload,
          tenantId: T,
          jobName: 'other.job',
          nowSeconds: NOW,
        }),
      ),
    ).toBe('JOB_NAME_MISMATCH');
    expect(() =>
      verifyEnvelope(ring, {
        envelope: mint(),
        payload,
        tenantId: T,
        jobName: 'storage.scan',
        nowSeconds: NOW,
      }),
    ).not.toThrow();
  });
  it('a signature by an unknown key does not verify even with a known kid', () => {
    const other = new StaticEnvelopeKeyring('k1', { k1: randomBytes(32) });
    const forged = mintEnvelope(other, {
      tenantId: T,
      actorId: 'x',
      actorType: 'SYSTEM',
      jobName: 'j',
      payload,
      nowSeconds: NOW,
    });
    expect(reason(() => verify(forged))).toBe('BAD_HMAC');
  });
});

describe('rotation overlap and keyring loading', () => {
  it('an envelope signed with the previous kid still verifies while the kid is in the keyring', () => {
    const old = mintEnvelope(new StaticEnvelopeKeyring('k2', { k2 }), {
      tenantId: T,
      actorId: 'x',
      actorType: 'SYSTEM',
      jobName: 'j',
      payload,
      nowSeconds: NOW,
    });
    expect(old.kid).toBe('k2');
    expect(() => verify(old)).not.toThrow();
    const retired = new StaticEnvelopeKeyring('k1', { k1 });
    expect(
      reason(() =>
        verifyEnvelope(retired, { envelope: old, payload, tenantId: T, nowSeconds: NOW }),
      ),
    ).toBe('UNKNOWN_KID');
  });

  it('loads a keyring from the secret-store JSON document and refuses short keys / bad documents', () => {
    const json = JSON.stringify({ active: 'a', keys: { a: randomBytes(32).toString('base64') } });
    const r = envelopeKeyringFromJson(json);
    expect(r.activeKid()).toBe('a');
    expect(() => envelopeKeyringFromJson('{')).toThrow(/not valid JSON/);
    expect(() => envelopeKeyringFromJson('{"active":"a","keys":{"a":"AAAA"}}')).toThrow(
      /shorter than 32/,
    );
    expect(() => envelopeKeyringFromJson('{"active":"zz","keys":{}}')).toThrow(/no key/);
    expect(() => envelopeKeyringFromJson('{"keys":{}}')).toThrow(/must be/);
  });
});
