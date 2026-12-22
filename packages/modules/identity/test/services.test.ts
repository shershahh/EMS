// Unit: identity application services on paths that need no SQL — validation, fail-closed ordering, ports.
// SQL behaviour of the same services is covered by the *.int.test.ts suites.
import { createHash, createHmac } from 'node:crypto';

import { ProblemError, isProblemError, uuidv7 } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import type { IdentityDeps } from '../application/deps.js';
import {
  PURPOSE_DISPLAY_NAME,
  PURPOSE_PII_VALUE,
  PersonStore,
} from '../application/person-store.js';
import { ScimCredentialService } from '../application/scim-credential-service.js';
import { ScimService, SCIM_FLAG } from '../application/scim-service.js';
import { SessionService } from '../application/session-service.js';
import { SsoService } from '../application/sso-service.js';
import type { UserAdminService } from '../application/user-admin-service.js';
import { UserAdminService as UAS } from '../application/user-admin-service.js';
import { WEBHOOK_DEDUPE_TTL_SECONDS, WebhookService } from '../application/webhook-service.js';
import { ScimError } from '../domain/scim.js';
import { HmacWebhookVerifier } from '../infrastructure/hmac-webhook-verifier.js';
import type { IdentityTx } from '../ports/index.js';
import {
  FakeIdp,
  FakeBlindIndexer,
  FakeCrypto,
  MemoryCredentialStore,
  MemoryDedupe,
  RecordingAudit,
  RecordingOutbox,
  decodingVerifier,
  makeCtx,
} from './support/fakes.js';

const T = uuidv7();
const META = { sourceChannel: 'API' as const };
const errCode = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    if (isProblemError(e)) return e.code;
    if (e instanceof ScimError) return `scim:${String(e.status)}:${e.scimType ?? ''}`;
    return `non-problem:${String(e)}`;
  }
  return 'NO_ERROR';
};

function makeDeps(over: Partial<IdentityDeps> = {}) {
  const audit = new RecordingAudit();
  const outbox = new RecordingOutbox();
  const credentials = new MemoryCredentialStore();
  const crypto = new FakeCrypto();
  const idp = new FakeIdp();
  const sqlCalls: string[] = [];
  const deps: IdentityDeps = {
    tenantTx: (_ctx, fn) =>
      fn({
        $queryRaw: () => {
          sqlCalls.push('query');
          return Promise.resolve([]) as never;
        },
        $executeRaw: () => {
          sqlCalls.push('exec');
          return Promise.resolve(0) as never;
        },
        afterCommit: () => undefined,
      } as IdentityTx),
    persons: new PersonStore({ crypto, blind: new FakeBlindIndexer() }),
    audit,
    outbox,
    roles: {} as never,
    idp,
    credentials,
    inviteRedirectUri: 'https://app.test/welcome',
    now: () => new Date('2026-12-15T10:00:00Z'),
    ...over,
  };
  return { deps, audit, outbox, credentials, crypto, idp, sqlCalls };
}

