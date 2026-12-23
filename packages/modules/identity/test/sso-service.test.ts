// Unit tests: SsoService (API-013 PUT /identity/sso) with a fake SsoConfigStore — first-write / If-Match / CAS
// semantics (428 / 412), IdP side effects outside any tenant transaction, audit on success only.
import { isProblemError, uuidv7 } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import type { IdentityDeps } from '../application/deps.js';
import { PersonStore } from '../application/person-store.js';
import { SsoService } from '../application/sso-service.js';
import type { IdentityTx, SsoConfigRow, SsoConfigStore } from '../ports/index.js';
import {
  FakeBlindIndexer,
  FakeCrypto,
  FakeIdp,
  MemoryCredentialStore,
  RecordingAudit,
  RecordingOutbox,
  makeCtx,
} from './support/fakes.js';

const T = uuidv7();
const META = { sourceChannel: 'API' as const };
const BODY = { enforceSso: false, mfaRequired: true };

const errInfo = async (p: Promise<unknown>): Promise<{ code: string; status?: number | null }> => {
  try {
    await p;
  } catch (e) {
    if (isProblemError(e)) return { code: e.code, status: e.status };
    return { code: `non-problem:${String(e)}` };
  }
  return { code: 'NO_ERROR' };
};

/** In-memory store with the documented CAS contract of the port (null expected = create only). */
class FakeSsoStore implements SsoConfigStore {
  rows = new Map<string, SsoConfigRow>();
  saves: { expected: readonly number[] | null; updatedBy: string | null }[] = [];
  get(_tx: IdentityTx, tenantId: string) {
    return Promise.resolve(this.rows.get(tenantId) ?? null);
  }
  save(
    _tx: IdentityTx,
    tenantId: string,
    value: Omit<SsoConfigRow, 'updatedAt' | 'version'>,
    expected: readonly number[] | null,
    updatedBy: string | null,
  ) {
    this.saves.push({ expected, updatedBy });
    const cur = this.rows.get(tenantId);
    if (expected === null ? cur !== undefined : !cur || !expected.includes(cur.version))
      return Promise.resolve(null);
    const row: SsoConfigRow = {
      ...value,
      updatedAt: new Date('2026-12-15T10:00:00Z'),
      version: (cur?.version ?? 0) + 1,
    };
    this.rows.set(tenantId, row);
    return Promise.resolve(row);
  }
}

function setup() {
  const audit = new RecordingAudit();
  const idp = new FakeIdp();
  const store = new FakeSsoStore();
  const credentials = new MemoryCredentialStore();
  const state = { inTx: false, txOpened: 0, idpCallsInTx: 0 };
  const deps: IdentityDeps = {
    tenantTx: async (_ctx, fn) => {
      state.inTx = true;
      state.txOpened++;
      try {
        return await fn({
          $queryRaw: () => Promise.resolve([]) as never,
          $executeRaw: () => Promise.resolve(0) as never,
          afterCommit: () => undefined,
        } as IdentityTx);
      } finally {
        state.inTx = false;
      }
    },
    persons: new PersonStore({ crypto: new FakeCrypto(), blind: new FakeBlindIndexer() }),
    audit,
    outbox: new RecordingOutbox(),
    roles: {} as never,
    idp,
    credentials,
    inviteRedirectUri: 'https://app.test/welcome',
    now: () => new Date('2026-12-15T10:00:00Z'),
  };
  // Observe where the IdP side effects happen relative to a tenant transaction.
  for (const m of ['configureSamlFederation', 'setMfaPolicy'] as const) {
    const orig = idp[m].bind(idp) as (a: never) => Promise<void>;
    (idp as unknown as Record<string, unknown>)[m] = (a: never) => {
      if (state.inTx) state.idpCallsInTx++;
      return orig(a);
    };
  }
  const svc = new SsoService(deps, { assertAllowed: () => Promise.resolve() }, store);
  return { svc, audit, idp, store, state, credentials };
}

