// Unit: FeatureFlagAdminService over a fake control tx (R0 LLD API-063, DB-014/015). Real SQL behaviour
// (roles && $2::text[], jsonb params, FOR UPDATE, rollback) is in feature-flag-admin.int.test.ts.
import { ProblemError } from '@ems/kernel';
import { describe, expect, it, vi } from 'vitest';

import { FeatureFlagAdminService } from '../application/feature-flag-admin-service.js';
import type { ControlTx, ControlTxRunner } from '../ports/index.js';

const OP = '0190b1c2-0000-7000-8000-000000000002';
const T = '0190b1c2-0000-7000-8000-0000000000aa';
const NOW = new Date('2026-01-01T00:00:00Z');

interface Q {
  sql: string;
  params: unknown[] | undefined;
}
function flagRow(valueType: string, def: unknown, version = 4) {
  return {
    key: 'f.one',
    description: 'd',
    value_type: valueType,
    default_value: def,
    owner_module: 'config',
    expires_at: '2020-01-01',
    version,
    updated_at: NOW,
  };
}
function fakes(
  o: {
    writer?: boolean | null;
    flag?: ReturnType<typeof flagRow> | null;
    tenant?: boolean;
    prev?: unknown;
  } = {},
) {
  const q: Q[] = [];
  const tx: ControlTx = {
    query: (sql: string, params?: unknown[]) => {
      q.push({ sql, params });
      let rows: unknown[] = [];
      if (sql.includes('platform_audit_head') && sql.includes('SELECT'))
        rows = [{ last_seq: '0', last_hash: '00'.repeat(32) }];
      else if (sql.includes('platform_operators'))
        rows = o.writer === null ? [] : [{ ok: o.writer ?? true }];
      else if (sql.includes('FOR UPDATE'))
        rows = o.flag === null ? [] : [o.flag ?? flagRow('BOOLEAN', false)];
      else if (sql.includes('FROM control.tenants'))
        rows = o.tenant === false ? [] : [{ '?column?': 1 }];
      else if (sql.includes('SELECT value FROM control.feature_flag_overrides'))
        rows = o.prev === undefined ? [] : [{ value: o.prev }];
      else if (sql.includes('FROM control.feature_flags'))
        rows = [o.flag ?? flagRow('BOOLEAN', false)];
      else if (sql.includes('to_char(date_trunc')) rows = [{ at: '2026-01-01T00:00:00.000000Z' }];
      return Promise.resolve({ rows: rows as never[] });
    },
    afterCommit: () => undefined,
  };
  const run = vi.fn(<R>(fn: (t: ControlTx) => Promise<R>) => fn(tx)) as unknown as ControlTxRunner;
  return { svc: new FeatureFlagAdminService({ tx: run }), run, q };
}
const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof ProblemError ? e.code : `OTHER:${String(e)}`;
  }
  return 'NO_ERROR';
};
const d = (o: Record<string, unknown> = {}) => ({
  key: 'f.one',
  value: true,
  operatorId: OP,
  correlationId: 'c',
  scope: 'GLOBAL',
  ref: '*',
  ...o,
});
const w = (q: Q[]) => q.filter((x) => /^\s*(UPDATE|INSERT)/.test(x.sql));

describe('input validation happens before opening a transaction', () => {
  it.each(['', 'AB', 'a', 'Bad-Key', '1abc', 'x'.repeat(90), 'key with space'])(
    'bad key %j (default and override) => VALIDATION_FAILED',
    async (key) => {
      const f = fakes();
      expect(await code(f.svc.setDefault(d({ key })))).toBe('VALIDATION_FAILED');
      expect(await code(f.svc.setOverride(d({ key, scope: 'GLOBAL', ref: '*' })))).toBe(
        'VALIDATION_FAILED',
      );
      expect(f.run).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['GLOBAL', 'x'],
    ['PLAN_TIER', 'GOLD'],
    ['TENANT', 'not-a-uuid'],
    ['TENANT', T.toUpperCase()],
    ['USER', T],
    ['', '*'],
  ])('bad scope/ref %j/%j => VALIDATION_FAILED, no tx', async (scope, ref) => {
    const f = fakes();
    expect(await code(f.svc.setOverride(d({ scope, ref })))).toBe('VALIDATION_FAILED');
    expect(f.run).not.toHaveBeenCalled();
  });
});

describe('authorization (re-checked inside the tx)', () => {
  it.each([
    ['inactive / non-allowed role (ok=false)', false],
    ['unknown operator (no row)', null],
  ] as const)(
    '%s => AUTHZ_FORBIDDEN before locking the flag, nothing written',
    async (_n, writer) => {
      const f = fakes({ writer });
      expect(await code(f.svc.setDefault(d()))).toBe('AUTHZ_FORBIDDEN');
      expect(await code(f.svc.setOverride(d({ scope: 'GLOBAL', ref: '*' })))).toBe(
        'AUTHZ_FORBIDDEN',
      );
      expect(f.q.some((x) => x.sql.includes('FOR UPDATE'))).toBe(false);
      expect(w(f.q)).toHaveLength(0);
    },
  );

  it('role check query passes the SUPER_ADMIN + PLATFORM_SRE allow-list as text[] and requires ACTIVE', async () => {
    const f = fakes();
    await f.svc.setDefault(d());
    const auth = f.q.find((x) => x.sql.includes('platform_operators'))!;
    expect(auth.sql).toMatch(/status\s*=\s*'ACTIVE'/);
    expect(auth.sql).toContain('roles && $2::text[]');
    expect(auth.params).toEqual([OP, ['SUPER_ADMIN', 'PLATFORM_SRE']]);
  });
});