describe('PersonStore.prepare (no SQL)', () => {
  it('encrypts display name and e-mail under their purposes, binds blind indexes to tenant+field, never stores plaintext', async () => {
    const { deps, crypto } = makeDeps();
    const ctx = makeCtx(T);
    const p = await deps.persons.prepare(ctx, {
      displayName: 'Jane Doe',
      email: '  Jane@Example.COM ',
      phone: '+91 98765 43210',
      locale: 'hi',
    });
    expect(crypto.calls.map((c) => c.purpose)).toEqual([
      PURPOSE_DISPLAY_NAME,
      PURPOSE_PII_VALUE,
      PURPOSE_PII_VALUE,
    ]);
    expect(crypto.calls.every((c) => c.cls === 'A' && c.tenantId === T)).toBe(true);
    expect(p.displayNameEnc.includes(Buffer.from('Jane Doe'))).toBe(true); // fake crypto is reversible
    expect(p.pii.map((x) => x.fieldKey)).toEqual(['email', 'phone']);
    // The e-mail index is over the NORMALISED form and the field name is bound (email idx != phone idx).
    expect(
      p.emailBidx.equals(
        createHmac('sha256', 'test-key').update(`${T}|email|jane@example.com`).digest(),
      ),
    ).toBe(true);
    expect(p.pii[0]?.bidx?.equals(p.pii[1]?.bidx ?? Buffer.alloc(0))).toBe(false);
    expect(p.pii[1]?.last4).toBe('3210');
    expect(p.locale).toBe('hi');
  });

  it('same e-mail in two tenants yields different indexes (no cross-tenant correlation)', async () => {
    const { deps } = makeDeps();
    const a = await deps.persons.emailIndex(uuidv7(), 'x@y.co');
    const b = await deps.persons.emailIndex(uuidv7(), 'x@y.co');
    expect(a.bidx.equals(b.bidx)).toBe(false);
    expect(
      (await deps.persons.emailIndex(T, 'X@Y.co')).bidx.equals(
        (await deps.persons.emailIndex(T, 'x@y.co')).bidx,
      ),
    ).toBe(true);
  });

  it('phone last4 is null when the tail is not 4 alphanumerics; round-trips through decrypt; refuses another tenant context', async () => {
    const { deps } = makeDeps();
    const ctx = makeCtx(T);
    const p = await deps.persons.prepare(ctx, {
      displayName: 'A',
      email: 'a@b.co',
      phone: '12-4',
      locale: 'en',
    });
    expect(p.pii[1]?.last4).toBeNull();
    const dec = await deps.persons.decrypt(
      ctx,
      { displayNameEnc: p.displayNameEnc, emailEnc: p.pii[0]?.valueEnc ?? null },
      true,
    );
    expect(dec).toEqual({ displayName: 'A', email: 'a@b.co' });
    expect(
      await errCode(
        deps.persons.decrypt(
          makeCtx(uuidv7()),
          { displayNameEnc: p.displayNameEnc, emailEnc: null },
          false,
        ),
      ),
    ).toMatch(/non-problem/);
    const noEmail = await deps.persons.decrypt(
      ctx,
      { displayNameEnc: p.displayNameEnc, emailEnc: p.pii[0]?.valueEnc ?? null },
      false,
    );
    expect(noEmail.email).toBeNull();
  });
});

