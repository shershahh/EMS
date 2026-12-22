// Unit: OrgFacade input validation (fail before any transaction), OrgRuntime helpers, DB error mapping,
// and the "KMS/ESDK is external I/O -> outside the TenantTx" ordering for locations. No Docker.
import { ProblemError, tenantContext, uuidv7, type TenantContext } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import { OrgRuntime, changedKeys, auditStateOf } from '../application/runtime.js';
import { MAX_TREE_DEPTH, OrgFacade, type OrgDeps, type OrgTx } from '../public/index.js';

const TENANT = uuidv7();
const U = '00000000-0000-7000-8000-00000000000a';
const ctx = (over: Partial<Parameters<typeof tenantContext>[0]> = {}): TenantContext =>
  tenantContext({
    tenantId: TENANT,
    actor: { type: 'USER', id: 'u1' },
    source: 'JWT',
    correlationId: 'c1',
    requestId: 'r1',
    ...over,
  });

interface Probe {
  txCalls: number;
  inTx: boolean;
  cipherCalledInsideTx: boolean[];
  deps: OrgDeps;
}

function probe(extra: Partial<OrgDeps> = {}): Probe {
  const p: Probe = {
    txCalls: 0,
    inTx: false,
    cipherCalledInsideTx: [],
    deps: undefined as unknown as OrgDeps,
  };
  const tx: OrgTx = {
    $queryRaw: () => Promise.resolve([]) as never,
    $executeRaw: () => Promise.resolve(1),
    afterCommit: () => undefined,
  };
  p.deps = {
    tenantTx: async (_c, fn) => {
      p.txCalls += 1;
      p.inTx = true;
      try {
        return await fn(tx);
      } finally {
        p.inTx = false;
      }
    },
    audit: { record: () => Promise.resolve('a'), recordSensitiveRead: () => Promise.resolve('a') },
    outbox: { append: () => Promise.resolve('o') },
    ...extra,
  };
  return p;
}

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return e instanceof ProblemError ? e.code : `OTHER:${String(e)}`;
  }
  return 'NO_ERROR';
};

