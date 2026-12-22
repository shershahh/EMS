// Generic OIDC adapter of IdentityProviderPort (D-06, OPEN-R0-02 vendor-neutral): discovery, Authorization Code +
// PKCE code exchange, refresh, revocation (RFC 7009) and the JWKS (cached 10 min). The management half of the port
// (organizations, invitations, blocking, tenant sessions, SAML, MFA policy) is vendor specific and EXTERNAL in R0:
// it is injected as `IdpManagement`; the default `UnsupportedIdpManagement` fails closed with
// INTEGRATION_PROVIDER_UNAVAILABLE and never pretends to have revoked anything. All HTTP goes through the injected
// `fetch` (the EgressClient with its host allowlist in production, LLD §12 SSRF rules).
import { ProblemError } from '@ems/kernel';

import { JWKS_TTL_MS, type JsonWebKeySet } from '../domain/token-verifier.js';
import type { IdentityProviderPort, TokenSet } from '../ports/index.js';

export type IdpManagement = Pick<
  IdentityProviderPort,
  | 'createOrganization'
  | 'inviteUser'
  | 'setUserBlocked'
  | 'revokeUserSessions'
  | 'revokeTenantSessions'
  | 'configureSamlFederation'
  | 'setMfaPolicy'
>;

const unsupported = (vendor: string): never => {
  throw new ProblemError('INTEGRATION_PROVIDER_UNAVAILABLE', {
    params: { provider: vendor },
    detail: 'This operation needs a vendor-specific identity-provider management adapter.',
    retryAfterSeconds: 60,
  });
};
export const UnsupportedIdpManagement = (vendor: string): IdpManagement => ({
  createOrganization: () => Promise.resolve().then(() => unsupported(vendor)),
  inviteUser: () => Promise.resolve().then(() => unsupported(vendor)),
  setUserBlocked: () => Promise.resolve().then(() => unsupported(vendor)),
  revokeUserSessions: () => Promise.resolve().then(() => unsupported(vendor)),
  revokeTenantSessions: () => Promise.resolve().then(() => unsupported(vendor)),
  configureSamlFederation: () => Promise.resolve().then(() => unsupported(vendor)),
  setMfaPolicy: () => Promise.resolve().then(() => unsupported(vendor)),
});

export interface OidcIdpConfig {
  readonly vendor?: string;
  readonly issuer: string;
  readonly clientId: string;
  /** Confidential clients only (client_secret_post). Public PKCE clients omit it. */
  readonly clientSecret?: string;
  readonly fetch: typeof fetch;
  readonly management?: IdpManagement;
  /** Permit `http://` endpoints (local development only). */
  readonly allowInsecureHttp?: boolean;
  readonly now?: () => number;
  readonly timeoutMs?: number;
}

interface Discovery {
  token_endpoint: string;
  jwks_uri: string;
  revocation_endpoint?: string;
}
const MAX_BODY = 1_048_576;

export class OidcIdentityProvider implements IdentityProviderPort {
  readonly vendor: string;
  private discovery: Promise<Discovery> | null = null;
  private jwksCache: { at: number; set: JsonWebKeySet } | null = null;
  private readonly mgmt: IdpManagement;
  private readonly now: () => number;

  constructor(private readonly c: OidcIdpConfig) {
    this.vendor = c.vendor ?? 'oidc';
    this.mgmt = c.management ?? UnsupportedIdpManagement(this.vendor);
    this.now = c.now ?? Date.now;
  }

  // ----------------------------------------------------------------------------------------------- management
  createOrganization: IdentityProviderPort['createOrganization'] = (t) =>
    this.mgmt.createOrganization(t);
  inviteUser: IdentityProviderPort['inviteUser'] = (i) => this.mgmt.inviteUser(i);
  setUserBlocked: IdentityProviderPort['setUserBlocked'] = (u) => this.mgmt.setUserBlocked(u);
  revokeUserSessions: IdentityProviderPort['revokeUserSessions'] = (u) =>
    this.mgmt.revokeUserSessions(u);
  revokeTenantSessions: IdentityProviderPort['revokeTenantSessions'] = (t) =>
    this.mgmt.revokeTenantSessions(t);
  configureSamlFederation: IdentityProviderPort['configureSamlFederation'] = (f) =>
    this.mgmt.configureSamlFederation(f);
  setMfaPolicy: IdentityProviderPort['setMfaPolicy'] = (p) => this.mgmt.setMfaPolicy(p);

  // ------------------------------------------------------------------------------------------------------ OIDC
  async jwks(): Promise<JsonWebKeySet> {
    const t = this.now();
    if (this.jwksCache && t - this.jwksCache.at < JWKS_TTL_MS) return this.jwksCache.set;
    const d = await this.disc();
    const set = (await this.get(d.jwks_uri)) as JsonWebKeySet;
    if (!Array.isArray(set.keys)) throw this.unavailable('jwks malformed');
    this.jwksCache = { at: t, set };
    return set;
  }