describe('UserAdminService (validation before any SQL)', () => {
  it('patchRequiresStepUp only for DEACTIVATED', () => {
    expect(UAS.patchRequiresStepUp({ status: 'DEACTIVATED' })).toBe(true);
    expect(UAS.patchRequiresStepUp({ status: 'SUSPENDED' })).toBe(false);
    expect(UAS.patchRequiresStepUp({ locale: 'en' })).toBe(false);
  });

  it('invite validates e-mail, name, locale and role grants without touching the DB', async () => {
    const { deps, sqlCalls } = makeDeps();
    const svc = new UAS(deps);
    const ctx = makeCtx(T);
    const ok = { email: 'a@b.co', displayName: 'A', locale: 'en' };
    const role = uuidv7();
    const cases: [string, Record<string, unknown>][] = [
      ['email', { ...ok, email: 'bad' }],
      ['name', { ...ok, displayName: '' }],
      ['locale', { ...ok, locale: 'fr' }],
      ['grants not array', { ...ok, roleAssignments: 'x' }],
      [
        'too many grants',
        {
          ...ok,
          roleAssignments: Array.from({ length: 51 }, () => ({
            roleId: role,
            scopeType: 'TENANT',
          })),
        },
      ],
      ['bad role id', { ...ok, roleAssignments: [{ roleId: 'x', scopeType: 'TENANT' }] }],
      ['bad scope', { ...ok, roleAssignments: [{ roleId: role, scopeType: 'GALAXY' }] }],
      [
        'TENANT with scopeId',
        { ...ok, roleAssignments: [{ roleId: role, scopeType: 'TENANT', scopeId: uuidv7() }] },
      ],
      [
        'ORG_UNIT without scopeId',
        { ...ok, roleAssignments: [{ roleId: role, scopeType: 'ORG_UNIT' }] },
      ],
      [
        'ORG_UNIT bad scopeId',
        { ...ok, roleAssignments: [{ roleId: role, scopeType: 'ORG_UNIT', scopeId: 'nope' }] },
      ],
      [
        'bad date',
        {
          ...ok,
          roleAssignments: [{ roleId: role, scopeType: 'TENANT', effectiveFrom: '15/12/2026' }],
        },
      ],
    ];
    for (const [name, input] of cases)
      expect(await errCode(svc.invite(ctx, input as never, META)), name).toBe('VALIDATION_FAILED');
    expect(sqlCalls).toEqual([]);
  });

  it('patch rejects unknown fields, empty patch, bad status/locale and bad ids before SQL', async () => {
    const { deps, sqlCalls } = makeDeps();
    const svc = new UAS(deps);
    const ctx = makeCtx(T);
    const id = uuidv7();
    expect(await errCode(svc.patch(ctx, 'not-a-uuid', { status: 'ACTIVE' }, [1], META))).toBe(
      'NOT_FOUND_RESOURCE',
    );
    expect(await errCode(svc.patch(ctx, id, { email: 'x' } as never, [1], META))).toBe(
      'VALIDATION_UNKNOWN_FIELD',
    );
    expect(await errCode(svc.patch(ctx, id, {}, [1], META))).toBe('VALIDATION_FAILED');
    expect(await errCode(svc.patch(ctx, id, { status: 'LOCKED' }, [1], META))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await errCode(svc.patch(ctx, id, { locale: 'fr' }, [1], META))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await errCode(svc.get(ctx, 'x', false))).toBe('NOT_FOUND_RESOURCE');
    expect(await errCode(svc.list(ctx, { status: 'BOGUS' }, false))).toBe('VALIDATION_FAILED');
    expect(
      await errCode(
        svc.list(ctx, { cursor: Buffer.from('not-a-uuid').toString('base64url') }, false),
      ),
    ).toBe('VALIDATION_FAILED');
    expect(sqlCalls).toEqual([]);
  });
});

