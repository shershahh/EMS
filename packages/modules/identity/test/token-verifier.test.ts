import { createSign, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';

import { uuidv7 } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import {
  JWKS_REFETCH_COOLDOWN_MS,
  OidcTokenVerifier,
  TokenError,
  bearerToken,
  type Jwk,
  type JwksSource,
} from '../domain/token-verifier.js';

const ISS = 'https://idp.example.test/tenants';
const PISS = 'https://idp.example.test/platform';
const AUD = 'ems-api';
const NOW = Date.parse('2026-12-15T10:00:00Z');
const T = uuidv7();

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = (k: KeyObject, kid: string): Jwk =>
  ({ ...k.export({ format: 'jwk' }), kid, use: 'sig' }) as Jwk;

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function mint(
  claims: Record<string, unknown>,
  o: { alg?: string; kid?: string; key?: KeyObject; header?: Record<string, unknown> } = {},
): string {
  const alg = o.alg ?? 'RS256';
  const header = b64({ alg, kid: o.kid ?? 'rsa-1', typ: 'JWT', ...o.header });
  const body = b64(claims);
  const data = Buffer.from(`${header}.${body}`);
  let sig: Buffer;
  if (alg === 'ES256')
    sig = sign('sha256', data, { key: o.key ?? ec.privateKey, dsaEncoding: 'ieee-p1363' });
  else if (alg === 'RS256')
    sig = createSign('RSA-SHA256')
      .update(data)
      .sign(o.key ?? rsa.privateKey);
  else sig = Buffer.from('x');
  return `${header}.${body}.${sig.toString('base64url')}`;
}
const iat = Math.floor(NOW / 1000);
const tenantClaims = (extra: Record<string, unknown> = {}) => ({
  iss: ISS,
  aud: AUD,
  sub: 'user-1',
  iat,
  exp: iat + 300,
  tid: T,
  org_id: 'org_1',
  amr: ['pwd'],
  auth_time: iat - 10,
  sid: 'sid-1',
  ...extra,
});
const platformClaims = (extra: Record<string, unknown> = {}) => ({
  iss: PISS,
  aud: AUD,
  sub: 'op-sub',
  iat,
  exp: iat + 300,
  realm: 'platform',
  amr: ['pwd', 'mfa'],
  auth_time: iat - 5,
  sid: 's',
  ...extra,
});

function setup(keys: Jwk[] = [jwk(rsa.publicKey, 'rsa-1'), jwk(ec.publicKey, 'ec-1')]) {
  let fetches = 0;
  let current = keys;
  let fail = false;
  let now = NOW;
  const src: JwksSource = {
    fetch: () => {
      fetches += 1;
      return fail ? Promise.reject(new Error('down')) : Promise.resolve({ keys: current });
    },
  };
  const v = new OidcTokenVerifier({
    tenant: { issuer: ISS, audience: AUD, jwks: src },
    platform: { issuer: PISS, audience: AUD, jwks: src },
    now: () => now,
  });
  return {
    v,
    fetches: () => fetches,
    setKeys: (k: Jwk[]) => (current = k),
    setFail: (f: boolean) => (fail = f),
    advance: (ms: number) => (now += ms),
  };
}
const reason = async (p: Promise<unknown>) =>
  p.then(
    () => 'OK',
    (e: unknown) => (e instanceof TokenError ? `${e.code}:${e.reason}` : String(e)),
  );

describe('OIDC access-token verification (R0 LLD §5.4.2)', () => {
  it('accepts a valid tenant token (RS256 and ES256) and returns only verified claims', async () => {
    const { v } = setup();
    const c = await v.verifyTenant(mint(tenantClaims()));
    expect(c).toMatchObject({
      realm: 'tenant',
      sub: 'user-1',
      tid: T,
      orgId: 'org_1',
      sid: 'sid-1',
    });
    await expect(
      v.verifyTenant(mint(tenantClaims(), { alg: 'ES256', kid: 'ec-1' })),
    ).resolves.toMatchObject({ tid: T });
  });

  it('accepts a platform token with realm=platform, no tid and amr∋mfa', async () => {
    const { v } = setup();
    await expect(v.verifyPlatform(mint(platformClaims()))).resolves.toMatchObject({
      realm: 'platform',
      sub: 'op-sub',
    });
  });

  it.each([
    [
      'alg none',
      () => `${b64({ alg: 'none', kid: 'rsa-1' })}.${b64(tenantClaims())}.x`,
      'ALGORITHM',
    ],
    ['HS256 (key confusion)', () => mint(tenantClaims(), { alg: 'HS256' }), 'ALGORITHM'],
    [
      'ES256 header on an RSA kid',
      () => mint(tenantClaims(), { alg: 'ES256', kid: 'rsa-1' }),
      'ALGORITHM',
    ],
    ['signed by another key', () => mint(tenantClaims(), { key: other.privateKey }), 'SIGNATURE'],
    [
      'tampered payload',
      () => {
        const t = mint(tenantClaims()).split('.');
        return `${t[0]}.${b64(tenantClaims({ tid: uuidv7() }))}.${t[2]}`;
      },
      'SIGNATURE',
    ],
    ['wrong issuer', () => mint(tenantClaims({ iss: 'https://evil' })), 'ISSUER'],
    ['wrong audience', () => mint(tenantClaims({ aud: 'other-api' })), 'AUDIENCE'],
    [
      'expired (beyond skew)',
      () => mint(tenantClaims({ iat: iat - 600, exp: iat - 301 })),
      'EXPIRED',
    ],
    [
      'issued in the future',
      () => mint(tenantClaims({ iat: iat + 120, exp: iat + 300 })),
      'NOT_YET_VALID',
    ],
    ['lifetime > 5 min', () => mint(tenantClaims({ exp: iat + 301 })), 'LIFETIME'],
    ['no kid', () => mint(tenantClaims(), { header: { kid: '' } }), 'UNKNOWN_KID'],
    ['unknown kid', () => mint(tenantClaims(), { kid: 'nope' }), 'UNKNOWN_KID'],
    ['missing tid', () => mint(tenantClaims({ tid: undefined })), 'CLAIMS'],
    ['tid not a uuid', () => mint(tenantClaims({ tid: 'abc' })), 'CLAIMS'],
    ['missing sid', () => mint(tenantClaims({ sid: undefined })), 'CLAIMS'],
    [
      'platform realm token on a tenant route',
      () => mint(tenantClaims({ realm: 'platform' })),
      'REALM',
    ],
    ['garbage', () => 'a.b', 'MALFORMED'],
  ])('rejects %s as AUTH_TOKEN_INVALID', async (_n, make, why) => {
    expect(await reason(setup().v.verifyTenant(make()))).toBe(`AUTH_TOKEN_INVALID:${why}`);
  });

  it('platform: a tenant token (no realm) / a tid / missing mfa are refused; missing mfa asks for step-up', async () => {
    const { v } = setup();
    expect(await reason(v.verifyPlatform(mint(tenantClaims({ iss: PISS }))))).toBe(
      'AUTH_TOKEN_INVALID:REALM',
    );
    expect(await reason(v.verifyPlatform(mint(platformClaims({ tid: T }))))).toBe(
      'AUTH_TOKEN_INVALID:REALM',
    );
    expect(await reason(v.verifyPlatform(mint(platformClaims({ amr: ['pwd'] }))))).toBe(
      'AUTH_STEP_UP_REQUIRED:CLAIMS',
    );
  });

  it('JWKS: cached 10 min; a rotated key is picked up on an unknown kid, at most once per 30 s', async () => {
    const s = setup([jwk(rsa.publicKey, 'rsa-1')]);
    await s.v.verifyTenant(mint(tenantClaims()));
    await s.v.verifyTenant(mint(tenantClaims()));
    expect(s.fetches()).toBe(1);
    // a forged kid cannot amplify into JWKS fetches
    for (let i = 0; i < 20; i++)
      await reason(s.v.verifyTenant(mint(tenantClaims(), { kid: `x${String(i)}` })));
    expect(s.fetches()).toBe(1);
    s.advance(JWKS_REFETCH_COOLDOWN_MS);
    s.setKeys([jwk(rsa.publicKey, 'rsa-1'), jwk(other.publicKey, 'rsa-2')]);
    await expect(
      s.v.verifyTenant(mint(tenantClaims(), { kid: 'rsa-2', key: other.privateKey })),
    ).resolves.toBeTruthy();
    expect(s.fetches()).toBe(2);
  });

  it('JWKS outage: cached keys keep working; a cold verifier fails closed', async () => {
    const s = setup();
    await s.v.verifyTenant(mint(tenantClaims()));
    s.setFail(true);
    s.advance(11 * 60_000); // TTL passed
    const late = mint(tenantClaims({ iat: iat + 660, exp: iat + 960 }));
    await expect(s.v.verifyTenant(late)).resolves.toBeTruthy();
    const cold = setup();
    cold.setFail(true);
    expect(await reason(cold.v.verifyTenant(mint(tenantClaims())))).toBe(
      'AUTH_TOKEN_INVALID:JWKS_UNAVAILABLE',
    );
  });

  it('bearerToken: missing → AUTH_TOKEN_MISSING, wrong scheme → invalid', () => {
    expect(bearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
    expect(() => bearerToken(undefined)).toThrow(/AUTH_TOKEN_MISSING/);
    expect(() => bearerToken('Basic abc')).toThrow(TokenError);
  });
});
