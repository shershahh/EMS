// WebPushPort adapter (R0 LLD §11.2: PUSH_WEB, VAPID keys in the secret store).
// RFC 8291 encryption + RFC 8292 VAPID on node:crypto; egress through the SSRF-safe transport.
// Never throws for provider answers; never logs or returns the payload or key material.
import type { PushTarget, SendOutcome, WebPushPort } from '../ports/index.js';
import {
  WebPushCryptoError,
  b64urlDecode,
  encryptWebPushPayload,
  importVapidPrivateKey,
  signVapidJwt,
  topicFor,
} from './web-push-crypto.js';
import {
  PushEndpointError,
  defaultPushTransport,
  parsePushEndpoint,
  type PushTransport,
} from './web-push-egress.js';
import type { KeyObject } from 'node:crypto';

export interface VapidKeys {
  /** 65-byte uncompressed P-256 public key, base64url (sent as `k=`). */
  publicKey: string;
  /** PKCS8 DER, base64url. */
  privateKey: string;
}
/** Reads the VAPID pair from the secret store. Called per send; implementations may cache. */
export type VapidKeyProvider = () => Promise<VapidKeys>;

export interface WebPushAdapterConfig {
  keys: VapidKeyProvider;
  /** VAPID `sub`: `mailto:` or `https:` contact (RFC 8292 §2.1). */
  subject: string;
  /** RFC 8030 TTL seconds. */
  ttlSeconds?: number;
  transport?: PushTransport;
  now?: () => number;
}

export const WEB_PUSH_DEFAULT_TTL_SECONDS = 86_400;
const JWT_LIFETIME_SECONDS = 12 * 60 * 60; // RFC 8292: exp <= 24 h

function retryAfterSeconds(v: string | undefined, nowMs: number): number | undefined {
  if (v === undefined) return undefined;
  if (/^\d+$/.test(v)) return Math.min(Number(v), 86_400);
  const t = Date.parse(v);
  if (Number.isNaN(t)) return undefined;
  return Math.min(Math.max(0, Math.ceil((t - nowMs) / 1000)), 86_400);
}

export class VapidWebPushAdapter implements WebPushPort {
  private readonly transport: PushTransport;
  private readonly now: () => number;
  private keyCache: { raw: string; key: KeyObject } | null = null;

  constructor(private readonly cfg: WebPushAdapterConfig) {
    this.transport = cfg.transport ?? defaultPushTransport;
    this.now = cfg.now ?? Date.now;
  }

  async send(
    target: PushTarget,
    payload: string,
    opts: { idempotencyKey: string; urgent: boolean },
  ): Promise<SendOutcome> {
    let url: URL;
    try {
      url = parsePushEndpoint(target.endpoint);
    } catch (e) {
      const reason = e instanceof PushEndpointError ? e.message : 'bad endpoint';
      return { kind: 'PERMANENT', reason: `INVALID_ENDPOINT: ${reason}`, endpointGone: true };
    }

    let body: Buffer;
    try {
      body = encryptWebPushPayload({
        payload: Buffer.from(payload, 'utf8'),
        uaPublic: b64urlDecode(target.keys.p256dh),
        authSecret: b64urlDecode(target.keys.auth),
      });
    } catch (e) {
      if (e instanceof WebPushCryptoError) {
        return {
          kind: 'PERMANENT',
          reason: e.code,
          ...(e.code === 'INVALID_SUBSCRIPTION_KEYS' ? { endpointGone: true } : {}),
        };
      }
      return { kind: 'PERMANENT', reason: 'ENCRYPT_FAILED' };
    }

    let authorization: string;
    try {
      const keys = await this.cfg.keys();
      if (this.keyCache?.raw !== keys.privateKey) {
        this.keyCache = { raw: keys.privateKey, key: importVapidPrivateKey(keys.privateKey) };
      }
      const jwt = signVapidJwt(this.keyCache.key, {
        aud: url.origin,
        exp: Math.floor(this.now() / 1000) + JWT_LIFETIME_SECONDS,
        sub: this.cfg.subject,
      });
      authorization = `vapid t=${jwt}, k=${keys.publicKey}`;
    } catch {
      // Misconfiguration / secret store outage: operator-fixable, so retry rather than fail rows.
      return { kind: 'TRANSIENT', reason: 'VAPID_KEYS_UNAVAILABLE' };
    }

    try {
      const res = await this.transport({
        url,
        body,
        headers: {
          Authorization: authorization,
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: String(this.cfg.ttlSeconds ?? WEB_PUSH_DEFAULT_TTL_SECONDS),
          Urgency: opts.urgent ? 'high' : 'normal',
          Topic: topicFor(opts.idempotencyKey),
        },
      });
      const s = res.status;
      if (s === 201 || s === 200 || s === 202) {
        return { kind: 'SENT', provider: 'webpush', messageId: res.headers['location'] ?? null };
      }
      if (s === 404 || s === 410) {
        return { kind: 'PERMANENT', reason: `PUSH_${s}`, endpointGone: true };
      }
      if (s === 429 || s >= 500) {
        const ra = retryAfterSeconds(res.headers['retry-after'], this.now());
        return {
          kind: 'TRANSIENT',
          reason: `PUSH_${s}`,
          ...(ra === undefined ? {} : { retryAfterSeconds: ra }),
        };
      }
      return { kind: 'PERMANENT', reason: `PUSH_${s}` };
    } catch (e) {
      if (e instanceof PushEndpointError) {
        return {
          kind: 'PERMANENT',
          reason: 'INVALID_ENDPOINT: blocked address',
          endpointGone: true,
        };
      }
      const cause = (e as { cause?: unknown }).cause;
      if (e instanceof PushEndpointError || cause instanceof PushEndpointError) {
        return {
          kind: 'PERMANENT',
          reason: 'INVALID_ENDPOINT: blocked address',
          endpointGone: true,
        };
      }
      return { kind: 'TRANSIENT', reason: 'PUSH_NETWORK_ERROR' };
    }
  }
}