describe('ScimCredentialService (API-012)', () => {
  const features = (on: boolean) => ({ isEnabled: () => Promise.resolve(on) });
  const NOW = new Date('2026-12-15T10:00:00Z');

  it('issues a 256-bit secret shown once, stores only SHA-256, audits, and returns the prefix', async () => {
    const { deps, credentials, audit } = makeDeps();
    const ctx = makeCtx(T);
    const tok = await new ScimCredentialService(deps, features(true)).issue(
      ctx,
      { name: ' Okta ' },
      META,
    );
    expect(tok.secret.startsWith('ems_')).toBe(true);
    expect(tok.secret.length).toBeGreaterThanOrEqual(40);
    expect(tok.prefix).toBe(tok.secret.slice(0, 8));
    const [stored] = credentials.created;
    expect(stored?.secretSha256.equals(createHash('sha256').update(tok.secret).digest())).toBe(
      true,
    );
    expect(JSON.stringify(stored)).not.toContain(tok.secret);
    expect(stored).toMatchObject({
      tenantId: T,
      name: 'Okta',
      createdBy: ctx.actor.id,
      expiresAt: null,
    });
    expect(audit.actions()).toEqual(['identity.scim_token.issue']);
    const again = await new ScimCredentialService(deps, features(true)).issue(
      ctx,
      { name: 'x' },
      META,
    );
    expect(again.secret).not.toBe(tok.secret);
  });

  it('is refused (AUTHZ_FORBIDDEN) when the enterprise_sso flag is off; nothing is stored', async () => {
    const { deps, credentials } = makeDeps();
    expect(
      await errCode(
        new ScimCredentialService(deps, features(false)).issue(makeCtx(T), { name: 'x' }, META),
      ),
    ).toBe('AUTHZ_FORBIDDEN');
    expect(credentials.created).toEqual([]);
  });

  it('validates name and expiresAt (future, <= 1 year, ISO)', async () => {
    const { deps, credentials } = makeDeps();
    const svc = new ScimCredentialService(deps, features(true));
    const ctx = makeCtx(T);
    const bad: unknown[] = [
      { name: '' },
      { name: '   ' },
      { name: 'x'.repeat(101) },
      { name: 5 },
      { name: 'ok', expiresAt: '2026-12-14T00:00:00Z' },
      { name: 'ok', expiresAt: NOW.toISOString() },
      { name: 'ok', expiresAt: 'tomorrow' },
      { name: 'ok', expiresAt: 12345 },
      { name: 'ok', expiresAt: '2028-12-15T10:00:00Z' },
    ];
    for (const b of bad)
      expect(await errCode(svc.issue(ctx, b as never, META)), JSON.stringify(b)).toBe(
        'VALIDATION_FAILED',
      );
    expect(credentials.created).toEqual([]);
    const ok = await svc.issue(ctx, { name: 'ok', expiresAt: '2027-06-01T00:00:00Z' }, META);
    expect(ok.id).toBeTruthy();
    expect(credentials.created[0]?.expiresAt?.toISOString()).toBe('2027-06-01T00:00:00.000Z');
  });

  it('revokes the credential again when the audit write fails (never an unaudited active credential)', async () => {
    const { deps, credentials, audit } = makeDeps();
    audit.failNext = true;
    expect(
      await errCode(
        new ScimCredentialService(deps, features(true)).issue(makeCtx(T), { name: 'x' }, META),
      ),
    ).toMatch(/audit down/);
    expect(credentials.revoked).toEqual([credentials.created[0]?.id]);
  });

  it('revoke: malformed id and unknown credential are 404, success audits', async () => {
    const { deps, credentials, audit } = makeDeps();
    const svc = new ScimCredentialService(deps, features(true));
    const ctx = makeCtx(T);
    expect(await errCode(svc.revoke(ctx, 'not-uuid', META))).toBe('NOT_FOUND_RESOURCE');
    expect(await errCode(svc.revoke(ctx, uuidv7(), META))).toBe('NOT_FOUND_RESOURCE');
    const t = await svc.issue(ctx, { name: 'x' }, META);
    audit.entries.length = 0;
    await svc.revoke(ctx, t.id, META);
    expect(audit.actions()).toEqual(['identity.scim_token.revoke']);
    // another tenant cannot revoke it
    expect(await errCode(svc.revoke(makeCtx(uuidv7()), t.id, META))).toBe('NOT_FOUND_RESOURCE');
    expect(credentials.revoked.at(-1)).toBe(t.id);
  });
});

