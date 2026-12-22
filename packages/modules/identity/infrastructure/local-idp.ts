// Deterministic local / dev identity provider (D-06): an in-memory IdentityProviderPort for tests and local runs with
// no network and no vendor. It speaks the same contract as a real IdP — signed ES256 access tokens carrying the
// §5.4.2 claim set (exp ≤ 5 min), one-shot authorization codes with PKCE S256, rotating refresh tokens — so the
// real `OidcTokenVerifier`, `SessionService` and SCIM flows run unchanged against it. NOT for production: state is
// process-local and `issueCode` stands in for the interactive login.
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from 'node:crypto';

import { ProblemError } from '@ems/kernel';

import type { JsonWebKeySet } from '../domain/token-verifier.js';
import type { IdentityProviderPort, TokenSet } from '../ports/index.js';

export interface LocalIdentity {
  readonly sub: string;
  readonly tid: string;
  readonly orgId: string;
  readonly email: string;
  readonly emailVerified?: boolean;
  readonly amr?: readonly string[];
}

interface CodeEntry {
  identity: LocalIdentity;
  challenge: string;
  redirectUri: string;
  authTime: number;
}
interface RefreshEntry {
  identity: LocalIdentity;
  sid: string;
  authTime: number;
}

export interface LocalIdpOptions {
  readonly issuer: string;
  readonly audience: string;
  readonly now?: () => number;
  readonly kid?: string;
  /** PKCS8 PEM EC P-256 key shared across processes (api + worker); a fresh key per process when omitted. */
  readonly privateKeyPem?: string;
}

const b64 = (o: object | Buffer): string =>
  (Buffer.isBuffer(o) ? o : Buffer.from(JSON.stringify(o))).toString('base64url');

export class LocalIdentityProvider implements IdentityProviderPort {
  readonly vendor = 'local';
  /** Management calls recorded for assertions. */
  readonly calls = {
    invitations: [] as {
      orgExternalId: string;
      email: string;
      locale: string;
      redirectUri: string;
    }[],
    blocked: new Map<string, boolean>(),
    revokedUsers: [] as { orgExternalId: string; subject: string }[],
    revokedTenants: [] as string[],
    saml: [] as unknown[],
    mfa: [] as { orgExternalId: string; required: boolean }[],
  };
  private readonly priv: KeyObject;
  private readonly pub: KeyObject;
  private readonly kid: string;
  private readonly now: () => number;
  private readonly codes = new Map<string, CodeEntry>();
  private readonly refreshTokens = new Map<string, RefreshEntry>();

  constructor(private readonly o: LocalIdpOptions) {
    if (o.privateKeyPem !== undefined) {
      const priv = createPrivateKey(o.privateKeyPem);
      if (priv.asymmetricKeyType !== 'ec' || priv.asymmetricKeyDetails?.namedCurve !== 'prime256v1')
        throw new Error('LocalIdentityProvider privateKeyPem must be an EC P-256 (ES256) key');
      this.priv = priv;
      this.pub = createPublicKey(priv);
    } else {
      const kp = generateKeyPairSync('ec', { namedCurve: 'P-256' });
      this.priv = kp.privateKey;
      this.pub = kp.publicKey;
    }
    this.kid = o.kid ?? 'local-1';
    this.now = o.now ?? Date.now;
  }

  jwks(): Promise<JsonWebKeySet> {
    const jwk = this.pub.export({ format: 'jwk' });
    return Promise.resolve({
      keys: [{ ...jwk, kty: 'EC', kid: this.kid, use: 'sig', alg: 'ES256' }],
    });
  }

  /** Stands in for the hosted login page: returns the one-shot code the browser would carry back. */
  issueCode(identity: LocalIdentity, pkce: { codeChallenge: string; redirectUri: string }): string {
    const code = randomBytes(24).toString('base64url');
    this.codes.set(code, {
      identity,
      challenge: pkce.codeChallenge,
      redirectUri: pkce.redirectUri,
      authTime: Math.floor(this.now() / 1000),
    });
    return code;
  }

  /** RFC 7636 S256 challenge for a verifier (test helper). */
  static challengeOf(verifier: string): string {
    return createHash('sha256').update(verifier, 'ascii').digest('base64url');
  }