describe('OrgFacade validates before opening a transaction', () => {
  it('legal entity create: bad PAN / GSTIN / month / dates', async () => {
    const p = probe();
    const f = new OrgFacade(p.deps);
    const base = { code: 'LE1', legalName: 'Acme', effectiveFrom: '2026-01-01' };
    expect(await code(f.createLegalEntity(ctx(), { ...base, pan: 'bad' }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code(f.createLegalEntity(ctx(), { ...base, gstin: 'bad' }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code(f.createLegalEntity(ctx(), { ...base, fiscalYearStartMonth: 0 }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code(f.createLegalEntity(ctx(), { ...base, effectiveTo: '2026-01-01' }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code(f.createLegalEntity(ctx(), { ...base, effectiveFrom: '2026-02-30' }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(p.txCalls).toBe(0);
  });

  it('update rejects unknown/immutable keys (code) and a missing expected version', async () => {
    const p = probe();
    const f = new OrgFacade(p.deps);
    expect(await code(f.updateLegalEntity(ctx(), U, { code: 'X' } as never, 1))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code(f.updateLegalEntity(ctx(), U, { legalName: 'x' }, undefined as never))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code(f.updateUnit(ctx(), U, { kind: 'TEAM' } as never, 1))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code(f.updateCostCentre(ctx(), U, { code: 'x' } as never, 1))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code(f.updateLocation(ctx(), U, { legalEntityId: U } as never, 1))).toBe(
      'VALIDATION_FAILED',
    );
    expect(p.txCalls).toBe(0);
  });

  it('org unit create / move / tree / list input rules', async () => {
    const p = probe();
    const f = new OrgFacade(p.deps);
    const ok = {
      legalEntityId: U,
      kind: 'TEAM' as const,
      code: 'T1',
      name: 'T',
      effectiveFrom: '2026-01-01',
    };
    expect(await code(f.createUnit(ctx(), { ...ok, kind: 'DIVISION' as never }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code(f.createUnit(ctx(), { ...ok, parentId: 'nope' }))).toBe('VALIDATION_FAILED');
    expect(
      await code(f.moveUnit(ctx(), U, { newParentId: 'x', effectiveFrom: '2026-01-01' })),
    ).toBe('VALIDATION_FAILED');
    expect(await code(f.unitTree(ctx(), { depth: 0 }))).toBe('VALIDATION_FAILED');
    expect(await code(f.unitTree(ctx(), { depth: MAX_TREE_DEPTH + 1 }))).toBe('VALIDATION_FAILED');
    expect(await code(f.unitTree(ctx(), { asOf: '2026-13-01' }))).toBe('VALIDATION_FAILED');
    expect(await code(f.getUnit(ctx(), U, 'yesterday'))).toBe('VALIDATION_FAILED');
    expect(await code(f.listUnits(ctx(), { limit: 0 }))).toBe('VALIDATION_FAILED');
    expect(await code(f.listUnits(ctx(), { limit: 201 }))).toBe('VALIDATION_FAILED');
    expect(await code(f.listUnits(ctx(), { cursor: 'abc' }))).toBe('VALIDATION_FAILED');
    expect(await code(f.listUnits(ctx(), { kind: 'X' as never }))).toBe('VALIDATION_FAILED');
    expect(await code(f.unitAncestors(ctx(), 'x'))).toBe('VALIDATION_FAILED');
    expect(await code(f.unitDescendants(ctx(), 'x'))).toBe('VALIDATION_FAILED');
    expect(p.txCalls).toBe(0);
  });

  it('custom-field validator runs before the transaction and its rejection aborts the write', async () => {
    let called = 0;
    const p = probe({
      customFieldValidator: {
        validate: () => {
          called += 1;
          return Promise.reject(new ProblemError('VALIDATION_FAILED'));
        },
      },
    });
    const f = new OrgFacade(p.deps);
    expect(
      await code(
        f.createLegalEntity(ctx(), {
          code: 'L',
          legalName: 'n',
          effectiveFrom: '2026-01-01',
          customFields: { a: 1 },
        }),
      ),
    ).toBe('VALIDATION_FAILED');
    expect(called).toBe(1);
    expect(p.txCalls).toBe(0);
  });

  it('tenantTx is invoked with the caller context (never a client-supplied tenant)', async () => {
    const seen: TenantContext[] = [];
    const p = probe();
    const f = new OrgFacade({
      ...p.deps,
      tenantTx: (c, fn, o) => {
        seen.push(c);
        return p.deps.tenantTx(c, fn, o);
      },
    });
    const c = ctx();
    await code(f.getCostCentre(c, U));
    expect(seen).toEqual([c]);
  });
});

describe('locations: address cipher ordering and failure modes', () => {
  const loc = { legalEntityId: U, code: 'L1', name: 'HQ', address: { line1: 'x' } };

  it('address without a cipher fails closed with CRYPTO_UNAVAILABLE, before any transaction', async () => {
    const p = probe();
    expect(await code(new OrgFacade(p.deps).createLocation(ctx(), loc))).toBe('CRYPTO_UNAVAILABLE');
    expect(p.txCalls).toBe(0);
  });

  it('address over 4096 bytes is rejected before encrypting', async () => {
    let encrypts = 0;
    const p = probe({
      addressCipher: {
        encrypt: () => {
          encrypts += 1;
          return Promise.resolve(Buffer.from('x'));
        },
        decrypt: () => Promise.resolve(Buffer.from('{}')),
      },
    });
    const big = { ...loc, address: 'x'.repeat(5000) };
    expect(await code(new OrgFacade(p.deps).createLocation(ctx(), big))).toBe('VALIDATION_FAILED');
    expect(encrypts).toBe(0);
    expect(p.txCalls).toBe(0);
  });

  it('encrypt happens outside the TenantTx; a cipher failure leaves no transaction opened', async () => {
    const p = probe();
    const inside: boolean[] = [];
    const deps: OrgDeps = {
      ...p.deps,
      addressCipher: {
        encrypt: () => {
          inside.push(p.inTx);
          return Promise.reject(new ProblemError('CRYPTO_UNAVAILABLE'));
        },
        decrypt: () => Promise.resolve(Buffer.from('{}')),
      },
    };
    expect(await code(new OrgFacade(deps).createLocation(ctx(), loc))).toBe('CRYPTO_UNAVAILABLE');
    expect(inside).toEqual([false]);
    expect(p.txCalls).toBe(0);
  });
});

describe('OrgRuntime helpers', () => {
  const rt = (over: Partial<OrgDeps> = {}) => new OrgRuntime({ ...probe().deps, ...over });

  it('channel maps actor/source to the audit source channel', () => {
    const r = rt();
    expect(r.channel(ctx())).toBe('API');
    expect(r.channel(ctx({ actor: { type: 'SCIM', id: 's' } }))).toBe('SCIM');
    expect(r.channel(ctx({ actor: { type: 'WEBHOOK', id: 'w' } }))).toBe('WEBHOOK');
    expect(r.channel(ctx({ source: 'WEBHOOK_MAPPING' }))).toBe('WEBHOOK');
    expect(r.channel(ctx({ source: 'ENVELOPE', actor: { type: 'SYSTEM', id: 'sys' } }))).toBe(
      'WORKER',
    );
    expect(r.channel(ctx({ source: 'SCHEDULER', actor: { type: 'SYSTEM', id: 'sys' } }))).toBe(
      'WORKER',
    );
  });

  it('today() uses the Asia/Kolkata calendar day (UTC+5:30), not UTC', () => {
    expect(rt({ now: () => new Date('2026-03-10T18:29:59Z') }).today()).toBe('2026-03-10');
    expect(rt({ now: () => new Date('2026-03-10T18:30:00Z') }).today()).toBe('2026-03-11');
  });

  it('page(): defaults, bounds and cursor validation', () => {
    const r = rt();
    expect(r.page(undefined)).toEqual({ limit: 50, cursor: null });
    expect(r.page({ limit: 200, cursor: U })).toEqual({ limit: 200, cursor: U });
    expect(() => r.page({ limit: 0 })).toThrowError(ProblemError);
    expect(() => r.page({ limit: 1.5 })).toThrowError(ProblemError);
    expect(() => r.page({ limit: 201 })).toThrowError(ProblemError);
    expect(() => r.page({ cursor: 'x' })).toThrowError(ProblemError);
  });

  it('toPage() yields nextCursor only when more rows than the limit exist', () => {
    const r = rt();
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(r.toPage(rows, 2)).toEqual({ items: [{ id: 'a' }, { id: 'b' }], nextCursor: 'b' });
    expect(r.toPage(rows, 3)).toEqual({ items: rows, nextCursor: null });
    expect(r.toPage([], 3)).toEqual({ items: [], nextCursor: null });
  });

  it('mapDbError maps SQLSTATE to Problem codes and leaves unknowns alone', () => {
    const r = rt();
    const m = (c: string) => r.mapDbError({ code: c }) as ProblemError;
    expect(m('23505').code).toBe('CONFLICT_DUPLICATE');
    expect(m('23503').code).toBe('NOT_FOUND_RESOURCE');
    expect(m('23P01').code).toBe('DOMAIN_INVARIANT_VIOLATED');
    expect(m('23514').code).toBe('VALIDATION_FAILED');
    const other = new Error('boom');
    expect(r.mapDbError(other)).toBe(other);
    const problem = new ProblemError('CONFLICT_STATE');
    expect(r.mapDbError(problem)).toBe(problem);
  });

  it('write() maps DB errors; read() passes them through unmapped', async () => {
    const dbErr = { code: '23505' };
    const r = rt({ tenantTx: () => Promise.reject(dbErr) });
    expect(await code(r.write(ctx(), () => Promise.resolve(1)))).toBe('CONFLICT_DUPLICATE');
    await expect(r.read(ctx(), () => Promise.resolve(1))).rejects.toBe(dbErr);
  });

  it('read() requests a read-only transaction', async () => {
    let opts: unknown;
    const r = rt({
      tenantTx: (_c, fn, o) => {
        opts = o;
        return fn({} as OrgTx);
      },
    });
    await r.read(ctx(), () => Promise.resolve(1));
    expect(opts).toEqual({ readOnly: true });
  });

  it('changedKeys / auditStateOf', () => {
    expect(
      changedKeys({ a: 1, b: 2, c: undefined, d: { x: 1 } }, { a: 1, b: 3, c: 9, d: { x: 1 } }),
    ).toEqual(['b']);
    expect(auditStateOf({ id: 'x', createdAt: 't', updatedAt: 't', name: 'n' })).toEqual({
      id: 'x',
      name: 'n',
    });
  });
});