describe('ScimService.authenticate (API-009..011 entry, LLD-R0-ADR-005)', () => {
  it('maps secret -> tenant via the credential mapping; 401 unknown, 403 flag off', async () => {
    const { deps, credentials } = makeDeps();
    let on = true;
    const svc = new ScimService(deps, {
      features: { isEnabled: (t, f) => Promise.resolve(on && f === SCIM_FLAG && t === T) },
    });
    expect(await errCode(svc.authenticate('ems_nope', 'c'))).toBe('scim:401:');
    const credId = uuidv7();
    credentials.scim = { id: credId, tenantId: T };
    const ctx = await svc.authenticate('ems_x', 'c');
    expect(ctx).toMatchObject({ tenantId: T, source: 'CREDENTIAL_MAPPING' });
    expect(ctx.actor).toEqual({ type: 'SCIM', id: credId });
    on = false;
    expect(await errCode(svc.authenticate('ems_x', 'c'))).toBe('scim:403:');
  });

  it('request-shaped input is rejected before SQL (filter, paging, bodies, ids)', async () => {
    const { deps, sqlCalls } = makeDeps();
    const svc = new ScimService(deps, { features: { isEnabled: () => Promise.resolve(true) } });
    const ctx = makeCtx(T, { type: 'SCIM', id: uuidv7() }, 'CREDENTIAL_MAPPING');
    expect(await errCode(svc.listUsers(ctx, { filter: 'userName co "a"' }))).toBe(
      'scim:400:invalidFilter',
    );
    expect(await errCode(svc.listUsers(ctx, { count: 'x' }))).toBe('scim:400:invalidValue');
    expect(await errCode(svc.createUser(ctx, 'not an object'))).toBe('scim:400:invalidSyntax');
    expect(await errCode(svc.createUser(ctx, { userName: 'nope' }))).toBe('scim:400:invalidValue');
    expect(await errCode(svc.createUser(ctx, { userName: 'a@b.co', active: false }))).toBe(
      'scim:400:invalidValue',
    );
    expect(
      await errCode(
        svc.createUser(ctx, { userName: 'a@b.co', emails: [{ value: 'bad', primary: true }] }),
      ),
    ).toBe('scim:400:invalidValue');
    expect(await errCode(svc.getUser(ctx, 'not-uuid'))).toBe('NOT_FOUND_RESOURCE');
    expect(await errCode(svc.deleteUser(ctx, 'not-uuid', null))).toBe('NOT_FOUND_RESOURCE');
    expect(await errCode(svc.patchUser(ctx, uuidv7(), { Operations: [] }, null))).toBe(
      'scim:400:invalidSyntax',
    );
    expect(await errCode(svc.getGroup(ctx, 'x'))).toBe('NOT_FOUND_RESOURCE');
    expect(sqlCalls).toEqual([]);
  });

  it('listUsers with an invalid-email userName filter returns an empty ListResponse without querying', async () => {
    const { deps, sqlCalls } = makeDeps();
    const svc = new ScimService(deps, { features: { isEnabled: () => Promise.resolve(true) } });
    const r = await svc.listUsers(makeCtx(T), { filter: 'userName eq "not-an-email"' });
    expect(r).toMatchObject({ totalResults: 0, itemsPerPage: 0, startIndex: 1, Resources: [] });
    expect(sqlCalls).toEqual([]);
  });
});

describe('SsoService (API-013 pass-through)', () => {
  const allow = { assertAllowed: () => Promise.resolve() };
  const base = { enforceSso: false, mfaRequired: true };
  const setup = (egress = allow) => {
    const h = makeDeps();
    return { ...h, svc: new SsoService(h.deps, egress) };
  };

  it('applies SAML + MFA at the IdP and audits; returns the applied settings', async () => {
    const { svc, idp, audit } = setup();
    const r = await svc.configure(
      makeCtx(T),
      { ...base, enforceSso: true, samlMetadataUrl: 'https://idp.example.com/meta.xml' },
      META,
    );
    expect(r).toMatchObject({
      samlMetadataUrl: 'https://idp.example.com/meta.xml',
      enforceSso: true,
      mfaRequired: true,
      samlMetadataProvided: false,
    });
    expect(idp.calls.saml).toEqual([
      { orgExternalId: 'org_1', metadataUrl: 'https://idp.example.com/meta.xml', enforce: true },
    ]);
    expect(idp.calls.mfa).toEqual([{ orgExternalId: 'org_1', required: true }]);
    expect(audit.actions()).toEqual(['identity.sso.update']);
    expect(audit.entries[0]?.entry.reason).toBe('enforceSso=true mfaRequired=true');
  });

  it('validation failures reach neither the IdP nor the audit log', async () => {
    const { svc, idp, audit } = setup();
    const ctx = makeCtx(T);
    const bad: Record<string, unknown>[] = [
      { mfaRequired: true },
      { enforceSso: 'yes', mfaRequired: true },
      { enforceSso: false },
      { ...base, samlMetadataUrl: 'https://a.example/x', samlMetadataXml: '<x/>' },
      { ...base, enforceSso: true },
      { ...base, samlMetadataUrl: 'http://a.example/x' },
      { ...base, samlMetadataUrl: 'https://user:pw@a.example/x' },
      { ...base, samlMetadataUrl: 'not a url' },
      { ...base, samlMetadataUrl: 5 },
      { ...base, samlMetadataUrl: `https://a.example/${'x'.repeat(2048)}` },
      { ...base, samlMetadataXml: '   ' },
      { ...base, samlMetadataXml: 'x'.repeat(512 * 1024 + 1) },
      { ...base, samlMetadataXml: 12 },
    ];
    for (const b of bad)
      expect(await errCode(svc.configure(ctx, b, META)), JSON.stringify(b).slice(0, 80)).toBe(
        'VALIDATION_FAILED',
      );
    expect(idp.calls.saml).toEqual([]);
    expect(idp.calls.mfa).toEqual([]);
    expect(audit.entries).toEqual([]);
  });

  it('SSRF: an egress-denied host is a validation error and never reaches the IdP', async () => {
    const { svc, idp } = setup({ assertAllowed: () => Promise.reject(new Error('private range')) });
    try {
      await svc.configure(
        makeCtx(T),
        { ...base, samlMetadataUrl: 'https://169.254.169.254/meta' },
        META,
      );
      expect.unreachable();
    } catch (e) {
      expect((e as ProblemError).errors?.[0]?.code).toBe('egress_denied');
    }
    expect(idp.calls.saml).toEqual([]);
  });

  it('a tenant with no IdP organization is CONFLICT_STATE and nothing is applied', async () => {
    const { svc, credentials, idp } = setup();
    credentials.org = null;
    expect(
      await errCode(
        svc.configure(makeCtx(T), { ...base, samlMetadataXml: '<EntityDescriptor/>' }, META),
      ),
    ).toBe('CONFLICT_STATE');
    expect(idp.calls.mfa).toEqual([]);
  });
});

