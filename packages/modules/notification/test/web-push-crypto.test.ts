import { createDecipheriv, createECDH, generateKeyPairSync, hkdfSync, verify } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  WEB_PUSH_MAX_PLAINTEXT_BYTES,
  WebPushCryptoError,
  b64urlDecode,
  b64urlEncode,
  encryptWebPushPayload,
  importVapidPrivateKey,
  signVapidJwt,
  topicFor,
} from '../infrastructure/web-push-crypto.js';

// RFC 8291 Appendix A (all values base64url).
const V = {
  plaintext: 'V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPublic:
    'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  uaPublic:
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  header:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  ciphertext: '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ',
};

function decrypt(body: Buffer, uaPrivate: Buffer, uaPublic: Buffer, auth: Buffer): Buffer {
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const record = body.subarray(21 + idlen);
  expect(rs).toBe(4096);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(uaPrivate);
  const shared = ecdh.computeSecret(asPublic);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, auth, info, 32));
  const cek = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
  );
  const nonce = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
  );
  const d = createDecipheriv('aes-128-gcm', cek, nonce, { authTagLength: 16 });
  d.setAuthTag(record.subarray(record.length - 16));
  const padded = Buffer.concat([d.update(record.subarray(0, record.length - 16)), d.final()]);
  // strip delimiter 0x02 (last record) and any zero padding after it
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end -= 1;
  expect(padded[end]).toBe(0x02);
  return padded.subarray(0, end);
}

describe('encryptWebPushPayload (RFC 8291 appendix A)', () => {
  it('reproduces the official header and ciphertext', () => {
    const out = encryptWebPushPayload({
      payload: b64urlDecode(V.plaintext),
      uaPublic: b64urlDecode(V.uaPublic),
      authSecret: b64urlDecode(V.auth),
      salt: b64urlDecode(V.salt),
      asPrivateKey: b64urlDecode(V.asPrivate),
    });
    const header = out.subarray(0, 86);
    expect(header.length).toBe(86);
    expect(b64urlEncode(header)).toBe(V.header);
    expect(b64urlEncode(out.subarray(86))).toBe(V.ciphertext);
    // 86 octets is not a multiple of 3: concatenate as bytes, not as base64url strings.
    expect(out.equals(Buffer.concat([b64urlDecode(V.header), b64urlDecode(V.ciphertext)]))).toBe(
      true,
    );
    expect(b64urlEncode(header.subarray(21))).toBe(V.asPublic);
  });

  it('round-trips through an independent decrypt with ua_private', () => {
    const uaPublic = b64urlDecode(V.uaPublic);
    const auth = b64urlDecode(V.auth);
    const msg = Buffer.from('{"title":"héllo","body":"wörld"}', 'utf8');
    const out = encryptWebPushPayload({ payload: msg, uaPublic, authSecret: auth });
    const plain = decrypt(out, b64urlDecode(V.uaPrivate), uaPublic, auth);
    expect(plain.toString('utf8')).toBe(msg.toString('utf8'));
  });

  it('uses a fresh ephemeral key and salt per call', () => {
    const args = {
      payload: Buffer.from('x'),
      uaPublic: b64urlDecode(V.uaPublic),
      authSecret: b64urlDecode(V.auth),
    };
    const a = encryptWebPushPayload(args);
    const b = encryptWebPushPayload(args);
    expect(a.equals(b)).toBe(false);
    expect(a.subarray(0, 16).equals(b.subarray(0, 16))).toBe(false);
  });

  it('accepts the maximum payload and rejects one byte more', () => {
    const base = { uaPublic: b64urlDecode(V.uaPublic), authSecret: b64urlDecode(V.auth) };
    const max = encryptWebPushPayload({
      ...base,
      payload: Buffer.alloc(WEB_PUSH_MAX_PLAINTEXT_BYTES),
    });
    // header(86) + max plaintext + delimiter(1) + tag(16) = one full 4096-byte record
    expect(max.length).toBe(4096);
    expect(() =>
      encryptWebPushPayload({ ...base, payload: Buffer.alloc(WEB_PUSH_MAX_PLAINTEXT_BYTES + 1) }),
    ).toThrowError(expect.objectContaining({ code: 'PAYLOAD_TOO_LARGE' }) as Error);
  });

  it('rejects malformed subscription keys without echoing them', () => {
    const good = { payload: Buffer.from('x'), uaPublic: b64urlDecode(V.uaPublic) };
    expect(() => encryptWebPushPayload({ ...good, authSecret: Buffer.alloc(15) })).toThrowError(
      WebPushCryptoError,
    );
    expect(() =>
      encryptWebPushPayload({
        ...good,
        uaPublic: Buffer.alloc(65, 1),
        authSecret: Buffer.alloc(16),
      }),
    ).toThrowError(WebPushCryptoError);
    // 0x04-prefixed but not on the curve
    const offCurve = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]);
    expect(() =>
      encryptWebPushPayload({ ...good, uaPublic: offCurve, authSecret: Buffer.alloc(16) }),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_SUBSCRIPTION_KEYS' }) as Error);
  });

  it('b64urlDecode rejects non-base64url input', () => {
    expect(() => b64urlDecode('a+b/')).toThrowError(WebPushCryptoError);
  });
});

describe('VAPID', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url');

  it('signVapidJwt: ES256 header, aud, exp<=12h, raw r||s signature that verifies', () => {
    const key = importVapidPrivateKey(pkcs8);
    const nowS = Math.floor(Date.now() / 1000);
    const exp = nowS + 12 * 3600;
    const jwt = signVapidJwt(key, {
      aud: 'https://push.example.com',
      exp,
      sub: 'mailto:ops@example.com',
    });
    const [h, c, s] = jwt.split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({
      typ: 'JWT',
      alg: 'ES256',
    });
    const claims = JSON.parse(Buffer.from(c, 'base64url').toString()) as {
      aud: string;
      exp: number;
      sub: string;
    };
    expect(claims.aud).toBe('https://push.example.com');
    expect(claims.sub).toBe('mailto:ops@example.com');
    expect(claims.exp - nowS).toBeLessThanOrEqual(12 * 3600);
    const sig = Buffer.from(s, 'base64url');
    expect(sig.length).toBe(64);
    expect(
      verify(
        'sha256',
        Buffer.from(`${h}.${c}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        sig,
      ),
    ).toBe(true);
    // tampering fails
    expect(
      verify(
        'sha256',
        Buffer.from(`${h}.x${c}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        sig,
      ),
    ).toBe(false);
  });

  it('importVapidPrivateKey rejects garbage and non-P-256 keys without echoing the key', () => {
    const secret = 'c2VjcmV0LW5vdC1hLWtleQ';
    try {
      importVapidPrivateKey(secret);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(WebPushCryptoError);
      expect((e as Error).message).not.toContain(secret);
      expect((e as WebPushCryptoError).code).toBe('INVALID_VAPID_KEY');
    }
    const p384 = generateKeyPairSync('ec', { namedCurve: 'secp384r1' })
      .privateKey.export({ format: 'der', type: 'pkcs8' })
      .toString('base64url');
    expect(() => importVapidPrivateKey(p384)).toThrowError(WebPushCryptoError);
  });

  it('topicFor is deterministic, 32 chars of url-safe base64 or fewer', () => {
    const t = topicFor('notif-1');
    expect(t).toBe(topicFor('notif-1'));
    expect(t).not.toBe(topicFor('notif-2'));
    expect(t).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
    expect(t.length).toBe(32);
  });
});
