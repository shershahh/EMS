// Unit: HmacWebhookVerifier (API-055), LocalIdentityProvider (D-06), OidcIdentityProvider (generic adapter).
import { createHmac } from 'node:crypto';

import { isProblemError } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import { JWKS_TTL_MS } from '../domain/token-verifier.js';
import {
  HmacWebhookVerifier,
  WEBHOOK_TOLERANCE_SECONDS,
} from '../infrastructure/hmac-webhook-verifier.js';
import { LocalIdentityProvider } from '../infrastructure/local-idp.js';
import { OidcIdentityProvider } from '../infrastructure/oidc-idp.js';

const codeOf = async (p: Promise<unknown> | (() => unknown)): Promise<string> => {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (e) {
    return isProblemError(e) ? e.code : `non-problem:${String(e)}`;
  }
  return 'NO_ERROR';
};

describe('HmacWebhookVerifier', () => {
  const NOW = new Date('2026-12-15T10:00:00Z');
  const nowSec = Math.floor(NOW.getTime() / 1000);
  const body = Buffer.from('{"eventId":"e1"}');
  const sign = (secret: string, ts: number, raw: Buffer = body) =>
    createHmac('sha256', secret)
      .update(`${String(ts)}.`)
      .update(raw)
      .digest('hex');
  const hdr = (sig: string, ts: number | string) => ({
    'x-ems-webhook-signature': sig,
    'x-ems-webhook-timestamp': String(ts),
  });
  const v = new HmacWebhookVerifier(() => ['new-secret', 'old-secret']);
  const run = (headers: Record<string, string | undefined>, raw = body, now = NOW) =>
    codeOf(() => v.verify({ provider: 'idp', rawBody: raw, headers, now }));

  it('accepts a valid signature from the current and the previous (rotation) secret', async () => {
    expect(await run(hdr(sign('new-secret', nowSec), nowSec))).toBe('NO_ERROR');
    expect(await run(hdr(sign('old-secret', nowSec), nowSec))).toBe('NO_ERROR');
  });

  it('rejects wrong secret, tampered body, and uppercase-hex is still compared as hex', async () => {
    expect(await run(hdr(sign('other', nowSec), nowSec))).toBe('INTEGRATION_SIGNATURE_INVALID');
    expect(
      await run(hdr(sign('new-secret', nowSec), nowSec), Buffer.from('{"eventId":"e2"}')),
    ).toBe('INTEGRATION_SIGNATURE_INVALID');
    expect(await run(hdr(sign('new-secret', nowSec).toUpperCase(), nowSec))).toBe('NO_ERROR');
  });

  it('binds the timestamp into the MAC (replaying a signature under another timestamp fails)', async () => {
    const sig = sign('new-secret', nowSec);
    expect(await run(hdr(sig, nowSec + 1))).toBe('INTEGRATION_SIGNATURE_INVALID');
  });

  it('enforces the +-5 minute window at the boundary', async () => {
    for (const off of [-WEBHOOK_TOLERANCE_SECONDS, WEBHOOK_TOLERANCE_SECONDS]) {
      const ts = nowSec + off;
      expect(await run(hdr(sign('new-secret', ts), ts))).toBe('NO_ERROR');
    }
    for (const off of [-WEBHOOK_TOLERANCE_SECONDS - 1, WEBHOOK_TOLERANCE_SECONDS + 1]) {
      const ts = nowSec + off;
      expect(await run(hdr(sign('new-secret', ts), ts))).toBe('INTEGRATION_SIGNATURE_INVALID');
    }
  });

  it('rejects missing / malformed headers and a provider without secrets (fail closed)', async () => {
    expect(await run({})).toBe('INTEGRATION_SIGNATURE_INVALID');
    expect(await run({ 'x-ems-webhook-timestamp': String(nowSec) })).toBe(
      'INTEGRATION_SIGNATURE_INVALID',
    );
    expect(await run(hdr('zz'.repeat(32), nowSec))).toBe('INTEGRATION_SIGNATURE_INVALID');
    expect(await run(hdr('ab', nowSec))).toBe('INTEGRATION_SIGNATURE_INVALID');
    expect(await run(hdr(sign('new-secret', nowSec), 'abc'))).toBe('INTEGRATION_SIGNATURE_INVALID');
    const none = new HmacWebhookVerifier(() => []);
    expect(
      await codeOf(() =>
        none.verify({
          provider: 'idp',
          rawBody: body,
          headers: hdr(sign('new-secret', nowSec), nowSec),
          now: NOW,
        }),
      ),
    ).toBe('INTEGRATION_SIGNATURE_INVALID');
  });
});