  /** A signed access token for `identity`; `overrides` replace claims (negative tests). */
  mint(
    identity: LocalIdentity,
    o: {
      sid?: string;
      authTime?: number;
      lifetimeSec?: number;
      overrides?: Record<string, unknown>;
    } = {},
  ): string {
    const iat = Math.floor(this.now() / 1000);
    const claims = {
      iss: this.o.issuer,
      aud: this.o.audience,
      sub: identity.sub,
      iat,
      exp: iat + (o.lifetimeSec ?? 300),
      tid: identity.tid,
      org_id: identity.orgId,
      amr: identity.amr ?? ['pwd'],
      auth_time: o.authTime ?? iat,
      sid: o.sid ?? `sid-${randomBytes(6).toString('hex')}`,
      ...o.overrides,
    };
    const head = b64({ alg: 'ES256', typ: 'JWT', kid: this.kid });
    const body = b64(claims);
    const sig = sign('sha256', Buffer.from(`${head}.${body}`), {
      key: this.priv,
      dsaEncoding: 'ieee-p1363',
    });
    return `${head}.${body}.${b64(sig)}`;
  }

  exchangeCode(c: { code: string; codeVerifier: string; redirectUri: string }): Promise<TokenSet> {
    const e = this.codes.get(c.code);
    this.codes.delete(c.code); // single use, also on failure
    if (
      !e ||
      e.redirectUri !== c.redirectUri ||
      LocalIdentityProvider.challengeOf(c.codeVerifier) !== e.challenge ||
      this.calls.blocked.get(e.identity.sub) === true
    )
      return Promise.reject(new ProblemError('AUTH_TOKEN_INVALID'));
    return Promise.resolve(
      this.issue(e.identity, `sid-${randomBytes(6).toString('hex')}`, e.authTime),
    );
  }

  refresh(r: { refreshToken: string }): Promise<TokenSet> {
    const e = this.refreshTokens.get(r.refreshToken);
    this.refreshTokens.delete(r.refreshToken); // rotation
    if (!e || this.calls.blocked.get(e.identity.sub) === true)
      return Promise.reject(new ProblemError('AUTH_TOKEN_INVALID'));
    return Promise.resolve(this.issue(e.identity, e.sid, e.authTime));
  }

  revokeRefreshToken(r: { refreshToken: string }): Promise<void> {
    this.refreshTokens.delete(r.refreshToken);
    return Promise.resolve();
  }

  private issue(identity: LocalIdentity, sid: string, authTime: number): TokenSet {
    const refreshToken = randomBytes(32).toString('base64url');
    this.refreshTokens.set(refreshToken, { identity, sid, authTime });
    return {
      accessToken: this.mint(identity, { sid, authTime }),
      refreshToken,
      expiresIn: 300,
      email: identity.email,
      emailVerified: identity.emailVerified ?? true,
    };
  }

  // ------------------------------------------------------------------------------------------- management
  createOrganization(t: { tenantId: string; displayName: string }) {
    return Promise.resolve({ orgExternalId: `org_${t.tenantId}` });
  }
  inviteUser(i: {
    orgExternalId: string;
    email: string;
    locale: 'en' | 'hi';
    redirectUri: string;
  }) {
    this.calls.invitations.push(i);
    return Promise.resolve({ invitationId: `inv_${String(this.calls.invitations.length)}` });
  }
  setUserBlocked(u: { orgExternalId: string; subject: string; blocked: boolean }) {
    this.calls.blocked.set(u.subject, u.blocked);
    return Promise.resolve();
  }
  revokeUserSessions(u: { orgExternalId: string; subject: string }) {
    this.calls.revokedUsers.push(u);
    for (const [t, e] of this.refreshTokens)
      if (e.identity.sub === u.subject) this.refreshTokens.delete(t);
    return Promise.resolve();
  }
  revokeTenantSessions(t: { orgExternalId: string }) {
    this.calls.revokedTenants.push(t.orgExternalId);
    for (const [k, e] of this.refreshTokens)
      if (e.identity.orgId === t.orgExternalId) this.refreshTokens.delete(k);
    return Promise.resolve();
  }
  configureSamlFederation(f: unknown) {
    this.calls.saml.push(f);
    return Promise.resolve();
  }
  setMfaPolicy(p: { orgExternalId: string; required: boolean }) {
    this.calls.mfa.push(p);
    return Promise.resolve();
  }
}
