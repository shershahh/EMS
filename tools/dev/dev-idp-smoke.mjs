// End-to-end smoke of the dev IdP (DEV ONLY): spawns apps/dev-idp/dist/main.js on a throwaway port and
// data dir and drives the real flows with the real product code: code + PKCE through /authorize and
// /token, token verification through `OidcTokenVerifier`, the token adapter `OidcIdentityProvider`
// and management through `HttpIdpManagement`.
// Run: pnpm --filter @ems/dev-idp build && node --test tools/dev/dev-idp-smoke.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';

import { ROOT, importFrom, uuidv7, waitFor } from './lib.mjs';

const PORT = 4710;
const ORIGIN = `http://localhost:${String(PORT)}`;
const MGMT_URL = `${ORIGIN}/management/v1`;
const REDIRECT = 'http://localhost:5173/';
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };
const MGMT_TOKEN = randomBytes(16).toString('hex');
const ID = await importFrom('apps/dev-idp', '@ems/identity');

let child;
const dataDir = mkdtempSync(join(tmpdir(), 'ems-dev-idp-'));

before(async () => {
  const pem = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString();
  child = spawn(process.execPath, [join(ROOT, 'apps/dev-idp/dist/main.js')], {
    env: {
      ...process.env,
      DEV_IDP_PORT: String(PORT),
      DEV_IDP_MANAGEMENT_TOKEN: MGMT_TOKEN,
      DEV_IDP_DATA_DIR: dataDir,
      DEV_OWNER_EMAIL: 'owner@example.test',
      LOCAL_IDP_PRIVATE_KEY_PEM: pem,
    },
    stdio: 'ignore',
  });
  await waitFor('dev-idp', async () => {
    const r = await fetch(`${ORIGIN}/tenant/.well-known/openid-configuration`);
    if (!r.ok) throw new Error(String(r.status));
  });
});
after(() => child?.kill());

const b64u = (b) => Buffer.from(b).toString('base64url');
const pkce = () => {
  const verifier = b64u(randomBytes(48));
  return { verifier, challenge: b64u(createHash('sha256').update(verifier).digest()) };
};
const realm = (name, audience) => ({
  issuer: `${ORIGIN}/${name}`,
  audience,
  jwks: { fetch: async () => (await fetch(`${ORIGIN}/${name}/jwks.json`)).json() },
});
const verifier = () =>
  new ID.OidcTokenVerifier({
    tenant: realm('tenant', 'ems-api'),
    platform: realm('platform', 'ems-platform-api'),
  });
const authorizeQuery = (challenge, over = {}) =>
  new URLSearchParams({
    response_type: 'code',
    client_id: 'ems-web',
    redirect_uri: REDIRECT,
    state: 'st',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...over,
  });

async function login(realm, sub, p) {
  const q = authorizeQuery(p.challenge);
  const page = await fetch(`${ORIGIN}/${realm}/authorize?${q}`);
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes(`value="${sub}"`), 'identity is listed');
  const sel = await fetch(`${ORIGIN}/${realm}/authorize/select`, {
    method: 'POST',
    redirect: 'manual',
    headers: FORM,
    body: new URLSearchParams({ ...Object.fromEntries(q), sub }),
  });
  assert.equal(sel.status, 302);
  const back = new URL(sel.headers.get('location'));
  assert.equal(back.origin + back.pathname, REDIRECT);
  assert.equal(back.searchParams.get('state'), 'st');
  return back.searchParams.get('code');
}
const token = (realm, params) =>
  fetch(`${ORIGIN}/${realm}/token`, {
    method: 'POST',
    headers: FORM,
    body: new URLSearchParams({ client_id: 'ems-web', ...params }),
  });
const codeGrant = (code, codeVerifier) => ({
  grant_type: 'authorization_code',
  code,
  code_verifier: codeVerifier,
  redirect_uri: REDIRECT,
});

test('platform realm: owner code+PKCE yields a verifiable platform token', async () => {
  const p = pkce();
  const code = await login('platform', 'dev-platform-owner', p);
  const r = await token('platform', codeGrant(code, p.verifier));
  assert.equal(r.status, 200);
  const body = await r.json();
  const claims = await verifier().verifyPlatform(body.access_token);
  assert.equal(claims.sub, 'dev-platform-owner');
  assert.ok(claims.amr.includes('mfa'));
  // a platform token is refused on the tenant realm; the single-use code cannot be replayed
  await assert.rejects(verifier().verifyTenant(body.access_token));
  assert.equal((await token('platform', codeGrant(code, p.verifier))).status, 400);
  // the console-token page mints a pasteable token
  const page = await fetch(`${ORIGIN}/platform/console-token`, {
    method: 'POST',
    headers: FORM,
    body: 'sub=dev-platform-owner',
  });
  const tok = /<textarea[^>]*>([^<]+)</.exec(await page.text())?.[1];
  assert.equal((await verifier().verifyPlatform(tok)).sub, 'dev-platform-owner');
});