describe('WebhookService (API-055, no-SQL paths)', () => {
  const SECRET = 'whsec';
  const NOW = new Date('2026-12-15T10:00:00Z');
  const ts = Math.floor(NOW.getTime() / 1000);
  function setup() {
    const h = makeDeps();
    const dedupe = new MemoryDedupe();
    const svc = new WebhookService(h.deps, new HmacWebhookVerifier(() => [SECRET]), dedupe);
    const call = (
      payload: unknown,
      opts: { provider?: string; sign?: boolean; raw?: Buffer } = {},
    ) => {
      const raw = opts.raw ?? Buffer.from(JSON.stringify(payload));
      const sig = createHmac('sha256', SECRET)
        .update(`${String(ts)}.`)
        .update(raw)
        .digest('hex');
      return svc.receive(
        {
          provider: opts.provider ?? 'idp',
          rawBody: raw,
          headers:
            opts.sign === false
              ? {}
              : { 'x-ems-webhook-signature': sig, 'x-ems-webhook-timestamp': String(ts) },
        },
        'corr',
      );
    };
    return { ...h, dedupe, call };
  }

  it('unknown provider is 404; bad / missing signature is INTEGRATION_SIGNATURE_INVALID and nothing is claimed or resolved', async () => {
    const s = setup();
    expect(await errCode(s.call({}, { provider: 'stripe' }))).toBe('NOT_FOUND_RESOURCE');
    expect(await errCode(s.call({ eventId: 'e', orgId: 'o' }, { sign: false }))).toBe(
      'INTEGRATION_SIGNATURE_INVALID',
    );
    expect(s.dedupe.keys.size).toBe(0);
    expect(s.sqlCalls).toEqual([]);
  });

  it('signed but unusable payloads are ignored (200) without side effects', async () => {
    const s = setup();
    for (const p of [
      'not json',
      [],
      null,
      {},
      { eventId: '', orgId: 'o' },
      { eventId: 'x'.repeat(201), orgId: 'o' },
      { eventId: 'e1' },
      { eventId: 'e1', orgId: '' },
    ]) {
      const raw = typeof p === 'string' ? Buffer.from(p) : Buffer.from(JSON.stringify(p));
      expect(await s.call(null, { raw }), JSON.stringify(p)).toEqual({ result: 'ignored' });
    }
    expect(s.dedupe.keys.size).toBe(0);
  });

  it('tenant comes from the webhook mapping only (body tenant is ignored); unknown org -> unknown_tenant, not claimed', async () => {
    const s = setup();
    expect(
      await s.call({
        eventId: 'e1',
        type: 'user.disabled',
        orgId: 'org_x',
        subject: 's',
        tenantId: T,
      }),
    ).toEqual({ result: 'unknown_tenant' });
    expect(s.dedupe.keys.size).toBe(0);
  });

  it('claims webhook:idp:{eventId} for 24h; a replay is duplicate; non user.disabled types are ignored', async () => {
    const s = setup();
    s.credentials.webhookTenant = T;
    expect(await s.call({ eventId: 'e1', type: 'user.created', orgId: 'o', subject: 's' })).toEqual(
      { result: 'ignored' },
    );
    expect([...s.dedupe.keys]).toEqual([['webhook:idp:e1', WEBHOOK_DEDUPE_TTL_SECONDS]]);
    expect(WEBHOOK_DEDUPE_TTL_SECONDS).toBe(86400);
    expect(
      await s.call({ eventId: 'e1', type: 'user.disabled', orgId: 'o', subject: 's' }),
    ).toEqual({ result: 'duplicate' });
    expect(await s.call({ eventId: 'e2', type: 'user.disabled', orgId: 'o' })).toEqual({
      result: 'ignored',
    });
    expect(s.sqlCalls).toEqual([]); // nothing reached the DB
  });
});

