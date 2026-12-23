// DEV-ONLY identity provider server (OPEN-R0-02 deferred). Two OIDC realms on one origin
//   <base>/tenant    issuer for tenant access tokens   (aud = tenantAudience)
//   <base>/platform  issuer for platform-operator tokens (aud = platformAudience, realm=platform, amr has "mfa", no tid)
// each serving /.well-known/openid-configuration, /jwks.json, /authorize, /token, /revoke, plus
//   /management/v1/*  the `IdpManagement` surface (shared-secret bearer), consumed by `HttpIdpManagement`.
// Signing, claims, PKCE, one-shot codes and rotating refresh tokens are `LocalIdentityProvider` from @ems/identity.
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import { LocalIdentityProvider, type LocalIdentity } from '@ems/identity';

import { StateStore, type DevIdentity, type DevOrg, type IdentityKind } from './state.js';

export interface DevIdpOptions {
  /** Public origin, e.g. http://localhost:4010 (the issuers are `<origin>/tenant` and `<origin>/platform`). */
  readonly origin: string;
  readonly tenantAudience: string;
  readonly platformAudience: string;
  /** Public OIDC client id of the web console (no secret: PKCE). */
  readonly clientId: string;
  readonly redirectUris: readonly string[];
  readonly managementToken: string;
  readonly stateFile: string;
  readonly privateKeyPem: string;
  readonly seed: readonly DevIdentity[];
}

type Realm = IdentityKind;

/** The platform realm differs only in claims: realm=platform, no tid / org_id, MFA asserted. */
class PlatformLocalProvider extends LocalIdentityProvider {
  override mint(
    identity: LocalIdentity,
    o: Parameters<LocalIdentityProvider['mint']>[1] = {},
  ): string {
    return super.mint(identity, {
      ...o,
      overrides: {
        realm: 'platform',
        tid: undefined,
        org_id: undefined,
        amr: ['pwd', 'mfa'],
        ...o.overrides,
      },
    });
  }
}

const MAX_BODY = 65_536;
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);
const sha = (s: string): Buffer => createHash('sha256').update(s).digest();

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`http ${String(status)}`);
  }
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    n += c.length;
    if (n > MAX_BODY) throw new HttpError(413, { error: 'payload_too_large' });
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function send(
  res: ServerResponse,
  status: number,
  body: string,
  type: string,
  extra: Record<string, string> = {},
): void {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-frame-options': 'DENY',
    'content-security-policy': "frame-ancestors 'none'",
    ...extra,
  });
  res.end(body);
}
const json = (res: ServerResponse, status: number, body: unknown): void =>
  send(res, status, JSON.stringify(body), 'application/json');
const html = (res: ServerResponse, status: number, title: string, inner: string): void =>
  send(
    res,
    status,
    `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font:15px system-ui;max-width:640px;margin:40px auto;padding:0 16px}li{margin:8px 0}
button{padding:6px 14px}code,textarea{font:12px monospace}.warn{background:#fff3cd;padding:8px;border-radius:4px}</style></head>
<body><p class="warn">EMS DEV IdP - local development only. Not for production.</p>${inner}</body></html>`,
    'text/html; charset=utf-8',
  );

export interface DevIdp {
  readonly server: Server;
  readonly store: StateStore;
  readonly issuer: (realm: Realm) => string;
}

