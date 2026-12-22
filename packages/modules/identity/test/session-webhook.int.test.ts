// Integration (Docker): SessionService API-001..004 + request principal, and WebhookService API-055, on PostgreSQL 16.
import { createHmac } from 'node:crypto';

import { isProblemError, uuidv7 } from '@ems/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { SessionService } from '../application/session-service.js';
import { UserAdminService } from '../application/user-admin-service.js';
import { WebhookService } from '../application/webhook-service.js';
import { HmacWebhookVerifier } from '../infrastructure/hmac-webhook-verifier.js';
import { MemoryDedupe, FakeIdp, decodingVerifier, type FakeIdentity } from './support/fakes.js';
import { startStack, type Stack } from './support/stack.js';

const META = { sourceChannel: 'API' as const, clientIp: '203.0.113.7', userAgent: 'vitest' };
const REDIRECT = 'https://app.test/cb';
const VERIFIER = 'p'.repeat(43);
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return isProblemError(e) ? e.code : `non-problem:${String(e)}`;
  }
  return 'NO_ERROR';
};

describe('SessionService + WebhookService on PostgreSQL', () => {
  let s: Stack;
  let users: UserAdminService;
  let sessions: SessionService;
  let A: string;
  let B: string;
  let orgA: string;
  let locked: Set<string>;

  const login = (id: FakeIdentity) =>
    sessions.createSession(
      {
        code: s.idp.issueCode(id, {
          codeChallenge: FakeIdp.challengeOf(VERIFIER),
          redirectUri: REDIRECT,
        }),
        codeVerifier: VERIFIER,
        redirectUri: REDIRECT,
      },
      META,
      'corr-login',
    );
  const row = async (tenantId: string, id: string) =>
    (
      await s.qt<{
        status: string;
        idp_subject: string | null;
        last_login_at: Date | null;
        version: number;
      }>(
        tenantId,
        `SELECT status, idp_subject, last_login_at, version FROM app.user_accounts WHERE tenant_id=$1 AND id=$2`,
        [tenantId, id],
      )
    )[0];
  const ident = (
    tenantId: string,
    sub: string,
    email: string,
    over: Partial<FakeIdentity> = {},
  ): FakeIdentity => ({
    sub,
    tid: tenantId,
    orgId: tenantId === A ? orgA : 'org_beta',
    email,
    ...over,
  });
  const invite = (tenantId: string, email: string) =>
    users.invite(s.ctxFor(tenantId), { email, displayName: 'Invitee', locale: 'en' }, META);

  beforeAll(async () => {
    s = await startStack();
    users = new UserAdminService(s.deps);
    locked = new Set();
    sessions = new SessionService(s.deps, {
      verifier: decodingVerifier,
      users,
      redirectUriAllowlist: [REDIRECT],
      assertTenantAllowsLogin: (c) => {
        if (locked.has(c.tenantId))
          throw Object.assign(new Error('locked'), { code: 'TENANT_LOCKED' });
        return Promise.resolve();
      },
    });
    ({ tenantId: A, orgId: orgA } = await s.seedTenant('acme'));
    ({ tenantId: B } = await s.seedTenant('beta'));
  });
  afterAll(async () => {
    await s?.stop();
  });
  beforeEach(() => {
    s.audit.entries.length = 0;
    s.outbox.events.length = 0;
    locked.clear();
  });

  describe('API-001 createSession', () => {
    it('first sign-in links the INVITED account by verified e-mail: ACTIVE + subject, EVT-006, audit, refresh token for the cookie', async () => {
      const inv = await invite(A, 'first@acme.test');
      s.outbox.events.length = 0;
      s.audit.entries.length = 0;
      const r = await login(ident(A, 'sub-first', 'First@Acme.test'));
      expect(r).toMatchObject({ firstLogin: true, tenantId: A, expiresIn: 300 });
      expect(r.user).toMatchObject({ id: inv.id, status: 'ACTIVE', email: 'f***@acme.test' });
      expect(r.refreshToken).toBeTruthy();
      expect(await row(A, inv.id)).toMatchObject({ status: 'ACTIVE', idp_subject: 'sub-first' });
      expect((await row(A, inv.id))?.last_login_at).toBeInstanceOf(Date);
      expect(s.outbox.events.map((e) => [e.eventType, e.aggregateId])).toEqual([
        ['identity.user.activated', inv.id],
      ]);
      expect(
        s.audit.entries.map((e) => [e.entry.action, e.actorId, e.entry.sourceChannel]),
      ).toEqual([['identity.session.create', inv.id, 'API']]);
    });

    it('later sign-ins do not re-activate: firstLogin false, last_login_at touched, no EVT-006', async () => {
      const inv = await invite(A, 'again@acme.test');
      await login(ident(A, 'sub-again', 'again@acme.test'));
      s.outbox.events.length = 0;
      const before = (await row(A, inv.id))?.last_login_at as Date;
      await new Promise((r) => setTimeout(r, 15));
      const r = await login(ident(A, 'sub-again', 'again@acme.test'));
      expect(r.firstLogin).toBe(false);
      expect(((await row(A, inv.id))?.last_login_at as Date).getTime()).toBeGreaterThan(
        before.getTime(),
      );
      expect(s.outbox.events).toEqual([]);
    });

    it('refuses an unverified e-mail, an unknown e-mail and an unknown subject (AUTH_TOKEN_INVALID) and leaves no live refresh token', async () => {
      const inv = await invite(A, 'unverified@acme.test');
      let rt: string | undefined;
      const orig = s.idp.exchangeCode.bind(s.idp);
      s.idp.exchangeCode = async (c) => {
        const t = await orig(c);
        rt = t.refreshToken;
        return t;
      };
      try {
        expect(
          await code(login(ident(A, 'sub-u', 'unverified@acme.test', { emailVerified: false }))),
        ).toBe('AUTH_TOKEN_INVALID');
        expect(await code(s.idp.refresh({ refreshToken: rt as string }))).toBe(
          'AUTH_TOKEN_INVALID',
        );
        expect(await code(login(ident(A, 'sub-x', 'nobody@acme.test')))).toBe('AUTH_TOKEN_INVALID');
      } finally {
        s.idp.exchangeCode = orig;
      }
      expect(await row(A, inv.id)).toMatchObject({ status: 'INVITED', idp_subject: null });
    });

    it("cross-tenant: an IdP identity of tenant B cannot claim tenant A's invitation even with the same e-mail", async () => {
      const inv = await invite(A, 'cross@x.test');
      expect(await code(login(ident(B, 'sub-b', 'cross@x.test')))).toBe('AUTH_TOKEN_INVALID');
      expect(await row(A, inv.id)).toMatchObject({ status: 'INVITED', idp_subject: null });
    });

    it('a revoked (DEACTIVATED) invitation cannot be claimed by e-mail', async () => {
      const inv = await invite(A, 'revoked@acme.test');
      await users.patch(s.ctxFor(A), inv.id, { status: 'DEACTIVATED' }, [inv.version], META);
      expect(await code(login(ident(A, 'sub-rev', 'revoked@acme.test')))).toBe(
        'AUTH_TOKEN_INVALID',
      );
      expect((await row(A, inv.id))?.status).toBe('DEACTIVATED');
    });

    it('SUSPENDED / DEACTIVATED subjects get AUTH_SESSION_REVOKED', async () => {
      const sus = await s.seedUser(A, {
        email: 'sus@acme.test',
        status: 'SUSPENDED',
        subject: 'sub-sus',
      });
      const dea = await s.seedUser(A, {
        email: 'dea@acme.test',
        status: 'DEACTIVATED',
        subject: 'sub-dea',
      });
      expect(await code(login(ident(A, 'sub-sus', 'sus@acme.test')))).toBe('AUTH_SESSION_REVOKED');
      expect(await code(login(ident(A, 'sub-dea', 'dea@acme.test')))).toBe('AUTH_SESSION_REVOKED');
      expect((await row(A, sus))?.status).toBe('SUSPENDED');
      expect((await row(A, dea))?.status).toBe('DEACTIVATED');
    });

    it('a tenant refused by the tenant-status gate cannot sign in', async () => {
      await invite(A, 'gate@acme.test');
      locked.add(A);
      await expect(login(ident(A, 'sub-gate', 'gate@acme.test'))).rejects.toThrow('locked');
    });

    it('an authorization code is single use (replay -> AUTH_TOKEN_INVALID)', async () => {
      await s.seedUser(A, { email: 'replay@acme.test', subject: 'sub-replay' });
      const c = s.idp.issueCode(ident(A, 'sub-replay', 'replay@acme.test'), {
        codeChallenge: FakeIdp.challengeOf(VERIFIER),
        redirectUri: REDIRECT,
      });
      const input = { code: c, codeVerifier: VERIFIER, redirectUri: REDIRECT };
      await sessions.createSession(input, META, 'c');
      expect(await code(sessions.createSession(input, META, 'c'))).toBe('AUTH_TOKEN_INVALID');
    });

    it('a failed audit write rolls the link back (user stays INVITED) and the refresh token is discarded', async () => {
      const inv = await invite(A, 'auditfail@acme.test');
      s.audit.failNext = true;
      await expect(login(ident(A, 'sub-af', 'auditfail@acme.test'))).rejects.toThrow('audit down');
      expect(await row(A, inv.id)).toMatchObject({ status: 'INVITED', idp_subject: null });
    });

    it('two simultaneous first sign-ins link exactly once (no duplicate subject, no double activation event)', async () => {
      const inv = await invite(A, 'race@acme.test');
      s.outbox.events.length = 0;
      const r = await Promise.allSettled([
        login(ident(A, 'sub-race', 'race@acme.test')),
        login(ident(A, 'sub-race', 'race@acme.test')),
      ]);
      expect(r.filter((x) => x.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
      expect(await row(A, inv.id)).toMatchObject({ status: 'ACTIVE', idp_subject: 'sub-race' });
      expect(s.outbox.types().filter((t) => t === 'identity.user.activated')).toHaveLength(1);
      for (const x of r)
        if (x.status === 'rejected')
          expect((x.reason as { code?: string }).code).toBe('AUTH_TOKEN_INVALID');
    });
  });

  describe('API-002 refresh', () => {
    it('rotates for an ACTIVE user; the old refresh token is dead', async () => {
      await s.seedUser(A, { email: 'rf@acme.test', subject: 'sub-rf' });
      const first = await login(ident(A, 'sub-rf', 'rf@acme.test'));
      const next = await sessions.refresh(first.refreshToken, 'c');
      expect(next.refreshToken).toBeTruthy();
      expect(next.refreshToken).not.toBe(first.refreshToken);
      expect(await code(sessions.refresh(first.refreshToken, 'c'))).toBe('AUTH_TOKEN_INVALID');
    });

    it('a user suspended after login gets AUTH_SESSION_REVOKED and the rotated token is revoked', async () => {
      const id = await s.seedUser(A, { email: 'rs@acme.test', subject: 'sub-rs' });
      const first = await login(ident(A, 'sub-rs', 'rs@acme.test'));
      const v = (await row(A, id))?.version as number;
      await users.patch(s.ctxFor(A), id, { status: 'SUSPENDED' }, [v], META);
      let rotated: string | undefined;
      const orig = s.idp.refresh.bind(s.idp);
      s.idp.refresh = async (r) => {
        const t = await orig(r);
        rotated = t.refreshToken;
        return t;
      };
      try {
        expect(await code(sessions.refresh(first.refreshToken, 'c'))).toBe('AUTH_SESSION_REVOKED');
      } finally {
        s.idp.refresh = orig;
      }
      expect(await code(s.idp.refresh({ refreshToken: rotated as string }))).toBe(
        'AUTH_TOKEN_INVALID',
      );
    });
  });

  describe('API-003 logout', () => {
    it('revokes the refresh token at the IdP', async () => {
      await s.seedUser(A, { email: 'lo@acme.test', subject: 'sub-lo' });
      const first = await login(ident(A, 'sub-lo', 'lo@acme.test'));
      await sessions.logout(first.refreshToken);
      expect(await code(sessions.refresh(first.refreshToken, 'c'))).toBe('AUTH_TOKEN_INVALID');
    });
  });

  describe('request principal + API-004 me', () => {
    it('resolves an ACTIVE account: actor is the user id (never the IdP subject), claims carried through, RLS context is the token tenant', async () => {
      const id = await s.seedUser(A, {
        email: 'pr@acme.test',
        subject: 'sub-pr',
        displayName: 'Pat Principal',
      });
      const tok = s.idp.mint(ident(A, 'sub-pr', 'pr@acme.test', { amr: ['pwd', 'mfa'] }), 'sid-77');
      const p = await sessions.resolvePrincipal(tok, 'corr-9');
      expect(p).toMatchObject({
        userId: id,
        subject: 'sub-pr',
        sessionId: 'sid-77',
        orgId: orgA,
        amr: ['pwd', 'mfa'],
      });
      expect(p.ctx).toMatchObject({ tenantId: A, source: 'JWT', correlationId: 'corr-9' });
      expect(p.ctx.actor).toEqual({ type: 'USER', id });
      const me = await sessions.me(p);
      expect(me.tenantId).toBe(A);
      expect(me.person).toMatchObject({ displayName: 'Pat Principal', email: 'p***@acme.test' });
    });

    it('unknown subject -> AUTH_TOKEN_INVALID; SUSPENDED / DEACTIVATED / INVITED -> AUTH_SESSION_REVOKED', async () => {
      await s.seedUser(A, { email: 'q1@acme.test', status: 'SUSPENDED', subject: 'sub-q1' });
      await s.seedUser(A, { email: 'q2@acme.test', status: 'DEACTIVATED', subject: 'sub-q2' });
      await s.seedUser(A, { email: 'q3@acme.test', status: 'INVITED', subject: 'sub-q3' });
      expect(
        await code(sessions.resolvePrincipal(s.idp.mint(ident(A, 'sub-none', 'x@y.co')), 'c')),
      ).toBe('AUTH_TOKEN_INVALID');
      for (const sub of ['sub-q1', 'sub-q2', 'sub-q3'])
        expect(
          await code(sessions.resolvePrincipal(s.idp.mint(ident(A, sub, 'x@y.co')), 'c')),
          sub,
        ).toBe('AUTH_SESSION_REVOKED');
    });

    it('tenant isolation: a token of tenant B naming a subject that only exists in tenant A resolves to nothing', async () => {
      await s.seedUser(A, { email: 'iso@acme.test', subject: 'sub-iso' });
      expect(
        await code(
          sessions.resolvePrincipal(s.idp.mint(ident(B, 'sub-iso', 'iso@acme.test')), 'c'),
        ),
      ).toBe('AUTH_TOKEN_INVALID');
    });

    it('the same IdP subject in two tenants maps to each tenant own account', async () => {
      const a = await s.seedUser(A, { email: 'same@a.test', subject: 'sub-same' });
      const b = await s.seedUser(B, { email: 'same@b.test', subject: 'sub-same' });
      expect(
        (await sessions.resolvePrincipal(s.idp.mint(ident(A, 'sub-same', 'x@y.co')), 'c')).userId,
      ).toBe(a);
      expect(
        (await sessions.resolvePrincipal(s.idp.mint(ident(B, 'sub-same', 'x@y.co')), 'c')).userId,
      ).toBe(b);
    });
  });

  describe('API-055 webhook', () => {
    const SECRET = 'whsec-int';
    const dedupe = new MemoryDedupe();
    let hooks: WebhookService;
    const NOW = new Date();
    const send = (payload: Record<string, unknown>, o: { secret?: string } = {}) => {
      const raw = Buffer.from(JSON.stringify(payload));
      const ts = Math.floor(NOW.getTime() / 1000);
      const sig = createHmac('sha256', o.secret ?? SECRET)
        .update(`${String(ts)}.`)
        .update(raw)
        .digest('hex');
      return hooks.receive(
        {
          provider: 'idp',
          rawBody: raw,
          headers: { 'x-ems-webhook-signature': sig, 'x-ems-webhook-timestamp': String(ts) },
        },
        'corr-wh',
      );
    };
    beforeAll(() => {
      hooks = new WebhookService(
        { ...s.deps, now: () => NOW },
        new HmacWebhookVerifier(() => [SECRET]),
        dedupe,
      );
    });

    it('user.disabled suspends the ACTIVE account of the mapped tenant, audits (WEBHOOK) and emits EVT-007', async () => {
      const id = await s.seedUser(A, { email: 'wh1@acme.test', subject: 'sub-wh1' });
      expect(
        await send({ eventId: 'ev-1', type: 'user.disabled', orgId: orgA, subject: 'sub-wh1' }),
      ).toEqual({ result: 'processed' });
      expect((await row(A, id))?.status).toBe('SUSPENDED');
      expect(
        s.audit.entries.map((e) => [e.entry.action, e.entry.sourceChannel, e.actorId, e.tenantId]),
      ).toEqual([['identity.user.suspend', 'WEBHOOK', 'idp', A]]);
      expect(s.outbox.events.map((e) => [e.eventType, e.payload['newStatus']])).toEqual([
        ['identity.user.deactivated', 'SUSPENDED'],
      ]);
    });

    it('is idempotent: the same event id again is duplicate and changes nothing', async () => {
      const id = await s.seedUser(A, { email: 'wh2@acme.test', subject: 'sub-wh2' });
      const ev = { eventId: 'ev-2', type: 'user.disabled', orgId: orgA, subject: 'sub-wh2' };
      expect(await send(ev)).toEqual({ result: 'processed' });
      const v = (await row(A, id))?.version;
      s.outbox.events.length = 0;
      expect(await send(ev)).toEqual({ result: 'duplicate' });
      expect((await row(A, id))?.version).toBe(v);
      expect(s.outbox.events).toEqual([]);
    });

    it('rejects a wrong-secret signature before any lookup (INTEGRATION_SIGNATURE_INVALID)', async () => {
      const id = await s.seedUser(A, { email: 'wh3@acme.test', subject: 'sub-wh3' });
      expect(
        await code(
          send(
            { eventId: 'ev-3', type: 'user.disabled', orgId: orgA, subject: 'sub-wh3' },
            { secret: 'attacker' },
          ),
        ),
      ).toBe('INTEGRATION_SIGNATURE_INVALID');
      expect((await row(A, id))?.status).toBe('ACTIVE');
      expect(dedupe.keys.has('webhook:idp:ev-3')).toBe(false);
    });

    it('tenant is taken from the org mapping, never the body: tenant B user with the same subject is untouched', async () => {
      const a = await s.seedUser(A, { email: 'wh4@a.test', subject: 'sub-wh4' });
      const b = await s.seedUser(B, { email: 'wh4@b.test', subject: 'sub-wh4' });
      await send({
        eventId: 'ev-4',
        type: 'user.disabled',
        orgId: orgA,
        subject: 'sub-wh4',
        tenantId: B,
      });
      expect((await row(A, a))?.status).toBe('SUSPENDED');
      expect((await row(B, b))?.status).toBe('ACTIVE');
    });

    it('unknown org and revoked mapping -> unknown_tenant (nothing processed); unknown subject / non-ACTIVE user -> processed as a no-op', async () => {
      expect(
        await send({ eventId: 'ev-5', type: 'user.disabled', orgId: 'org_unknown', subject: 'x' }),
      ).toEqual({ result: 'unknown_tenant' });
      const { tenantId: R, orgId } = await s.seedTenant('revokedmap');
      await s.controlRw.query(
        `UPDATE control.webhook_mappings SET status='REVOKED' WHERE tenant_id=$1`,
        [R],
      );
      expect(await send({ eventId: 'ev-6', type: 'user.disabled', orgId, subject: 'x' })).toEqual({
        result: 'unknown_tenant',
      });
      expect(
        await send({
          eventId: 'ev-7',
          type: 'user.disabled',
          orgId: orgA,
          subject: 'no-such-subject',
        }),
      ).toEqual({ result: 'processed' });
      const sus = await s.seedUser(A, {
        email: 'wh8@acme.test',
        status: 'SUSPENDED',
        subject: 'sub-wh8',
      });
      s.outbox.events.length = 0;
      await send({ eventId: 'ev-8', type: 'user.disabled', orgId: orgA, subject: 'sub-wh8' });
      expect((await row(A, sus))?.status).toBe('SUSPENDED');
      expect(s.outbox.events).toEqual([]);
    });

    it('a DEACTIVATED user is never re-suspended (terminal state preserved)', async () => {
      const id = await s.seedUser(A, {
        email: 'wh9@acme.test',
        status: 'DEACTIVATED',
        subject: 'sub-wh9',
      });
      await send({ eventId: 'ev-9', type: 'user.disabled', orgId: orgA, subject: 'sub-wh9' });
      expect((await row(A, id))?.status).toBe('DEACTIVATED');
    });

    it('other event types are claimed but ignored', async () => {
      const id = await s.seedUser(A, { email: 'wh10@acme.test', subject: 'sub-wh10' });
      expect(
        await send({ eventId: 'ev-10', type: 'user.updated', orgId: orgA, subject: 'sub-wh10' }),
      ).toEqual({ result: 'ignored' });
      expect((await row(A, id))?.status).toBe('ACTIVE');
    });
  });

  it('uuidv7 sanity: ids used for fixtures are unique', () => {
    expect(uuidv7()).not.toBe(uuidv7());
  });
});
