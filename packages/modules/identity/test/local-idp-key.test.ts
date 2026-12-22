// Unit tests: LocalIdentityProvider with a shared privateKeyPem (api + worker must verify each other's tokens).
import { generateKeyPairSync, type KeyObject } from 'node:crypto';

import { uuidv7 } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import { OidcTokenVerifier, type Jwk } from '../domain/token-verifier.js';
import { LocalIdentityProvider } from '../infrastructure/local-idp.js';

const ISS = 'https://idp.local.test/tenants';
const AUD = 'ems-api';
const NOW = Date.parse('2026-12-15T10:00:00Z');
const T = uuidv7();
const ident = { sub: 'user-1', tid: T, orgId: 'org_1', email: 'a@b.co' };

const pem = (k: { privateKey: KeyObject }) =>
  k.privateKey.export({ format: 'pem', type: 'pkcs8' }) as string;
const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const mk = (privateKeyPem?: string) =>
  new LocalIdentityProvider({
    issuer: ISS,
    audience: AUD,
    now: () => NOW,
    ...(privateKeyPem === undefined ? {} : { privateKeyPem }),
  });

describe('LocalIdentityProvider privateKeyPem', () => {
  it('two providers from the same PEM publish identical JWKS', async () => {
    const p = pem(ec);
    const [a, b] = [mk(p), mk(p)];
    expect(await a.jwks()).toEqual(await b.jwks());
    const { keys } = await a.jwks();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({
      kty: 'EC',
      crv: 'P-256',
      alg: 'ES256',
      use: 'sig',
      kid: 'local-1',
    });
    expect(keys[0]).not.toHaveProperty('d'); // never leak the private scalar
  });

  it('a token minted by one provider verifies against the other provider JWKS', async () => {
    const p = pem(ec);
    const minter = mk(p);
    const other = mk(p);
    const verifier = new OidcTokenVerifier({
      tenant: {
        issuer: ISS,
        audience: AUD,
        jwks: { fetch: async () => ({ keys: (await other.jwks()).keys as Jwk[] }) },
      },
      now: () => NOW,
    });
    const claims = await verifier.verifyTenant(minter.mint(ident, { sid: 'sid-9' }));
    expect(claims).toMatchObject({ sub: 'user-1', tid: T, orgId: 'org_1', sid: 'sid-9' });
  });

  it('providers without a shared PEM have different keys and do not verify each other', async () => {
    const a = mk();
    const b = mk();
    expect(await a.jwks()).not.toEqual(await b.jwks());
    const verifier = new OidcTokenVerifier({
      tenant: {
        issuer: ISS,
        audience: AUD,
        jwks: { fetch: async () => ({ keys: (await b.jwks()).keys as Jwk[] }) },
      },
      now: () => NOW,
    });
    await expect(verifier.verifyTenant(a.mint(ident))).rejects.toThrow();
  });

  it('rejects a non-EC key (RSA) and a non-P-256 EC key (P-384)', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' });
    expect(() => mk(pem(rsa))).toThrow(/EC P-256/);
    expect(() => mk(pem(p384))).toThrow(/EC P-256/);
  });

  it('rejects garbage PEM text', () => {
    expect(() => mk('not a pem')).toThrow();
  });
});
