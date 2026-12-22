import { generateKeyPairSync, createECDH } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { VapidWebPushAdapter } from '../infrastructure/web-push-adapter.js';
import { b64urlEncode } from '../infrastructure/web-push-crypto.js';
import type {
  PushHttpRequest,
  PushHttpResponse,
  PushTransport,
} from '../infrastructure/web-push-egress.js';
import type { PushTarget } from '../ports/index.js';

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);

const vapid = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const VAPID_PRIVATE = vapid.privateKey
  .export({ format: 'der', type: 'pkcs8' })
  .toString('base64url');
const VAPID_PUBLIC = b64urlEncode(
  Buffer.concat([
    Buffer.from([4]),
    Buffer.from(vapid.publicKey.export({ format: 'jwk' }).x!, 'base64url'),
    Buffer.from(vapid.publicKey.export({ format: 'jwk' }).y!, 'base64url'),
  ]),
);

const ua = createECDH('prime256v1');
ua.generateKeys();
const target: PushTarget = {
  endpoint: 'https://push.example.com/send/abc',
  keys: {
    p256dh: b64urlEncode(ua.getPublicKey(null, 'uncompressed')),
    auth: b64urlEncode(Buffer.alloc(16, 9)),
  },
};
const SECRET_PAYLOAD = 'TOP-SECRET-PAYLOAD-TEXT';

function make(
  res: PushHttpResponse | (() => Promise<PushHttpResponse>),
  seen: PushHttpRequest[] = [],
  keys = async () => ({ publicKey: VAPID_PUBLIC, privateKey: VAPID_PRIVATE }),
): VapidWebPushAdapter {
  const transport: PushTransport = async (req) => {
    seen.push(req);
    return typeof res === 'function' ? res() : res;
  };
  return new VapidWebPushAdapter({
    keys,
    subject: 'mailto:ops@example.com',
    transport,
    now: () => NOW,
  });
}
const opts = { idempotencyKey: 'notif-123', urgent: false };

describe('VapidWebPushAdapter outcomes', () => {
  it('201 -> SENT with Location as messageId', async () => {
    const a = make({ status: 201, headers: { location: 'https://push.example.com/m/1' } });
    expect(await a.send(target, SECRET_PAYLOAD, opts)).toEqual({
      kind: 'SENT',
      provider: 'webpush',
      messageId: 'https://push.example.com/m/1',
    });
  });

  it.each([404, 410])('%i -> PERMANENT endpointGone', async (status) => {
    const out = await make({ status, headers: {} }).send(target, SECRET_PAYLOAD, opts);
    expect(out).toEqual({ kind: 'PERMANENT', reason: `PUSH_${status}`, endpointGone: true });
  });

  it('429 with Retry-After seconds -> TRANSIENT with that delay', async () => {
    const out = await make({ status: 429, headers: { 'retry-after': '120' } }).send(
      target,
      SECRET_PAYLOAD,
      opts,
    );
    expect(out).toEqual({ kind: 'TRANSIENT', reason: 'PUSH_429', retryAfterSeconds: 120 });
  });

  it('429 with Retry-After HTTP-date -> seconds relative to now', async () => {
    const date = new Date(NOW + 90_000).toUTCString();
    const out = await make({ status: 429, headers: { 'retry-after': date } }).send(
      target,
      SECRET_PAYLOAD,
      opts,
    );
    expect(out).toEqual({ kind: 'TRANSIENT', reason: 'PUSH_429', retryAfterSeconds: 90 });
  });

  it('past HTTP-date clamps to 0 and unparseable value is omitted', async () => {
    const past = new Date(NOW - 60_000).toUTCString();
    expect(
      await make({ status: 503, headers: { 'retry-after': past } }).send(target, 'p', opts),
    ).toMatchObject({ kind: 'TRANSIENT', retryAfterSeconds: 0 });
    const out = await make({ status: 503, headers: { 'retry-after': 'soon' } }).send(
      target,
      'p',
      opts,
    );
    expect(out).toEqual({ kind: 'TRANSIENT', reason: 'PUSH_503' });
  });

  it('caps Retry-After at 86400 (seconds and date)', async () => {
    const s = await make({ status: 500, headers: { 'retry-after': '999999' } }).send(
      target,
      'p',
      opts,
    );
    expect(s).toMatchObject({ kind: 'TRANSIENT', retryAfterSeconds: 86_400 });
    const far = new Date(NOW + 10 * 86_400_000).toUTCString();
    const d = await make({ status: 502, headers: { 'retry-after': far } }).send(target, 'p', opts);
    expect(d).toMatchObject({ kind: 'TRANSIENT', retryAfterSeconds: 86_400 });
  });

  it('5xx without Retry-After -> TRANSIENT, no delay', async () => {
    expect(await make({ status: 500, headers: {} }).send(target, 'p', opts)).toEqual({
      kind: 'TRANSIENT',
      reason: 'PUSH_500',
    });
  });

  it.each([301, 302, 307, 400, 401, 403, 413])(
    '%i -> PERMANENT without endpointGone',
    async (s) => {
      const out = await make({ status: s, headers: { location: 'https://x' } }).send(
        target,
        'p',
        opts,
      );
      expect(out).toEqual({ kind: 'PERMANENT', reason: `PUSH_${s}` });
    },
  );

  it('network error -> TRANSIENT', async () => {
    const a = make(() => Promise.reject(new Error('ECONNRESET to host')));
    expect(await a.send(target, SECRET_PAYLOAD, opts)).toEqual({
      kind: 'TRANSIENT',
      reason: 'PUSH_NETWORK_ERROR',
    });
  });

  it('transport rejecting with a blocked-address error -> PERMANENT endpointGone', async () => {
    const { PushEndpointError } = await import('../infrastructure/web-push-egress.js');
    const a = make(() => Promise.reject(new PushEndpointError('resolves to blocked')));
    expect(await a.send(target, 'p', opts)).toMatchObject({
      kind: 'PERMANENT',
      endpointGone: true,
    });
  });

  it('invalid or blocked endpoint never reaches the transport', async () => {
    const seen: PushHttpRequest[] = [];
    const a = make({ status: 201, headers: {} }, seen);
    for (const endpoint of [
      'http://push.example.com/x',
      'https://127.0.0.1/x',
      'https://169.254.169.254/latest',
      'not a url',
    ]) {
      const out = await a.send({ ...target, endpoint }, 'p', opts);
      expect(out).toMatchObject({ kind: 'PERMANENT', endpointGone: true });
    }
    expect(seen).toHaveLength(0);
  });

  it('bad subscription keys -> PERMANENT endpointGone; oversized payload -> PERMANENT', async () => {
    const a = make({ status: 201, headers: {} });
    expect(
      await a.send({ ...target, keys: { p256dh: 'AAAA', auth: 'AAAA' } }, 'p', opts),
    ).toMatchObject({ kind: 'PERMANENT', reason: 'INVALID_SUBSCRIPTION_KEYS', endpointGone: true });
    const big = await a.send(target, 'x'.repeat(5000), opts);
    expect(big).toEqual({ kind: 'PERMANENT', reason: 'PAYLOAD_TOO_LARGE' });
  });
});