  async exchangeCode(c: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<TokenSet> {
    const d = await this.disc();
    return this.tokens(
      await this.form(d.token_endpoint, {
        grant_type: 'authorization_code',
        code: c.code,
        code_verifier: c.codeVerifier,
        redirect_uri: c.redirectUri,
      }),
    );
  }

  async refresh(r: { refreshToken: string }): Promise<TokenSet> {
    const d = await this.disc();
    return this.tokens(
      await this.form(d.token_endpoint, {
        grant_type: 'refresh_token',
        refresh_token: r.refreshToken,
      }),
    );
  }

  async revokeRefreshToken(r: { refreshToken: string }): Promise<void> {
    const d = await this.disc();
    if (!d.revocation_endpoint) throw this.unavailable('no revocation_endpoint in discovery');
    await this.form(d.revocation_endpoint, {
      token: r.refreshToken,
      token_type_hint: 'refresh_token',
    });
  }

  // ----------------------------------------------------------------------------------------------- internals
  private disc(): Promise<Discovery> {
    this.discovery ??= this.get(
      `${this.c.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`,
    )
      .then((j) => {
        const d = j as Partial<Discovery> & { issuer?: string };
        if (
          d.issuer !== this.c.issuer ||
          typeof d.token_endpoint !== 'string' ||
          typeof d.jwks_uri !== 'string'
        )
          throw this.unavailable('discovery document does not match the configured issuer');
        this.assertUrl(d.token_endpoint);
        this.assertUrl(d.jwks_uri);
        if (d.revocation_endpoint) this.assertUrl(d.revocation_endpoint);
        return d as Discovery;
      })
      .catch((e: unknown) => {
        this.discovery = null; // retry next call
        throw e;
      });
    return this.discovery;
  }

  private assertUrl(u: string): void {
    const url = new URL(u);
    if (
      url.protocol !== 'https:' &&
      !(this.c.allowInsecureHttp === true && url.protocol === 'http:')
    )
      throw this.unavailable('identity-provider endpoint must be https');
  }

  private unavailable(why: string): ProblemError {
    return new ProblemError('INTEGRATION_PROVIDER_UNAVAILABLE', {
      params: { provider: this.vendor },
      retryAfterSeconds: 1,
      cause: new Error(why),
    });
  }

  private async read(res: Response): Promise<unknown> {
    const text = await res.text();
    if (text.length > MAX_BODY) throw this.unavailable('response too large');
    if (text === '') return {};
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw this.unavailable('response is not JSON');
    }
  }

  private async get(url: string): Promise<unknown> {
    let res: Response;
    try {
      res = await this.c.fetch(url, {
        headers: { accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(this.c.timeoutMs ?? 10_000),
      });
    } catch (e) {
      throw new ProblemError('INTEGRATION_PROVIDER_UNAVAILABLE', {
        params: { provider: this.vendor },
        retryAfterSeconds: 1,
        cause: e,
      });
    }
    if (!res.ok) throw this.unavailable(`GET status ${String(res.status)}`);
    return this.read(res);
  }

  private async form(url: string, params: Record<string, string>): Promise<unknown> {
    const body = new URLSearchParams({ ...params, client_id: this.c.clientId });
    if (this.c.clientSecret !== undefined) body.set('client_secret', this.c.clientSecret);
    let res: Response;
    try {
      res = await this.c.fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(this.c.timeoutMs ?? 10_000),
      });
    } catch (e) {
      throw new ProblemError('INTEGRATION_PROVIDER_UNAVAILABLE', {
        params: { provider: this.vendor },
        retryAfterSeconds: 1,
        cause: e,
      });
    }
    if (res.status >= 500 || res.status === 429)
      throw this.unavailable(`status ${String(res.status)}`);
    if (!res.ok) {
      // RFC 6749 §5.2: invalid_grant / invalid_client / … — the credential is unusable; never echo provider text.
      await res.text().catch(() => '');
      throw new ProblemError('AUTH_TOKEN_INVALID', {
        cause: new Error(`token endpoint status ${String(res.status)}`),
      });
    }
    return this.read(res);
  }

  private tokens(raw: unknown): TokenSet {
    const r = raw as {
      access_token?: unknown;
      refresh_token?: unknown;
      expires_in?: unknown;
      id_token?: unknown;
    };
    if (typeof r.access_token !== 'string' || r.access_token === '')
      throw this.unavailable('no access_token');
    const expiresIn =
      typeof r.expires_in === 'number' && r.expires_in > 0 ? Math.floor(r.expires_in) : 300;
    const out: {
      accessToken: string;
      refreshToken?: string;
      expiresIn: number;
      email?: string;
      emailVerified?: boolean;
    } = { accessToken: r.access_token, expiresIn };
    if (typeof r.refresh_token === 'string' && r.refresh_token !== '')
      out.refreshToken = r.refresh_token;
    if (typeof r.id_token === 'string') {
      const claims = this.idTokenClaims(r.id_token);
      if (claims && typeof claims['email'] === 'string') {
        out.email = claims['email'];
        out.emailVerified = claims['email_verified'] === true;
      }
    }
    return out;
  }

  /**
   * OIDC Core §3.1.3.7: an ID token received directly from the token endpoint over TLS need not have its signature
   * checked; issuer, audience and expiry still are. Only `email` / `email_verified` are read (to link an invitation).
   */
  private idTokenClaims(jwt: string): Record<string, unknown> | null {
    const p = jwt.split('.')[1];
    if (!p) return null;
    try {
      const c = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Record<string, unknown>;
      const aud = c['aud'];
      const audOk =
        aud === this.c.clientId || (Array.isArray(aud) && aud.includes(this.c.clientId));
      if (c['iss'] !== this.c.issuer || !audOk) return null;
      if (typeof c['exp'] !== 'number' || c['exp'] * 1000 + 30_000 < this.now()) return null;
      return c;
    } catch {
      return null;
    }
  }
}