describe('SsoService.configure with a SsoConfigStore (CAS)', () => {
  it('first PUT without If-Match succeeds, returns version 1, applies IdP config and audits once', async () => {
    const { svc, store, idp, audit } = setup();
    const ctx = makeCtx(T);
    const out = await svc.configure(ctx, BODY, META);
    expect(out).toMatchObject({
      enforceSso: false,
      mfaRequired: true,
      samlMetadataUrl: null,
      samlMetadataProvided: false,
      version: 1,
      appliedAt: '2026-12-15T10:00:00.000Z',
    });
    expect(store.rows.get(T)?.version).toBe(1);
    expect(store.saves).toEqual([{ expected: null, updatedBy: ctx.actor.id }]);
    expect(idp.calls.mfa).toEqual([{ orgExternalId: 'org_1', required: true }]);
    expect(idp.calls.saml).toHaveLength(1);
    expect(audit.actions()).toEqual(['identity.sso.update']);
    expect(audit.entries[0]?.tenantId).toBe(T);
  });

  it('second PUT without If-Match -> 428 VALIDATION_PRECONDITION_REQUIRED, no IdP call, no audit', async () => {
    const { svc, idp, audit, store } = setup();
    await svc.configure(makeCtx(T), BODY, META);
    const calls = idp.calls.mfa.length;
    expect(await errInfo(svc.configure(makeCtx(T), BODY, META))).toEqual({
      code: 'VALIDATION_PRECONDITION_REQUIRED',
      status: 428,
    });
    expect(await errInfo(svc.configure(makeCtx(T), BODY, META, []))).toEqual({
      code: 'VALIDATION_PRECONDITION_REQUIRED',
      status: 428,
    });
    expect(idp.calls.mfa).toHaveLength(calls);
    expect(audit.entries).toHaveLength(1);
    expect(store.rows.get(T)?.version).toBe(1);
  });

  it('matching If-Match updates and bumps the version to 2', async () => {
    const { svc, store, audit } = setup();
    await svc.configure(makeCtx(T), BODY, META);
    const out = await svc.configure(
      makeCtx(T),
      { enforceSso: false, mfaRequired: false },
      META,
      [1],
    );
    expect(out.version).toBe(2);
    expect(store.saves.at(-1)?.expected).toEqual([1]);
    expect(audit.entries).toHaveLength(2);
  });

  it('stale version -> 412 CONFLICT_VERSION_MISMATCH before any IdP side effect, no audit, row unchanged', async () => {
    const { svc, idp, audit, store } = setup();
    await svc.configure(makeCtx(T), BODY, META);
    const before = idp.calls.mfa.length;
    expect(await errInfo(svc.configure(makeCtx(T), BODY, META, [7]))).toEqual({
      code: 'CONFLICT_VERSION_MISMATCH',
      status: 412,
    });
    expect(idp.calls.mfa).toHaveLength(before);
    expect(idp.calls.saml).toHaveLength(1);
    expect(audit.entries).toHaveLength(1);
    expect(store.rows.get(T)?.version).toBe(1);
  });

  it('first PUT that carries If-Match -> 412 (nothing to match), no IdP call, no audit', async () => {
    const { svc, idp, audit, store } = setup();
    expect(await errInfo(svc.configure(makeCtx(T), BODY, META, [1]))).toEqual({
      code: 'CONFLICT_VERSION_MISMATCH',
      status: 412,
    });
    expect(idp.calls.mfa).toEqual([]);
    expect(idp.calls.saml).toEqual([]);
    expect(audit.entries).toEqual([]);
    expect(store.rows.size).toBe(0);
  });

  it('a concurrent writer winning between precondition read and save -> 412 and no audit row', async () => {
    const { svc, store, audit } = setup();
    await svc.configure(makeCtx(T), BODY, META);
    const orig = store.save.bind(store);
    store.save = (...a) => {
      const cur = store.rows.get(T);
      if (cur) store.rows.set(T, { ...cur, version: cur.version + 1 }); // someone else saved first
      return orig(...a);
    };
    expect(await errInfo(svc.configure(makeCtx(T), BODY, META, [1]))).toEqual({
      code: 'CONFLICT_VERSION_MISMATCH',
      status: 412,
    });
    expect(audit.entries).toHaveLength(1);
  });

  it('the IdP is called outside any tenant transaction', async () => {
    const { svc, state, idp } = setup();
    await svc.configure(makeCtx(T), BODY, META);
    expect(idp.calls.saml).toHaveLength(1);
    expect(idp.calls.mfa).toHaveLength(1);
    expect(state.idpCallsInTx).toBe(0);
    expect(state.txOpened).toBe(2); // precondition read + save/audit, IdP between them
  });

  it('audit is written on success only: an IdP failure leaves no audit and no row', async () => {
    const { svc, idp, audit, store } = setup();
    idp.setMfaPolicy = () => Promise.reject(new Error('idp down'));
    await expect(svc.configure(makeCtx(T), BODY, META)).rejects.toThrow('idp down');
    expect(audit.entries).toEqual([]);
    expect(store.rows.size).toBe(0);
  });

  it('an audit failure fails the request (save + audit share one tx)', async () => {
    const { svc, audit } = setup();
    audit.failNext = true;
    await expect(svc.configure(makeCtx(T), BODY, META)).rejects.toThrow('audit down');
  });

  it('invalid input is rejected before any store read, IdP call or audit', async () => {
    const { svc, idp, audit, state } = setup();
    for (const bad of [
      { enforceSso: 'yes', mfaRequired: true },
      { enforceSso: false, mfaRequired: 1 },
      { enforceSso: true, mfaRequired: true }, // enforce without metadata
      { ...BODY, samlMetadataUrl: 'http://idp.test/m.xml' },
      { ...BODY, samlMetadataUrl: 'https://idp.test/m.xml', samlMetadataXml: '<x/>' },
    ])
      expect((await errInfo(svc.configure(makeCtx(T), bad, META))).code).toBe('VALIDATION_FAILED');
    expect(state.txOpened).toBe(0);
    expect(idp.calls.saml).toEqual([]);
    expect(audit.entries).toEqual([]);
  });

  it('a tenant without an IdP organization is CONFLICT_STATE', async () => {
    const { svc, credentials, idp } = setup();
    credentials.org = null;
    expect((await errInfo(svc.configure(makeCtx(T), BODY, META))).code).toBe('CONFLICT_STATE');
    expect(idp.calls.mfa).toEqual([]);
  });
});
