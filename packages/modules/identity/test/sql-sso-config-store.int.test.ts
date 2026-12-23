// Integration (Docker): SqlSsoConfigStore (app.sso_config, migration 0019) on PostgreSQL 16 with the real migrations,
// the runtime role app_rw and the transaction-local tenant context (RLS FORCEd). Contract (ports/index.ts):
// `save(expected = null)` creates and returns null when a row already exists; `save(expected = [v..])` is a
// compare-and-set on `version` and returns null (nothing written) on a stale version. Also drives SsoService (API-013)
// over the real store: 428/412 mapping and "exactly one of two concurrent PUTs wins".
import { isProblemError, uuidv7 } from '@ems/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SsoService } from '../application/sso-service.js';
import { SqlSsoConfigStore } from '../infrastructure/sql-sso-config-store.js';
import { startStack, type Stack } from './support/stack.js';

const META = { sourceChannel: 'API' as const, clientIp: '203.0.113.9', userAgent: 'vitest' };
const base: {
  samlMetadataUrl: string | null;
  samlMetadataProvided: boolean;
  enforceSso: boolean;
  mfaRequired: boolean;
} = {
  samlMetadataUrl: 'https://idp.example.test/a.xml',
  samlMetadataProvided: false,
  enforceSso: true,
  mfaRequired: false,
};
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return isProblemError(e) ? e.code : `non-problem:${String(e)}`;
  }
  return 'NO_ERROR';
};