export function createDevIdp(o: DevIdpOptions): DevIdp {
  const origin = o.origin.replace(/\/$/, '');
  const store = new StateStore(o.stateFile);
  if (store.seed(o.seed)) store.save();

  const issuer = (r: Realm): string => `${origin}/${r}`;
  const mk = (r: Realm): LocalIdentityProvider => {
    const opts = {
      issuer: issuer(r),
      audience: r === 'tenant' ? o.tenantAudience : o.platformAudience,
      privateKeyPem: o.privateKeyPem,
      kid: 'dev-1',
    };
    return r === 'tenant' ? new LocalIdentityProvider(opts) : new PlatformLocalProvider(opts);
  };
  const providers: Record<Realm, LocalIdentityProvider> = {
    tenant: mk('tenant'),
    platform: mk('platform'),
  };
  for (const sub of store.state.blocked) {
    providers.tenant.calls.blocked.set(sub, true);
    providers.platform.calls.blocked.set(sub, true);
  }
  const mgmtDigest = sha(o.managementToken);

  const toLocal = (i: DevIdentity): LocalIdentity => ({
    sub: i.sub,
    tid: i.tid ?? '',
    orgId: i.orgId ?? '',
    email: i.email,
    emailVerified: true,
    // Dev IdP simulates a completed MFA challenge for every identity so step-up screens (audit) are usable locally.
    amr: ['pwd', 'mfa'],
  });
  const find = (realm: Realm, sub: string): DevIdentity | undefined =>
    store.state.identities.find((i) => i.kind === realm && i.sub === sub);

  // ---------------------------------------------------------------------------------------------- OIDC endpoints
  const discovery = (r: Realm) => ({
    issuer: issuer(r),
    authorization_endpoint: `${issuer(r)}/authorize`,
    token_endpoint: `${issuer(r)}/token`,
    jwks_uri: `${issuer(r)}/jwks.json`,
    revocation_endpoint: `${issuer(r)}/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['ES256'],
    token_endpoint_auth_methods_supported: ['none'],
  });

  function checkAuthorizeParams(q: URLSearchParams): {
    clientId: string;
    redirectUri: string;
    state: string;
    challenge: string;
  } {
    const redirectUri = q.get('redirect_uri') ?? '';
    if (q.get('client_id') !== o.clientId)
      throw new HttpError(400, { error: 'unauthorized_client' });
    if (!o.redirectUris.includes(redirectUri))
      throw new HttpError(400, { error: 'invalid_request', detail: 'redirect_uri not registered' });
    if (q.get('response_type') !== 'code')
      throw new HttpError(400, { error: 'unsupported_response_type' });
    const challenge = q.get('code_challenge') ?? '';
    if (q.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge))
      throw new HttpError(400, { error: 'invalid_request', detail: 'PKCE S256 is required' });
    return { clientId: o.clientId, redirectUri, state: q.get('state') ?? '', challenge };
  }

  function loginPage(realm: Realm, q: URLSearchParams, res: ServerResponse): void {
    const p = checkAuthorizeParams(q);
    const rows = store.state.identities
      .filter((i) => i.kind === realm)
      .map((i) => {
        const blocked = providers[realm].calls.blocked.get(i.sub) === true;
        return `<li><form method="post" action="${esc(issuer(realm))}/authorize/select">
<input type="hidden" name="client_id" value="${esc(p.clientId)}">
<input type="hidden" name="redirect_uri" value="${esc(p.redirectUri)}">
<input type="hidden" name="state" value="${esc(p.state)}">
<input type="hidden" name="code_challenge" value="${esc(p.challenge)}">
<input type="hidden" name="code_challenge_method" value="S256">
<input type="hidden" name="response_type" value="code">
<input type="hidden" name="sub" value="${esc(i.sub)}">
<b>${esc(i.name ?? i.email)}</b> &lt;${esc(i.email)}&gt;${i.orgId ? ` <code>${esc(i.orgId)}</code>` : ''}
<button ${blocked ? 'disabled' : ''}>${blocked ? 'blocked' : 'Sign in'}</button></form></li>`;
      });
    html(
      res,
      200,
      'Sign in',
      `<h1>Sign in (${esc(realm)} realm)</h1>${
        rows.length > 0
          ? `<ul>${rows.join('')}</ul>`
          : '<p>No identities yet. Invite a user through the platform console / management API, or edit the identities file.</p>'
      }`,
    );
  }

  function select(realm: Realm, form: URLSearchParams, res: ServerResponse): void {
    const p = checkAuthorizeParams(form);
    const id = find(realm, form.get('sub') ?? '');
    if (!id || providers[realm].calls.blocked.get(id.sub) === true)
      throw new HttpError(403, { error: 'access_denied' });
    const code = providers[realm].issueCode(toLocal(id), {
      codeChallenge: p.challenge,
      redirectUri: p.redirectUri,
    });
    const back = new URL(p.redirectUri);
    back.searchParams.set('code', code);
    if (p.state !== '') back.searchParams.set('state', p.state);
    back.searchParams.set('iss', issuer(realm));
    res.writeHead(302, { location: back.toString(), 'cache-control': 'no-store' });
    res.end();
  }

  async function token(realm: Realm, form: URLSearchParams, res: ServerResponse): Promise<void> {
    if ((form.get('client_id') ?? '') !== o.clientId)
      throw new HttpError(401, { error: 'invalid_client' });
    const grant = form.get('grant_type');
    const p = providers[realm];
    let set;
    try {
      if (grant === 'authorization_code')
        set = await p.exchangeCode({
          code: form.get('code') ?? '',
          codeVerifier: form.get('code_verifier') ?? '',
          redirectUri: form.get('redirect_uri') ?? '',
        });
      else if (grant === 'refresh_token')
        set = await p.refresh({ refreshToken: form.get('refresh_token') ?? '' });
      else throw new HttpError(400, { error: 'unsupported_grant_type' });
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(400, { error: 'invalid_grant' });
    }
    const body: Record<string, unknown> = {
      access_token: set.accessToken,
      token_type: 'Bearer',
      expires_in: set.expiresIn,
    };
    if (set.refreshToken !== undefined) body['refresh_token'] = set.refreshToken;
    // Signed ID token for e-mail linking of INVITED accounts (OidcIdentityProvider.idTokenClaims: iss, aud=client, exp).
    const claims = JSON.parse(
      Buffer.from(set.accessToken.split('.')[1] ?? '', 'base64url').toString('utf8'),
    ) as { sub: string };
    const identity = find(realm, claims.sub);
    if (identity)
      body['id_token'] = p.mint(toLocal(identity), {
        overrides: { aud: o.clientId, email: identity.email, email_verified: true },
      });
    json(res, 200, body);
  }

  // --------------------------------------------------------------------------------------------- management
  async function management(
    method: string,
    parts: string[],
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const auth = /^Bearer (.+)$/.exec(String(req.headers['authorization'] ?? ''))?.[1];
    if (auth === undefined || !timingSafeEqual(sha(auth), mgmtDigest))
      throw new HttpError(401, { error: 'unauthorized' });
    const raw = method === 'GET' ? '' : await readBody(req);
    let body: Record<string, unknown> = {};
    if (raw !== '') {
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        throw new HttpError(400, { error: 'invalid_json' });
      }
    }
    const str = (k: string): string => {
      const v = body[k];
      if (typeof v !== 'string' || v === '')
        throw new HttpError(400, { error: 'invalid_request', field: k });
      return v;
    };
    const org = (id: string): DevOrg => {
      const x = store.state.orgs[id];
      if (!x) throw new HttpError(404, { error: 'organization_not_found' });
      return x;
    };
    const [, , seg, id, sub, id2, tail] = parts; // management v1 <seg> <id> <sub> <id2> <tail>
    void tail;

    // POST organizations  { tenantId, displayName } -> { orgExternalId }   (idempotent per tenant)
    if (method === 'POST' && seg === 'organizations' && id === undefined) {
      const tenantId = str('tenantId');
      const orgExternalId = `org_${tenantId}`;
      store.state.orgs[orgExternalId] ??= {
        orgExternalId,
        tenantId,
        displayName: str('displayName'),
        mfaRequired: false,
      };
      store.save();
      return json(res, 200, { orgExternalId });
    }
    const orgId = id === undefined ? undefined : decodeURIComponent(id);
    if (seg === 'organizations' && orgId !== undefined) {
      const o1 = org(orgId);
      // POST organizations/:org/invitations { email, locale, redirectUri } -> { invitationId }
      if (method === 'POST' && sub === 'invitations') {
        const email = str('email').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+$/.test(email))
          throw new HttpError(400, { error: 'invalid_request', field: 'email' });
        const invitationId = `inv_${String(store.state.invitations.length + 1)}`;
        store.state.invitations.push({
          invitationId,
          orgExternalId: orgId,
          email,
          locale: typeof body['locale'] === 'string' ? body['locale'] : 'en',
          redirectUri: typeof body['redirectUri'] === 'string' ? body['redirectUri'] : '',
          at: new Date().toISOString(),
        });
        // The invited person can sign in at once (the hosted IdP would send a mail with a set-password link).
        const known = store.state.identities.some(
          (i) => i.kind === 'tenant' && i.orgId === orgId && i.email === email,
        );
        if (!known)
          store.state.identities.push({
            sub: `dev-${globalThis.crypto.randomUUID()}`,
            kind: 'tenant',
            tid: o1.tenantId,
            orgId,
            email,
            name: email,
          });
        store.save();
        return json(res, 200, { invitationId });
      }
      // PUT organizations/:org/users/:sub/blocked { blocked }
      if (method === 'PUT' && sub === 'users' && id2 !== undefined && tail === 'blocked') {
        const subject = decodeURIComponent(id2);
        const blocked = body['blocked'] === true;
        for (const p of Object.values(providers)) {
          void p.setUserBlocked({ orgExternalId: orgId, subject, blocked });
        }
        store.state.blocked = store.state.blocked.filter((s) => s !== subject);
        if (blocked) store.state.blocked.push(subject);
        store.save();
        return json(res, 200, {});
      }
      // POST organizations/:org/users/:sub/revoke-sessions
      if (method === 'POST' && sub === 'users' && id2 !== undefined && tail === 'revoke-sessions') {
        await providers.tenant.revokeUserSessions({
          orgExternalId: orgId,
          subject: decodeURIComponent(id2),
        });
        return json(res, 200, {});
      }
      // POST organizations/:org/revoke-sessions
      if (method === 'POST' && sub === 'revoke-sessions' && id2 === undefined) {
        await providers.tenant.revokeTenantSessions({ orgExternalId: orgId });
        return json(res, 200, {});
      }
      // PUT organizations/:org/saml { metadataUrl?, metadataXml?, enforce } -- accepted and recorded only
      if (method === 'PUT' && sub === 'saml') {
        o1.saml = {
          ...(typeof body['metadataUrl'] === 'string' ? { metadataUrl: body['metadataUrl'] } : {}),
          metadataProvided: typeof body['metadataXml'] === 'string',
          enforce: body['enforce'] === true,
        };
        store.save();
        return json(res, 200, {});
      }
      // PUT organizations/:org/mfa-policy { required } -- recorded (dev tokens always carry amr pwd+mfa)
      if (method === 'PUT' && sub === 'mfa-policy') {
        o1.mfaRequired = body['required'] === true;
        store.save();
        return json(res, 200, {});
      }
    }
    throw new HttpError(404, { error: 'not_found' });
  }

  // ------------------------------------------------------------------------------------------------ routing
  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', origin);
    const method = req.method ?? 'GET';
    const parts = url.pathname.split('/').filter((s) => s !== '');
    const first = parts[0];

    if (first === 'management' && parts[1] === 'v1') return management(method, parts, req, res);
    if (parts.length === 0) {
      return html(
        res,
        200,
        'EMS dev IdP',
        `<h1>EMS dev IdP</h1><ul><li><a href="${esc(issuer('tenant'))}/.well-known/openid-configuration">tenant realm discovery</a></li>
<li><a href="${esc(issuer('platform'))}/.well-known/openid-configuration">platform realm discovery</a></li>
<li><a href="${esc(issuer('platform'))}/console-token">mint a platform-console token</a></li></ul>`,
      );
    }
    if (first !== 'tenant' && first !== 'platform')
      throw new HttpError(404, { error: 'not_found' });
    const realm: Realm = first;
    const rest = `/${parts.slice(1).join('/')}`;

    if (method === 'GET' && rest === '/.well-known/openid-configuration')
      return json(res, 200, discovery(realm));
    if (method === 'GET' && rest === '/jwks.json')
      return json(res, 200, await providers[realm].jwks());
    if (method === 'GET' && rest === '/authorize') return loginPage(realm, url.searchParams, res);
    if (method === 'POST' && rest === '/authorize/select')
      return select(realm, new URLSearchParams(await readBody(req)), res);
    if (method === 'POST' && rest === '/token')
      return token(realm, new URLSearchParams(await readBody(req)), res);
    if (method === 'POST' && rest === '/revoke') {
      const rt = new URLSearchParams(await readBody(req)).get('token') ?? '';
      await providers[realm].revokeRefreshToken({ refreshToken: rt });
      return json(res, 200, {});
    }
    // The platform console takes a pasted platform-realm access token (apps/web platform screen): mint one here.
    if (realm === 'platform' && rest === '/console-token') {
      if (method === 'GET')
        return html(
          res,
          200,
          'Platform console token',
          `<h1>Platform console token</h1><ul>${store.state.identities
            .filter((i) => i.kind === 'platform')
            .map(
              (i) =>
                `<li><form method="post"><input type="hidden" name="sub" value="${esc(i.sub)}"><b>${esc(i.email)}</b> <button>Mint token (5 min)</button></form></li>`,
            )
            .join('')}</ul>`,
        );
      if (method === 'POST') {
        const id = find('platform', new URLSearchParams(await readBody(req)).get('sub') ?? '');
        if (!id || providers.platform.calls.blocked.get(id.sub) === true)
          throw new HttpError(403, { error: 'access_denied' });
        const t = providers.platform.mint(toLocal(id));
        return html(
          res,
          200,
          'Platform console token',
          `<h1>Platform console token</h1><p>Valid 5 minutes. Paste into the platform console.</p><textarea rows="8" cols="80" readonly>${esc(t)}</textarea>`,
        );
      }
    }
    throw new HttpError(404, { error: 'not_found' });
  }

  const server = createServer((req, res) => {
    route(req, res).catch((e: unknown) => {
      if (res.headersSent) return void res.end();
      if (e instanceof HttpError) return json(res, e.status, e.body);
      return json(res, 500, { error: 'server_error' }); // never echo internals
    });
  });
  return { server, store, issuer };
}
