// HttpJwksSource (platform realm JWKS over HTTP): every failure mode throws so OidcTokenVerifier maps it to
// JWKS_UNAVAILABLE and fails closed. Injected-fetch cases plus one real loopback redirect.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { OidcTokenVerifier } from '@ems/identity';
import { afterAll, describe, expect, it } from 'vitest';

import { HttpJwksSource } from '../src/platform/http-jwks-source.js';

const URL_ = 'https://idp.example.test/jwks';
const KEYS = { keys: [{ kty: 'RSA', kid: 'k1', n: 'AQAB', e: 'AQAB' }] };
const MiB = 1_048_576;

const respond =
  (body: string, init: ResponseInit = { status: 200 }): typeof fetch =>
  () =>
    Promise.resolve(new Response(body, init));

describe('HttpJwksSource', () => {
  it('returns the key set on 200 and calls the configured URL with bounded options', async () => {
    const calls: { url: unknown; init: RequestInit | undefined }[] = [];
    const f: typeof fetch = (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(JSON.stringify(KEYS), { status: 200 }));
    };
    await expect(new HttpJwksSource(URL_, f).fetch()).resolves.toEqual(KEYS);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(URL_);
    expect(calls[0]!.init?.redirect).toBe('error');
    expect(calls[0]!.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('accepts a document just under the 1 MiB cap', async () => {
    const pad = 'a'.repeat(MiB - 64);
    const body = JSON.stringify({ keys: [], pad });
    expect(body.length).toBeLessThanOrEqual(MiB);
    await expect(new HttpJwksSource(URL_, respond(body)).fetch()).resolves.toMatchObject({
      keys: [],
    });
  });

  it.each([
    ['non-200 (503)', respond('down', { status: 503 }), /503/],
    ['non-200 (404)', respond('{}', { status: 404 }), /404/],
    ['not JSON', respond('<html>oops</html>'), undefined],
    ['JSON null', respond('null'), /no keys array/],
    ['JSON array', respond('[]'), /no keys array/],
    ['missing keys', respond('{"foo":1}'), /no keys array/],
    ['keys not an array', respond('{"keys":{"a":1}}'), /no keys array/],
  ])('throws on %s', async (_name, f, message) => {
    const p = new HttpJwksSource(URL_, f).fetch();
    if (message) await expect(p).rejects.toThrow(message);
    else await expect(p).rejects.toThrow();
  });

  it('throws on a network error', async () => {
    const f: typeof fetch = () => Promise.reject(new TypeError('fetch failed'));
    await expect(new HttpJwksSource(URL_, f).fetch()).rejects.toThrow('fetch failed');
  });

  it('throws on a body over 1 MiB', async () => {
    const body = JSON.stringify({ keys: [], pad: 'a'.repeat(MiB + 10) });
    await expect(new HttpJwksSource(URL_, respond(body)).fetch()).rejects.toThrow(/too large/);
  });

  it('aborts and throws when the endpoint never answers (5 s timeout)', async () => {
    const hang: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error), {
          once: true,
        });
      });
    const started = Date.now();
    await expect(new HttpJwksSource(URL_, hang).fetch()).rejects.toThrow();
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(4_000);
    expect(elapsed).toBeLessThan(9_000);
  }, 15_000);

  describe('real loopback server', () => {
    let server: Server | undefined;
    afterAll(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

    it('refuses to follow a redirect (never reaches the redirect target)', async () => {
      let targetHits = 0;
      server = createServer((req, res) => {
        if (req.url === '/target') {
          targetHits += 1;
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(KEYS));
        } else {
          res.writeHead(302, { location: '/target' }).end();
        }
      });
      await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
      const port = (server.address() as AddressInfo).port;
      await expect(
        new HttpJwksSource(`http://127.0.0.1:${String(port)}/jwks`).fetch(),
      ).rejects.toThrow();
      expect(targetHits).toBe(0);
    });

    it('serves the real document when no redirect is involved', async () => {
      const s2 = createServer((_q, res) => {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(KEYS));
      });
      await new Promise<void>((r) => s2.listen(0, '127.0.0.1', r));
      try {
        const port = (s2.address() as AddressInfo).port;
        await expect(
          new HttpJwksSource(`http://127.0.0.1:${String(port)}/jwks`).fetch(),
        ).resolves.toEqual(KEYS);
      } finally {
        await new Promise<void>((r) => s2.close(() => r()));
      }
    });
  });

  it('a failing source makes the verifier answer JWKS_UNAVAILABLE (fail closed)', async () => {
    const f: typeof fetch = () => Promise.reject(new TypeError('fetch failed'));
    const jwks = new HttpJwksSource(URL_, f);
    const verifier = new OidcTokenVerifier({
      tenant: { issuer: 'i', audience: 'a', jwks },
      platform: { issuer: 'i', audience: 'a', jwks },
    });
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1' })).toString('base64url');
    const token = `${header}.${Buffer.from('{}').toString('base64url')}.c2ln`;
    await expect(verifier.verifyPlatform(token)).rejects.toMatchObject({
      reason: 'JWKS_UNAVAILABLE',
    });
  });
});