describe('SqlSsoConfigStore on PostgreSQL (migration 0019)', () => {
  let s: Stack;
  let store: SqlSsoConfigStore;
  let A: string;
  let B: string;
  const user = uuidv7();
  const tx = <T>(tenantId: string, fn: Parameters<Stack['tenantTx']>[1]) =>
    s.tenantTx(s.ctxFor(tenantId, user), fn as never) as Promise<T>;
  const get = (t: string) =>
    tx<Awaited<ReturnType<SqlSsoConfigStore['get']>>>(t, (x) => store.get(x, t));
  const save = (
    t: string,
    v: Partial<typeof base>,
    expected: readonly number[] | null,
    by: string | null = user,
  ) =>
    tx<Awaited<ReturnType<SqlSsoConfigStore['save']>>>(t, (x) =>
      store.save(x, t, { ...base, ...v }, expected, by),
    );
  const dbVersion = async (t: string) =>
    (await s.qt<{ version: number }>(t, `SELECT version FROM app.sso_config`))[0]?.version;

  beforeAll(async () => {
    s = await startStack();
    store = new SqlSsoConfigStore();
    ({ tenantId: A } = await s.seedTenant('acme'));
    ({ tenantId: B } = await s.seedTenant('beta'));
  });
  afterAll(async () => {
    await s?.stop();
  });

  it('get is null before the first write', async () => {
    expect(await get(A)).toBeNull();
  });

  it('create (expected = null) inserts version 1 and get returns it', async () => {
    const row = await save(A, {}, null);
    expect(row).toMatchObject({ ...base, version: 1 });
    expect(row?.updatedAt).toBeInstanceOf(Date);
    expect(await get(A)).toEqual(row);
    const meta = await s.qt<{ updated_by: string }>(A, `SELECT updated_by FROM app.sso_config`);
    expect(meta[0]?.updated_by).toBe(user);
  });

  it('create when a row already exists returns null and writes nothing', async () => {
    const r = await save(A, { enforceSso: false, samlMetadataUrl: null }, null);
    expect(r).toBeNull();
    expect(await get(A)).toMatchObject({ ...base, version: 1 });
  });

  it('CAS update with the current version succeeds, bumps version and updated_at', async () => {
    const before = await get(A);
    await new Promise((r) => setTimeout(r, 15));
    const r = await save(A, { mfaRequired: true, samlMetadataProvided: true }, [1], null);
    expect(r).toMatchObject({ mfaRequired: true, samlMetadataProvided: true, version: 2 });
    expect(r!.updatedAt.getTime()).toBeGreaterThan(before!.updatedAt.getTime());
    expect(await dbVersion(A)).toBe(2);
    // updated_by may be a system actor (null)
    expect(
      (await s.qt<{ updated_by: string | null }>(A, `SELECT updated_by FROM app.sso_config`))[0]
        ?.updated_by,
    ).toBeNull();
  });

  it('CAS update with a stale version returns null and leaves the row untouched', async () => {
    const r = await save(A, { enforceSso: false, mfaRequired: false }, [1]);
    expect(r).toBeNull();
    expect(await get(A)).toMatchObject({ mfaRequired: true, enforceSso: true, version: 2 });
    expect(await dbVersion(A)).toBe(2);
  });

  it('expected may list several accepted versions (If-Match with multiple ETags)', async () => {
    const r = await save(A, { mfaRequired: false }, [1, 2, 9]);
    expect(r).toMatchObject({ version: 3, mfaRequired: false });
  });

  it('CAS against a tenant that has no row returns null (no upsert)', async () => {
    expect(await save(B, {}, [1])).toBeNull();
    expect(await get(B)).toBeNull();
  });

  it('two concurrent CAS updates from the same version: exactly one wins, the loser writes nothing', async () => {
    const v = (await get(A))!.version;
    const [x, y] = await Promise.all([
      save(A, { samlMetadataUrl: 'https://idp.example.test/x.xml' }, [v]),
      save(A, { samlMetadataUrl: 'https://idp.example.test/y.xml' }, [v]),
    ]);
    const winners = [x, y].filter((r) => r !== null);
    expect(winners).toHaveLength(1);
    expect(winners[0]!.version).toBe(v + 1);
    const cur = await get(A);
    expect(cur?.version).toBe(v + 1);
    expect(cur?.samlMetadataUrl).toBe(winners[0]!.samlMetadataUrl);
  });

  it('many concurrent CAS updates: exactly one succeeds', async () => {
    const v = (await get(A))!.version;
    const rs = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        save(A, { samlMetadataUrl: `https://i.test/${String(i)}.xml` }, [v]),
      ),
    );
    expect(rs.filter((r) => r !== null)).toHaveLength(1);
    expect(await dbVersion(A)).toBe(v + 1);
  });

  it('two concurrent creates for a new tenant: exactly one wins (ON CONFLICT DO NOTHING)', async () => {
    const { tenantId: C } = await s.seedTenant('gamma');
    const rs = await Promise.all([
      save(C, {}, null),
      save(C, { enforceSso: false, samlMetadataUrl: null }, null),
    ]);
    expect(rs.filter((r) => r !== null)).toHaveLength(1);
    expect(await dbVersion(C)).toBe(1);
  });

  it('tenant isolation (RLS): B cannot read or update A; A and B hold separate rows', async () => {
    expect(await get(B)).toBeNull();
    // B tries to CAS-update A's tenant id inside B's context, with A's CURRENT version: 0 rows
    const av = (await get(A))!.version;
    const cross = await tx<Awaited<ReturnType<SqlSsoConfigStore['save']>>>(B, (x) =>
      store.save(x, A, { ...base, enforceSso: false }, [av], user),
    );
    expect(cross).toBeNull();
    // B tries to read A's row by id
    expect(await tx(B, (x) => store.get(x, A))).toBeNull();
    // B tries to INSERT a row for A: WITH CHECK rejects
    await expect(tx(B, (x) => store.save(x, A, base, null, user))).rejects.toMatchObject({
      code: '42501',
    });
    // B creates its own; A's row unchanged
    const aBefore = await get(A);
    const b = await save(B, { enforceSso: false, samlMetadataUrl: null }, null);
    expect(b).toMatchObject({ version: 1, enforceSso: false });
    expect(await get(A)).toEqual(aBefore);
  });

  it('without a tenant context the store sees nothing (fail closed)', async () => {
    const rows = await s.appRw.query(`SELECT count(*)::int AS n FROM app.sso_config`);
    expect(rows.rows[0].n).toBe(0);
  });

  describe('SsoService (API-013) over the real store', () => {
    let svc: SsoService;
    let T: string;
    const ctx = () => s.ctxFor(T, user);
    const input = (over: Record<string, unknown> = {}) => ({
      samlMetadataUrl: 'https://idp.example.test/meta.xml',
      enforceSso: true,
      mfaRequired: false,
      ...over,
    });
    beforeAll(async () => {
      svc = new SsoService(s.deps, { assertAllowed: () => Promise.resolve() }, store);
      ({ tenantId: T } = await s.seedTenant('delta'));
    });

    it('first write needs no If-Match; a later write without it is 428, with a stale one 412', async () => {
      const first = await svc.configure(ctx(), input(), META);
      expect(first.version).toBe(1);
      expect(await code(svc.configure(ctx(), input(), META))).toBe(
        'VALIDATION_PRECONDITION_REQUIRED',
      );
      expect(await code(svc.configure(ctx(), input(), META, [7]))).toBe(
        'CONFLICT_VERSION_MISMATCH',
      );
      const second = await svc.configure(ctx(), input({ mfaRequired: true }), META, [1]);
      expect(second).toMatchObject({ version: 2, mfaRequired: true });
      expect(await dbVersion(T)).toBe(2);
    });

    it('a first write that sends If-Match is 412', async () => {
      const { tenantId: U } = await s.seedTenant('epsilon');
      expect(await code(svc.configure(s.ctxFor(U, user), input(), META, [1]))).toBe(
        'CONFLICT_VERSION_MISMATCH',
      );
    });

    it('two concurrent PUTs with the same If-Match: exactly one succeeds, the other is 412', async () => {
      const v = (await svc.configure(ctx(), input({ mfaRequired: false }), META, [2])).version!;
      const results = await Promise.all([
        code(svc.configure(ctx(), input({ mfaRequired: true }), META, [v])),
        code(
          svc.configure(
            ctx(),
            input({ mfaRequired: false, enforceSso: false, samlMetadataUrl: undefined }),
            META,
            [v],
          ),
        ),
      ]);
      expect(results.filter((r) => r === 'NO_ERROR')).toHaveLength(1);
      expect(results.filter((r) => r === 'CONFLICT_VERSION_MISMATCH')).toHaveLength(1);
      expect(await dbVersion(T)).toBe(v + 1);
    });
  });
});