describe('value vs value_type', () => {
  it.each([
    ['BOOLEAN', false, 'yes'],
    ['BOOLEAN', false, 1],
    ['BOOLEAN', false, null],
    ['STRING', 'a', 5],
    ['STRING', 'a', true],
    ['STRING', 'a', null],
    ['INTEGER', 1, '5'],
    ['INTEGER', 1, 1.5],
    ['INTEGER', 1, Number.MAX_SAFE_INTEGER + 1],
    ['INTEGER', 1, NaN],
    ['INTEGER', 1, true],
    ['INTEGER', 1, null],
    ['INTEGER', 1, undefined],
    ['INTEGER', 1, { a: 1 }],
  ])('%s flag rejects %j => VALIDATION_FAILED and no write', async (type, def, value) => {
    const f = fakes({ flag: flagRow(type, def) });
    expect(await code(f.svc.setDefault(d({ value })))).toBe('VALIDATION_FAILED');
    expect(await code(f.svc.setOverride(d({ value, scope: 'GLOBAL', ref: '*' })))).toBe(
      'VALIDATION_FAILED',
    );
    expect(w(f.q)).toHaveLength(0);
  });

  it('a JSON-object/array value is rejected for every allowed value_type (no JSON type in DB-014)', async () => {
    for (const type of ['BOOLEAN', 'STRING', 'INTEGER']) {
      const f = fakes({ flag: flagRow(type, null) });
      expect(await code(f.svc.setDefault(d({ value: { a: 1 } })))).toBe('VALIDATION_FAILED');
      expect(await code(f.svc.setDefault(d({ value: [1] })))).toBe('VALIDATION_FAILED');
    }
  });
});

describe('existence', () => {
  it('unknown flag => NOT_FOUND_RESOURCE (default and override)', async () => {
    const f = fakes({ flag: null });
    expect(await code(f.svc.setDefault(d()))).toBe('NOT_FOUND_RESOURCE');
    expect(await code(f.svc.setOverride(d({ scope: 'GLOBAL', ref: '*' })))).toBe(
      'NOT_FOUND_RESOURCE',
    );
    expect(w(f.q)).toHaveLength(0);
  });

  it('unknown tenant for a TENANT override => NOT_FOUND_RESOURCE, no write; GLOBAL/PLAN_TIER skip the lookup', async () => {
    const f = fakes({ tenant: false });
    expect(await code(f.svc.setOverride(d({ scope: 'TENANT', ref: T })))).toBe(
      'NOT_FOUND_RESOURCE',
    );
    expect(w(f.q)).toHaveLength(0);
    const g = fakes({ tenant: false });
    await g.svc.setOverride(d({ scope: 'GLOBAL', ref: '*' }));
    await g.svc.setOverride(d({ scope: 'PLAN_TIER', ref: 'FREE' }));
    expect(g.q.some((x) => x.sql.includes('control.tenants'))).toBe(false);
  });
});

describe('write shape', () => {
  it('setDefault locks the flag row, bumps version and sends the value as a JSON string param', async () => {
    const f = fakes({ flag: flagRow('STRING', 'old') });
    await f.svc.setDefault(d({ value: 'new "q"' }));
    const upd = f.q.find((x) => x.sql.includes('UPDATE control.feature_flags'))!;
    expect(upd.sql).toContain('default_value = $2::jsonb');
    expect(upd.sql).toMatch(/version\s*=\s*version \+ 1/);
    expect(upd.params).toEqual(['f.one', JSON.stringify('new "q"')]);
    const lockIdx = f.q.findIndex((x) => x.sql.includes('FOR UPDATE'));
    expect(lockIdx).toBeGreaterThanOrEqual(0);
    expect(lockIdx).toBeLessThan(f.q.indexOf(upd));
    expect(f.run).toHaveBeenCalledOnce();
  });

  it('setOverride upserts (ON CONFLICT) with updated_by = operator and never DELETEs / emits outbox', async () => {
    const f = fakes({ prev: true });
    await f.svc.setOverride(d({ scope: 'TENANT', ref: T, value: false }));
    const ins = f.q.find((x) => x.sql.includes('INSERT INTO control.feature_flag_overrides'))!;
    expect(ins.sql).toContain('ON CONFLICT (flag_key, scope, scope_ref) DO UPDATE');
    expect(ins.params).toEqual(['f.one', 'TENANT', T, 'false', OP]);
    expect(f.q.some((x) => /outbox/i.test(x.sql))).toBe(false);
    expect(f.q.some((x) => /DELETE/i.test(x.sql))).toBe(false);
  });

  it('audit append is inside the same tx: platform audit head locked and an event inserted', async () => {
    const f = fakes();
    await f.svc.setDefault(d());
    expect(f.q.some((x) => x.sql.includes('platform_audit_head'))).toBe(true);
    expect(f.q.some((x) => x.sql.includes('INSERT INTO control.platform_audit_events'))).toBe(true);
    expect(f.run).toHaveBeenCalledOnce();
  });
});