describe('LocalIdentityProvider', () => {
  const T = '0193e0a0-0000-7000-8000-0000000000a1';
  const id = { sub: 'u1', tid: T, orgId: 'org_1', email: 'u1@example.com' };
  const verifier = 'v'.repeat(43);
  const redirectUri = 'https://app.test/cb';
  const mk = () => new LocalIdentityProvider({ issuer: 'https://idp.test/', audience: 'ems-api' });
  const code = (idp: LocalIdentityProvider) =>
    idp.issueCode(id, { codeChallenge: LocalIdentityProvider.challengeOf(verifier), redirectUri });

  it('exchanges a code once; PKCE mismatch, redirect mismatch and replay are refused', async () => {
    const idp = mk();
    const c = code(idp);
    const ts = await idp.exchangeCode({ code: c, codeVerifier: verifier, redirectUri });
    expect(ts.refreshToken).toBeTruthy();
    expect(ts.email).toBe('u1@example.com');
    expect(ts.emailVerified).toBe(true);
    expect(await codeOf(idp.exchangeCode({ code: c, codeVerifier: verifier, redirectUri }))).toBe(
      'AUTH_TOKEN_INVALID',
    );
    const c2 = code(idp);
    expect(
      await codeOf(idp.exchangeCode({ code: c2, codeVerifier: 'w'.repeat(43), redirectUri })),
    ).toBe('AUTH_TOKEN_INVALID');
    // single use even after a failed attempt
    expect(await codeOf(idp.exchangeCode({ code: c2, codeVerifier: verifier, redirectUri }))).toBe(
      'AUTH_TOKEN_INVALID',
    );
    const c3 = code(idp);
    expect(
      await codeOf(
        idp.exchangeCode({ code: c3, codeVerifier: verifier, redirectUri: 'https://evil/cb' }),
      ),
    ).toBe('AUTH_TOKEN_INVALID');
  });

  it('rotates refresh tokens: the old one dies, the session id is stable', async () => {
    const idp = mk();
    const ts = await idp.exchangeCode({
      code: code(idp),
      codeVerifier: verifier,
      redirectUri,
    });
    const claims = (t: string) =>
      JSON.parse(Buffer.from(t.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<
        string,
        unknown
      >;
    const next = await idp.refresh({ refreshToken: ts.refreshToken as string });
    expect(next.refreshToken).not.toBe(ts.refreshToken);
    expect(claims(next.accessToken)['sid']).toBe(claims(ts.accessToken)['sid']);
    expect(await codeOf(idp.refresh({ refreshToken: ts.refreshToken as string }))).toBe(
      'AUTH_TOKEN_INVALID',
    );
  });

  it('blocking a subject stops code exchange and refresh; revokeUserSessions kills its refresh tokens', async () => {
    const idp = mk();
    const ts = await idp.exchangeCode({ code: code(idp), codeVerifier: verifier, redirectUri });
    await idp.revokeUserSessions({ orgExternalId: 'org_1', subject: 'u1' });
    expect(await codeOf(idp.refresh({ refreshToken: ts.refreshToken as string }))).toBe(
      'AUTH_TOKEN_INVALID',
    );
    const c = code(idp);
    await idp.setUserBlocked({ orgExternalId: 'org_1', subject: 'u1', blocked: true });
    expect(await codeOf(idp.exchangeCode({ code: c, codeVerifier: verifier, redirectUri }))).toBe(
      'AUTH_TOKEN_INVALID',
    );
    expect(idp.calls.revokedUsers).toEqual([{ orgExternalId: 'org_1', subject: 'u1' }]);
  });

  it('revokeTenantSessions only drops the tenant org refresh tokens', async () => {
    const idp = mk();
    const other = { ...id, sub: 'u2', orgId: 'org_2' };
    const a = await idp.exchangeCode({ code: code(idp), codeVerifier: verifier, redirectUri });
    const bCode = idp.issueCode(other, {
      codeChallenge: LocalIdentityProvider.challengeOf(verifier),
      redirectUri,
    });
    const b = await idp.exchangeCode({ code: bCode, codeVerifier: verifier, redirectUri });
    await idp.revokeTenantSessions({ orgExternalId: 'org_1' });
    expect(await codeOf(idp.refresh({ refreshToken: a.refreshToken as string }))).toBe(
      'AUTH_TOKEN_INVALID',
    );
    expect(
      (await idp.refresh({ refreshToken: b.refreshToken as string })).accessToken,
    ).toBeTruthy();
  });

  it('revokeRefreshToken is idempotent and publishes an ES256 JWKS carrying the kid', async () => {
    const idp = mk();
    await idp.revokeRefreshToken({ refreshToken: 'never-issued' });
    const { keys } = await idp.jwks();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ kty: 'EC', kid: 'local-1', alg: 'ES256' });
    expect(keys[0]).not.toHaveProperty('d'); // no private material
  });

  it('records management calls and mints claim overrides for negative tests', async () => {
    const idp = mk();
    expect(await idp.createOrganization({ tenantId: T, displayName: 'x' })).toEqual({
      orgExternalId: `org_${T}`,
    });
    await idp.inviteUser({ orgExternalId: 'o', email: 'a@b.co', locale: 'hi', redirectUri: 'r' });
    expect(idp.calls.invitations).toHaveLength(1);
    const tok = idp.mint(id, { overrides: { tid: 'forged' } });
    expect(JSON.parse(Buffer.from(tok.split('.')[1] ?? '', 'base64url').toString())['tid']).toBe(
      'forged',
    );
  });
});

