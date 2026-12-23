// Web Push cryptography on node:crypto only (no web-push dependency).
//   RFC 8291  message encryption (aes128gcm content coding, ECDH P-256, HKDF-SHA256)
//   RFC 8292  VAPID (ES256 JWT)
// Pure functions; the ephemeral key and salt are injectable so RFC 8291 appendix A is reproducible.
import {
  createECDH,
  createHash,
  createPrivateKey,
  createCipheriv,
  hkdfSync,
  randomBytes,
  sign,
  type KeyObject,
} from 'node:crypto';

export const WEB_PUSH_RECORD_SIZE = 4096;
/** rs(4096) - tag(16) - delimiter(1) - header(16+4+1+65). */
export const WEB_PUSH_MAX_PLAINTEXT_BYTES = WEB_PUSH_RECORD_SIZE - 16 - 1 - (16 + 4 + 1 + 65);

export class WebPushCryptoError extends Error {
  constructor(
    readonly code: 'PAYLOAD_TOO_LARGE' | 'INVALID_SUBSCRIPTION_KEYS' | 'INVALID_VAPID_KEY',
    message: string,
  ) {
    super(message);
    this.name = 'WebPushCryptoError';
  }
}

export function b64urlEncode(buf: Uint8Array): string {
  return Buffer.from(buf).toString('base64url');
}

export function b64urlDecode(s: string): Buffer {
  if (!/^[A-Za-z0-9_-]*={0,2}$/.test(s)) {
    throw new WebPushCryptoError('INVALID_SUBSCRIPTION_KEYS', 'not base64url');
  }
  return Buffer.from(s.replace(/=+$/, ''), 'base64url');
}

export interface EncryptInput {
  payload: Uint8Array;
  /** Subscription p256dh: 65-byte uncompressed P-256 point. */
  uaPublic: Uint8Array;
  /** Subscription auth secret: 16 bytes. */
  authSecret: Uint8Array;
  /** Test hook: 16-byte salt (default random). */
  salt?: Uint8Array;
  /** Test hook: raw 32-byte ephemeral private scalar (default freshly generated). */
  asPrivateKey?: Uint8Array;
}

/** RFC 8291 §4/§5 single-record aes128gcm body: header(salt, rs, idlen, as_public) || ciphertext. */
export function encryptWebPushPayload(input: EncryptInput): Buffer {
  const { payload } = input;
  const uaPublic = Buffer.from(input.uaPublic);
  const authSecret = Buffer.from(input.authSecret);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04 || authSecret.length !== 16) {
    throw new WebPushCryptoError('INVALID_SUBSCRIPTION_KEYS', 'bad p256dh/auth length');
  }
  if (payload.length > WEB_PUSH_MAX_PLAINTEXT_BYTES) {
    throw new WebPushCryptoError('PAYLOAD_TOO_LARGE', 'payload exceeds one 4096-byte record');
  }
  const salt = Buffer.from(input.salt ?? randomBytes(16));
  if (salt.length !== 16) throw new WebPushCryptoError('INVALID_SUBSCRIPTION_KEYS', 'bad salt');

  const ecdh = createECDH('prime256v1');
  if (input.asPrivateKey) ecdh.setPrivateKey(Buffer.from(input.asPrivateKey));
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey(null, 'uncompressed');
  let shared: Buffer;
  try {
    shared = ecdh.computeSecret(uaPublic);
  } catch {
    throw new WebPushCryptoError('INVALID_SUBSCRIPTION_KEYS', 'p256dh is not a valid P-256 point');
  }

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
  );
  const nonce = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
  );

  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([
    cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([0x02])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(16 + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(WEB_PUSH_RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, ct]);
}

/** PKCS8 DER (base64url) -> KeyObject. Throws WebPushCryptoError, never echoing key material. */
export function importVapidPrivateKey(pkcs8B64Url: string): KeyObject {
  try {
    const key = createPrivateKey({
      key: Buffer.from(pkcs8B64Url, 'base64url'),
      format: 'der',
      type: 'pkcs8',
    });
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      throw new Error('not P-256');
    }
    return key;
  } catch {
    throw new WebPushCryptoError('INVALID_VAPID_KEY', 'VAPID private key is not a PKCS8 P-256 key');
  }
}

/** RFC 8292 §2 ES256 JWT (raw r||s signature). */
export function signVapidJwt(
  privateKey: KeyObject,
  claims: { aud: string; exp: number; sub: string },
): string {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const input = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc(claims)}`;
  const sig = sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${input}.${sig.toString('base64url')}`;
}

/** RFC 8030 §5.4 Topic: <= 32 chars of the URL-safe base64 alphabet. */
export function topicFor(idempotencyKey: string): string {
  return createHash('sha256').update(idempotencyKey).digest().subarray(0, 24).toString('base64url');
}