test('tenant realm: management, invite, code+PKCE, OIDC adapter, rotation, block', async () => {
  const mgmt = new ID.HttpIdpManagement({ baseUrl: MGMT_URL, bearerToken: MGMT_TOKEN });
  const tenantId = uuidv7();
  const org = { tenantId, displayName: 'Acme' };
  const { orgExternalId } = await mgmt.createOrganization(org);
  assert.equal(orgExternalId, `org_${tenantId}`);
  assert.deepEqual(await mgmt.createOrganization(org), { orgExternalId });
  const inv = await mgmt.inviteUser({
    orgExternalId,
    email: 'Admin@Acme.Example.Test',
    locale: 'en',
    redirectUri: REDIRECT,
  });
  assert.match(inv.invitationId, /^inv_\d+$/);
  await mgmt.configureSamlFederation({
    orgExternalId,
    metadataUrl: 'https://idp.example.test/m',
    enforce: false,
  });
  await mgmt.setMfaPolicy({ orgExternalId, required: true });

  const listing = await fetch(`${ORIGIN}/tenant/authorize?${authorizeQuery(pkce().challenge)}`);
  const sub = /name="sub" value="(dev-[^"]+)"/.exec(await listing.text())?.[1];
  assert.ok(sub, 'invited identity is listed');

  // the product's own OIDC adapter drives the token endpoint
  const idp = new ID.OidcIdentityProvider({
    issuer: `${ORIGIN}/tenant`,
    clientId: 'ems-web',
    fetch,
    allowInsecureHttp: true,
  });
  const p = pkce();
  const code = await login('tenant', sub, p);
  const set = await idp.exchangeCode({ code, codeVerifier: p.verifier, redirectUri: REDIRECT });
  assert.equal(set.email, 'admin@acme.example.test');
  assert.equal(set.emailVerified, true);
  const claims = await verifier().verifyTenant(set.accessToken);
  assert.equal(claims.tid, tenantId);
  assert.equal(claims.orgId, orgExternalId);
  assert.equal(claims.sub, sub);

  // a wrong PKCE verifier is refused
  const p2 = pkce();
  const code2 = await login('tenant', sub, p2);
  const wrongVerifier = codeGrant(code2, 'x'.repeat(43));
  assert.equal((await token('tenant', wrongVerifier)).status, 400);

  // refresh rotates; the old refresh token is dead
  const next = await idp.refresh({ refreshToken: set.refreshToken });
  assert.notEqual(next.refreshToken, set.refreshToken);
  await assert.rejects(idp.refresh({ refreshToken: set.refreshToken }));
  await verifier().verifyTenant(next.accessToken);

  // block: refresh refused; session revocation calls succeed
  await mgmt.setUserBlocked({ orgExternalId, subject: sub, blocked: true });
  await assert.rejects(idp.refresh({ refreshToken: next.refreshToken }));
  await mgmt.setUserBlocked({ orgExternalId, subject: sub, blocked: false });
  await mgmt.revokeUserSessions({ orgExternalId, subject: sub });
  await mgmt.revokeTenantSessions({ orgExternalId });
});

test('fail closed: bad authorize parameters, wrong bearer, unreachable management', async () => {
  const status = async (over) =>
    (await fetch(`${ORIGIN}/tenant/authorize?${authorizeQuery(pkce().challenge, over)}`)).status;
  assert.equal(await status({ redirect_uri: 'http://evil.example/' }), 400);
  assert.equal(await status({ client_id: 'other' }), 400);
  assert.equal(await status({ code_challenge_method: 'plain' }), 400);

  const unavailable = (e) => e.code === 'INTEGRATION_PROVIDER_UNAVAILABLE';
  const wrong = new ID.HttpIdpManagement({ baseUrl: MGMT_URL, bearerToken: 'nope-nope-nope' });
  await assert.rejects(
    wrong.createOrganization({ tenantId: uuidv7(), displayName: 'x' }),
    (e) => unavailable(e) && !String(e.message + e.stack).includes('nope-nope'),
  );
  const down = new ID.HttpIdpManagement({
    baseUrl: 'http://127.0.0.1:9/management/v1',
    bearerToken: MGMT_TOKEN,
    timeoutMs: 1500,
  });
  await assert.rejects(down.setMfaPolicy({ orgExternalId: 'o', required: true }), unavailable);
});

test('refuses to start in production', async () => {
  const c = spawn(process.execPath, [join(ROOT, 'apps/dev-idp/dist/main.js')], {
    env: { ...process.env, EMS_ENV: 'production', DEV_IDP_MANAGEMENT_TOKEN: 'x' },
    stdio: 'ignore',
  });
  const code = await new Promise((r) => c.on('exit', r));
  assert.equal(code, 1);
});
