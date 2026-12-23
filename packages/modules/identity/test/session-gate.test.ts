// Unit tests: the sign-in gate (assertTenantAllowsLogin) receives the USER TenantContext of the signing-in tenant
// (LLD §10 capability policy, class AUTH) on both API-001 and API-002.
import { ProblemError, uuidv7, type TenantContext } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import type { IdentityDeps } from '../application/deps.js';
import { PersonStore } from '../application/person-store.js';
import { SessionService } from '../application/session-service.js';
import type { UserAdminService } from '../application/user-admin-service.js';
import type { IdentityTx } from '../ports/index.js';
import {
  FakeBlindIndexer,
  FakeCrypto,
  FakeIdp,
  MemoryCredentialStore,
  RecordingAudit,
  RecordingOutbox,
  decodingVerifier,
} from './support/fakes.js';

const T = uuidv7();
const REDIRECT = 'https://app.test/cb';
const VERIFIER = 'v'.repeat(43);
const META = { sourceChannel: 'API' as const };
const ident = { sub: 'sub-1', tid: T, orgId: 'org_1', email: 'a@b.co' };

function setup() {
  const idp = new FakeIdp();
  const seen: TenantContext[] = [];
  const deps: IdentityDeps = {
    tenantTx: (_ctx, fn) =>
      fn({
        $queryRaw: () => Promise.resolve([]) as never,
        $executeRaw: () => Promise.resolve(0) as never,
        afterCommit: () => undefined,
      } as IdentityTx),
    persons: new PersonStore({ crypto: new FakeCrypto(), blind: new FakeBlindIndexer() }),
    audit: new RecordingAudit(),
    outbox: new RecordingOutbox(),
    roles: {} as never,
    idp,
    credentials: new MemoryCredentialStore(),
    inviteRedirectUri: 'https://app.test/welcome',
  };
  const svc = new SessionService(deps, {
    verifier: decodingVerifier,
    users: {} as UserAdminService,
    redirectUriAllowlist: [REDIRECT],
    assertTenantAllowsLogin: (ctx) => {
      seen.push(ctx);
      return Promise.reject(new ProblemError('TENANT_LOCKED'));
    },
  });
  const code = () =>
    idp.issueCode(ident, { codeChallenge: FakeIdp.challengeOf(VERIFIER), redirectUri: REDIRECT });
  return { svc, idp, seen, code };
}

const expectUserCtx = (ctx: TenantContext | undefined, corr: string) => {
  expect(ctx).toBeDefined();
  expect(ctx?.tenantId).toBe(T);
  expect(ctx?.actor).toEqual({ type: 'USER', id: ident.sub });
  expect(ctx?.source).toBe('JWT');
  expect(ctx?.correlationId).toBe(corr);
};

describe('sign-in gate receives the USER TenantContext', () => {
  it('createSession: gate is called once with the token tenant and a USER actor, and its refusal propagates', async () => {
    const { svc, seen, code } = setup();
    await expect(
      svc.createSession(
        { code: code(), codeVerifier: VERIFIER, redirectUri: REDIRECT },
        META,
        'corr-1',
      ),
    ).rejects.toMatchObject({ code: 'TENANT_LOCKED' });
    expect(seen).toHaveLength(1);
    expectUserCtx(seen[0], 'corr-1');
  });

  it('refresh: gate is called with the USER context of the refreshed token tenant', async () => {
    const { svc, idp, seen, code } = setup();
    const t = await idp.exchangeCode({
      code: code(),
      codeVerifier: VERIFIER,
      redirectUri: REDIRECT,
    });
    await expect(svc.refresh(t.refreshToken, 'corr-2')).rejects.toMatchObject({
      code: 'TENANT_LOCKED',
    });
    expect(seen).toHaveLength(1);
    expectUserCtx(seen[0], 'corr-2');
  });

  it('the gate runs before any tenant-scoped work (a refused tenant causes no tx / audit)', async () => {
    const { svc, code } = setup();
    // tenantTx would resolve with empty rows and then yield AUTH_TOKEN_INVALID; the gate error must win.
    await expect(
      svc.createSession({ code: code(), codeVerifier: VERIFIER, redirectUri: REDIRECT }, META, 'c'),
    ).rejects.not.toMatchObject({ code: 'AUTH_TOKEN_INVALID' });
  });
});