describe('SessionService (API-001..004, no-SQL paths)', () => {
  const REDIRECT = 'https://app.test/cb';
  const verifier = 'v'.repeat(43);
  const ident = { sub: 'sub-1', tid: T, orgId: 'org_1', email: 'a@b.co' };
  function setup(
    over: {
      assertTenantAllowsLogin?: (ctx: { tenantId: string }) => Promise<void>;
      verify?: typeof decodingVerifier;
    } = {},
  ) {
    const h = makeDeps();
    const svc = new SessionService(h.deps, {
      verifier: over.verify ?? decodingVerifier,
      users: {} as UserAdminService,
      redirectUriAllowlist: [REDIRECT],
      ...(over.assertTenantAllowsLogin
        ? { assertTenantAllowsLogin: over.assertTenantAllowsLogin }
        : {}),
    });
    const issue = () =>
      h.idp.issueCode(ident, {
        codeChallenge: FakeIdp.challengeOf(verifier),
        redirectUri: REDIRECT,
      });
    return { ...h, svc, issue };
  }

  it('validates code, PKCE verifier and the exact-match redirect allowlist before calling the IdP', async () => {
    const { svc, idp } = setup();
    let exchanged = 0;
    const orig = idp.exchangeCode.bind(idp);
    idp.exchangeCode = (c) => {
      exchanged++;
      return orig(c);
    };
    const ok = { code: 'abc', codeVerifier: verifier, redirectUri: REDIRECT };
    for (const bad of [
      { ...ok, code: '' },
      { ...ok, code: 'has space' },
      { ...ok, code: 5 },
      { ...ok, codeVerifier: 'short' },
      { ...ok, codeVerifier: 'v'.repeat(129) },
      { ...ok, codeVerifier: `${'v'.repeat(42)}!` },
      { ...ok, redirectUri: 'https://app.test/cb/' },
      { ...ok, redirectUri: 'https://evil.test/cb' },
      { ...ok, redirectUri: undefined },
    ])
      expect(await errCode(svc.createSession(bad as never, META, 'c')), JSON.stringify(bad)).toBe(
        'VALIDATION_FAILED',
      );
    expect(exchanged).toBe(0);
  });

  it('a refused sign-in (tenant locked) leaves no usable refresh token at the IdP', async () => {
    const { svc, idp, issue } = setup({
      assertTenantAllowsLogin: () => Promise.reject(new ProblemError('TENANT_LOCKED')),
    });
    let issued: string | undefined;
    const orig = idp.exchangeCode.bind(idp);
    idp.exchangeCode = async (c) => {
      const t = await orig(c);
      issued = t.refreshToken;
      return t;
    };
    expect(
      await errCode(
        svc.createSession(
          { code: issue(), codeVerifier: verifier, redirectUri: REDIRECT },
          META,
          'c',
        ),
      ),
    ).toBe('TENANT_LOCKED');
    expect(issued).toBeTruthy();
    expect(await errCode(idp.refresh({ refreshToken: issued as string }))).toBe(
      'AUTH_TOKEN_INVALID',
    );
  });

  it('IdP exchange failure (bad PKCE) is AUTH_TOKEN_INVALID', async () => {
    const { svc, issue } = setup();
    expect(
      await errCode(
        svc.createSession(
          { code: issue(), codeVerifier: 'z'.repeat(43), redirectUri: REDIRECT },
          META,
          'c',
        ),
      ),
    ).toBe('AUTH_TOKEN_INVALID');
  });

  it('refresh needs a token; tenant-lock failure revokes both the rotated and the presented token', async () => {
    const { svc, idp, issue } = setup({
      assertTenantAllowsLogin: () => Promise.reject(new ProblemError('TENANT_LOCKED')),
    });
    expect(await errCode(svc.refresh(undefined, 'c'))).toBe('AUTH_TOKEN_MISSING');
    expect(await errCode(svc.refresh('', 'c'))).toBe('AUTH_TOKEN_MISSING');
    const first = await idp.exchangeCode({
      code: issue(),
      codeVerifier: verifier,
      redirectUri: REDIRECT,
    });
    let rotated: string | undefined;
    const orig = idp.refresh.bind(idp);
    idp.refresh = async (r) => {
      const t = await orig(r);
      rotated = t.refreshToken;
      return t;
    };
    expect(await errCode(svc.refresh(first.refreshToken, 'c'))).toBe('TENANT_LOCKED');
    expect(await errCode(idp.refresh({ refreshToken: rotated as string }))).toBe(
      'AUTH_TOKEN_INVALID',
    );
  });

  it('logout: no token is a silent no-op; success revokes; IdP failure surfaces INTEGRATION_PROVIDER_UNAVAILABLE and is reported', async () => {
    const h = setup();
    await h.svc.logout(undefined);
    await h.svc.logout('');
    const ts = await h.idp.exchangeCode({
      code: h.issue(),
      codeVerifier: verifier,
      redirectUri: REDIRECT,
    });
    await h.svc.logout(ts.refreshToken);
    expect(await errCode(h.idp.refresh({ refreshToken: ts.refreshToken as string }))).toBe(
      'AUTH_TOKEN_INVALID',
    );
    await h.svc.logout('unknown-token'); // 204 even when unknown
    const reported: string[] = [];
    const bad = makeDeps({ onBackgroundError: (w) => reported.push(w) });
    bad.idp.revokeRefreshToken = () => Promise.reject(new Error('idp down'));
    const svc = new SessionService(bad.deps, {
      verifier: decodingVerifier,
      users: {} as UserAdminService,
      redirectUriAllowlist: [],
    });
    expect(await errCode(svc.logout('rt'))).toBe('INTEGRATION_PROVIDER_UNAVAILABLE');
    expect(reported).toEqual(['idp.revokeRefreshToken']);
  });

  it('resolvePrincipal rejects a token the verifier refuses (no SQL reached)', async () => {
    const { svc, sqlCalls } = setup({
      verify: { verifyTenant: () => Promise.reject(new ProblemError('AUTH_TOKEN_INVALID')) },
    });
    expect(await errCode(svc.resolvePrincipal('bad', 'c'))).toBe('AUTH_TOKEN_INVALID');
    expect(sqlCalls).toEqual([]);
  });

  it('satisfiesStepUp needs mfa AND a recent authentication (default 10 min, boundary inclusive)', () => {
    const now = 10_000;
    expect(SessionService.satisfiesStepUp({ amr: ['pwd', 'mfa'], authTime: now - 600 }, now)).toBe(
      true,
    );
    expect(SessionService.satisfiesStepUp({ amr: ['pwd', 'mfa'], authTime: now - 601 }, now)).toBe(
      false,
    );
    expect(SessionService.satisfiesStepUp({ amr: ['pwd'], authTime: now }, now)).toBe(false);
    expect(SessionService.satisfiesStepUp({ amr: ['mfa'], authTime: now - 30 }, now, 20)).toBe(
      false,
    );
  });
});