describe('VapidWebPushAdapter key handling and secrecy', () => {
  it('key provider failure -> TRANSIENT VAPID_KEYS_UNAVAILABLE; nothing leaks', async () => {
    const seen: PushHttpRequest[] = [];
    const a = make({ status: 201, headers: {} }, seen, async () => {
      throw new Error(`secret store down ${VAPID_PRIVATE}`);
    });
    const out = await a.send(target, SECRET_PAYLOAD, opts);
    expect(out).toEqual({ kind: 'TRANSIENT', reason: 'VAPID_KEYS_UNAVAILABLE' });
    const json = JSON.stringify(out);
    expect(json).not.toContain(SECRET_PAYLOAD);
    expect(json).not.toContain(VAPID_PRIVATE);
    expect(seen).toHaveLength(0);
  });

  it('malformed private key -> TRANSIENT VAPID_KEYS_UNAVAILABLE without key text', async () => {
    const a = make({ status: 201, headers: {} }, [], async () => ({
      publicKey: VAPID_PUBLIC,
      privateKey: 'bm90LWEta2V5',
    }));
    const out = await a.send(target, SECRET_PAYLOAD, opts);
    expect(out).toEqual({ kind: 'TRANSIENT', reason: 'VAPID_KEYS_UNAVAILABLE' });
  });

  it('results never contain payload or private key on any path', async () => {
    for (const status of [201, 404, 429, 500, 400]) {
      const out = await make({ status, headers: {} }).send(target, SECRET_PAYLOAD, opts);
      const j = JSON.stringify(out);
      expect(j).not.toContain(SECRET_PAYLOAD);
      expect(j).not.toContain(VAPID_PRIVATE);
    }
  });

  it('sends RFC 8030/8291/8292 headers and an encrypted body', async () => {
    const seen: PushHttpRequest[] = [];
    await make({ status: 201, headers: {} }, seen).send(target, SECRET_PAYLOAD, {
      idempotencyKey: 'notif-123',
      urgent: true,
    });
    const req = seen[0]!;
    expect(req.url.href).toBe(target.endpoint);
    const h = req.headers;
    expect(h['Authorization']).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/);
    expect(h['Authorization']).toContain(`k=${VAPID_PUBLIC}`);
    expect(h['Content-Encoding']).toBe('aes128gcm');
    expect(h['TTL']).toBe('86400');
    expect(h['Urgency']).toBe('high');
    expect(h['Topic']).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const jwt = /t=([^,]+),/.exec(h['Authorization']!)![1]!;
    const claims = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString()) as {
      aud: string;
      exp: number;
      sub: string;
    };
    expect(claims.aud).toBe('https://push.example.com');
    expect(claims.exp).toBe(Math.floor(NOW / 1000) + 12 * 3600);
    expect(claims.sub).toBe('mailto:ops@example.com');
    expect(req.body.includes(Buffer.from(SECRET_PAYLOAD))).toBe(false);
    expect(req.body.length).toBeGreaterThan(86);
  });

  it('normal urgency and custom TTL; Topic stable per idempotency key', async () => {
    const seen: PushHttpRequest[] = [];
    const a = new VapidWebPushAdapter({
      keys: async () => ({ publicKey: VAPID_PUBLIC, privateKey: VAPID_PRIVATE }),
      subject: 'mailto:ops@example.com',
      ttlSeconds: 60,
      now: () => NOW,
      transport: async (r) => {
        seen.push(r);
        return { status: 201, headers: {} };
      },
    });
    await a.send(target, 'p', opts);
    await a.send(target, 'p', opts);
    expect(seen[0]!.headers['Urgency']).toBe('normal');
    expect(seen[0]!.headers['TTL']).toBe('60');
    expect(seen[0]!.headers['Topic']).toBe(seen[1]!.headers['Topic']);
  });
});