describe('OidcIdentityProvider', () => {
  const ISS = 'https://idp.example.test';
  const doc = (over: Record<string, unknown> = {}) => ({
    issuer: ISS,
    token_endpoint: `${ISS}/token`,
    jwks_uri: `${ISS}/jwks`,
    revocation_endpoint: `${ISS}/revoke`,
    ...over,
  });
  interface Call {
    url: string;
    method: string;
    body: string;
  }
  function harness(routes: Record<string, () => Response>) {
    const calls: Call[] = [];
    const f = ((url: string | URL, init?: RequestInit) => {
      const u = String(url);
      calls.push({
        url: u,
        method: init?.method ?? 'GET',
        body: init?.body ? String(init.body) : '',
      });
      const r = routes[u];
      return Promise.resolve(r ? r() : new Response('nf', { status: 404 }));
    }) as unknown as typeof fetch;
    return { f, calls };
  }
  const json = (o: unknown, status = 200) =>
    new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  const idToken = (claims: Record<string, unknown>) =>
    `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const cfg = (f: typeof fetch, over: Record<string, unknown> = {}) => ({
    issuer: ISS,
    clientId: 'ems',
    fetch: f,
    ...over,
  });

  it('runs discovery once, posts PKCE code exchange with client_id and parses tokens + id_token e-mail', async () => {
    let n = 0;
    const { f, calls } = harness({
      [`${ISS}/.well-known/openid-configuration`]: () => {
        n++;
        return json(doc());
      },
      [`${ISS}/token`]: () =>
        json({
          access_token: 'at',
          refresh_token: 'rt',
          expires_in: 120,
          id_token: idToken({
            iss: ISS,
            aud: 'ems',
            exp: Math.floor(Date.now() / 1000) + 300,
            email: 'U@Example.com',
            email_verified: true,
          }),
        }),
    });
    const idp = new OidcIdentityProvider(cfg(f, { clientSecret: 'shh' }));
    const ts = await idp.exchangeCode({
      code: 'c',
      codeVerifier: 'v',
      redirectUri: 'https://a/cb',
    });
    await idp.exchangeCode({ code: 'c2', codeVerifier: 'v', redirectUri: 'https://a/cb' });
    expect(n).toBe(1);
    expect(ts).toEqual({
      accessToken: 'at',
      refreshToken: 'rt',
      expiresIn: 120,
      email: 'U@Example.com',
      emailVerified: true,
    });
    const body = new URLSearchParams(calls.find((c) => c.url.endsWith('/token'))?.body);
    expect(Object.fromEntries(body)).toMatchObject({
      grant_type: 'authorization_code',
      code: 'c',
      code_verifier: 'v',
      redirect_uri: 'https://a/cb',
      client_id: 'ems',
      client_secret: 'shh',
    });
  });

  it('ignores an id_token with the wrong audience / issuer / expiry (no e-mail linking from it)', async () => {
    const exp = Math.floor(Date.now() / 1000) + 300;
    for (const claims of [
      { iss: ISS, aud: 'other', exp, email: 'a@b.co', email_verified: true },
      { iss: 'https://evil', aud: 'ems', exp, email: 'a@b.co', email_verified: true },
      { iss: ISS, aud: 'ems', exp: 1, email: 'a@b.co', email_verified: true },
    ]) {
      const { f } = harness({
        [`${ISS}/.well-known/openid-configuration`]: () => json(doc()),
        [`${ISS}/token`]: () => json({ access_token: 'at', id_token: idToken(claims) }),
      });
      const ts = await new OidcIdentityProvider(cfg(f)).exchangeCode({
        code: 'c',
        codeVerifier: 'v',
        redirectUri: 'r',
      });
      expect(ts.email).toBeUndefined();
      expect(ts.expiresIn).toBe(300);
    }
  });

  it('email_verified is only true when literally true', async () => {
    const { f } = harness({
      [`${ISS}/.well-known/openid-configuration`]: () => json(doc()),
      [`${ISS}/token`]: () =>
        json({
          access_token: 'at',
          id_token: idToken({
            iss: ISS,
            aud: ['x', 'ems'],
            exp: Math.floor(Date.now() / 1000) + 60,
            email: 'a@b.co',
            email_verified: 'true',
          }),
        }),
    });
    const ts = await new OidcIdentityProvider(cfg(f)).refresh({ refreshToken: 'r' });
    expect(ts.emailVerified).toBe(false);
  });

  it('maps token-endpoint 4xx to AUTH_TOKEN_INVALID and 5xx / 429 / network to INTEGRATION_PROVIDER_UNAVAILABLE', async () => {
    for (const [status, want] of [
      [400, 'AUTH_TOKEN_INVALID'],
      [401, 'AUTH_TOKEN_INVALID'],
      [500, 'INTEGRATION_PROVIDER_UNAVAILABLE'],
      [429, 'INTEGRATION_PROVIDER_UNAVAILABLE'],
    ] as const) {
      const { f } = harness({
        [`${ISS}/.well-known/openid-configuration`]: () => json(doc()),
        [`${ISS}/token`]: () => json({ error: 'invalid_grant', secret: 'leak' }, status),
      });
      expect(
        await codeOf(new OidcIdentityProvider(cfg(f)).refresh({ refreshToken: 'r' })),
        String(status),
      ).toBe(want);
    }
    const down = (() => Promise.reject(new TypeError('ECONNREFUSED'))) as unknown as typeof fetch;
    expect(await codeOf(new OidcIdentityProvider(cfg(down)).jwks())).toBe(
      'INTEGRATION_PROVIDER_UNAVAILABLE',
    );
  });

  it('refuses a discovery document for another issuer or with http endpoints (unless allowed)', async () => {
    const wrong = harness({
      [`${ISS}/.well-known/openid-configuration`]: () => json(doc({ issuer: 'https://evil' })),
    });
    expect(await codeOf(new OidcIdentityProvider(cfg(wrong.f)).jwks())).toBe(
      'INTEGRATION_PROVIDER_UNAVAILABLE',
    );
    const http = harness({
      [`${ISS}/.well-known/openid-configuration`]: () =>
        json(doc({ token_endpoint: 'http://idp.example.test/token' })),
      [`${ISS}/jwks`]: () => json({ keys: [] }),
    });
    expect(await codeOf(new OidcIdentityProvider(cfg(http.f)).jwks())).toBe(
      'INTEGRATION_PROVIDER_UNAVAILABLE',
    );
    expect(await new OidcIdentityProvider(cfg(http.f, { allowInsecureHttp: true })).jwks()).toEqual(
      { keys: [] },
    );
  });

  it('caches the JWKS for the TTL and refetches afterwards', async () => {
    let jw = 0;
    let t = 1_000_000;
    const { f } = harness({
      [`${ISS}/.well-known/openid-configuration`]: () => json(doc()),
      [`${ISS}/jwks`]: () => {
        jw++;
        return json({ keys: [{ kid: String(jw) }] });
      },
    });
    const idp = new OidcIdentityProvider(cfg(f, { now: () => t }));
    await idp.jwks();
    t += JWKS_TTL_MS - 1;
    await idp.jwks();
    expect(jw).toBe(1);
    t += 2;
    expect(((await idp.jwks()).keys[0] as { kid: string }).kid).toBe('2');
  });

  it('a malformed JWKS is refused; a failed discovery is retried next call', async () => {
    let ok = false;
    const { f } = harness({
      [`${ISS}/.well-known/openid-configuration`]: () =>
        ok ? json(doc()) : new Response('x', { status: 503 }),
      [`${ISS}/jwks`]: () => json({ nokeys: true }),
    });
    const idp = new OidcIdentityProvider(cfg(f));
    expect(await codeOf(idp.jwks())).toBe('INTEGRATION_PROVIDER_UNAVAILABLE');
    ok = true;
    expect(await codeOf(idp.jwks())).toBe('INTEGRATION_PROVIDER_UNAVAILABLE'); // reaches the bad JWKS
  });

  it('revokeRefreshToken posts RFC 7009 and fails closed without a revocation_endpoint', async () => {
    const withEp = harness({
      [`${ISS}/.well-known/openid-configuration`]: () => json(doc()),
      [`${ISS}/revoke`]: () => new Response('', { status: 200 }),
    });
    await new OidcIdentityProvider(cfg(withEp.f)).revokeRefreshToken({ refreshToken: 'rt' });
    const body = new URLSearchParams(withEp.calls.find((c) => c.url.endsWith('/revoke'))?.body);
    expect(body.get('token')).toBe('rt');
    expect(body.get('token_type_hint')).toBe('refresh_token');
    const none = harness({
      [`${ISS}/.well-known/openid-configuration`]: () => {
        const d = doc();
        delete (d as { revocation_endpoint?: string }).revocation_endpoint;
        return json(d);
      },
    });
    expect(
      await codeOf(
        new OidcIdentityProvider(cfg(none.f)).revokeRefreshToken({ refreshToken: 'rt' }),
      ),
    ).toBe('INTEGRATION_PROVIDER_UNAVAILABLE');
  });

  it('the default management half fails closed instead of pretending to act', async () => {
    const { f } = harness({});
    const idp = new OidcIdentityProvider(cfg(f));
    const args = { orgExternalId: 'o', subject: 's' };
    expect(await codeOf(idp.revokeUserSessions(args))).toBe('INTEGRATION_PROVIDER_UNAVAILABLE');
    expect(await codeOf(idp.setUserBlocked({ ...args, blocked: true }))).toBe(
      'INTEGRATION_PROVIDER_UNAVAILABLE',
    );
    expect(await codeOf(idp.revokeTenantSessions({ orgExternalId: 'o' }))).toBe(
      'INTEGRATION_PROVIDER_UNAVAILABLE',
    );
    expect(idp.vendor).toBe('oidc');
  });
});
