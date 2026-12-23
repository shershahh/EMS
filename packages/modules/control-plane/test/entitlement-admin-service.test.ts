// Unit: EntitlementAdminService request validation and mirror adapters over fakes (R0 LLD API-061/062,
// TEST-038/039 service halves; the DB/Redis behaviour is in entitlement-admin.int.test.ts).
import { ProblemError } from '@ems/kernel';
import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';

import { EntitlementAdminService } from '../application/entitlement-admin-service.js';
import {
  RedisEntitlementMirror,
  RedisQuotaMirror,
} from '../infrastructure/redis-control-config-mirror.js';
import type { ControlTx, ControlTxRunner } from '../ports/index.js';

const T = '0190b1c2-0000-7000-8000-000000000001';
const OP = '0190b1c2-0000-7000-8000-000000000002';

/** Tx fake: every query is recorded; `handler` decides the rows by SQL text. */
function fakes(handler: (sql: string) => unknown[] = () => [{ ok: true }]) {
  const sqls: string[] = [];
  const hooks: (() => void | Promise<void>)[] = [];
  const tx: ControlTx = {
    query: (sql: string) => {
      sqls.push(sql);
      return Promise.resolve({ rows: handler(sql) as never[] });
    },
    afterCommit: (h) => void hooks.push(h),
  };
  const run = vi.fn(<R>(fn: (t: ControlTx) => Promise<R>) => fn(tx)) as unknown as ControlTxRunner;
  const entitlements = { refresh: vi.fn(() => Promise.resolve()) };
  const quotas = { publish: vi.fn(() => Promise.resolve()) };
  const svc = new EntitlementAdminService({ tx: run, entitlements, quotas });
  return { svc, run, sqls, hooks, entitlements, quotas };
}
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return e instanceof ProblemError ? e.code : `OTHER:${String(e)}`;
  }
  return 'NO_ERROR';
};
const ent = (o: Record<string, unknown> = {}) => ({
  tenantId: T,
  moduleCode: 'CORE_HR',
  enabled: true,
  source: 'CONSOLE',
  operatorId: OP,
  correlationId: 'c',
  ...o,
});
const quota = (limit: string, o: Record<string, unknown> = {}) => ({
  tenantId: T,
  quotaCode: 'storage_gb',
  limit,
  operatorId: OP,
  correlationId: 'c',
  ...o,
});

describe('setEntitlement validation', () => {
  it.each(['', 'plan', 'MANUAL', 'PLAN '])(
    'rejects source %j before opening a transaction',
    async (source) => {
      const f = fakes();
      expect(await code(f.svc.setEntitlement(ent({ source })))).toBe('VALIDATION_FAILED');
      expect(f.run).not.toHaveBeenCalled();
    },
  );

  it.each(['not-a-date', '2026-13-45'])('rejects validUntil %j', async (validUntil) => {
    const f = fakes();
    expect(await code(f.svc.setEntitlement(ent({ validUntil })))).toBe('VALIDATION_FAILED');
    expect(f.run).not.toHaveBeenCalled();
  });

  it('rejects an invalid Date object', async () => {
    const f = fakes();
    expect(await code(f.svc.setEntitlement(ent({ validUntil: new Date('x') })))).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('unknown module => VALIDATION_FAILED and no write / no mirror hook', async () => {
    const f = fakes((sql) => (sql.includes('ref.modules') ? [] : [{ ok: true }]));
    expect(await code(f.svc.setEntitlement(ent({ moduleCode: 'NOPE' })))).toBe('VALIDATION_FAILED');
    expect(f.sqls.some((s) => s.includes('INSERT INTO control.tenant_entitlements'))).toBe(false);
    expect(f.hooks).toHaveLength(0);
  });

  it.each(['PLAN', 'CONSOLE', 'TRIAL', 'BILLING'])(
    'accepts source %s past validation',
    async (source) => {
      const f = fakes((sql) => (sql.includes('ref.modules') ? [] : [{ ok: true }]));
      // stops at the (faked) unknown-module check, i.e. source and validUntil passed
      expect(
        await code(f.svc.setEntitlement(ent({ source, validUntil: '2030-01-01T00:00:00Z' }))),
      ).toBe('VALIDATION_FAILED');
      expect(f.run).toHaveBeenCalledOnce();
    },
  );

  it('non-SUPER_ADMIN (no row / not ok) => AUTHZ_FORBIDDEN before any tenant lock', async () => {
    const f = fakes(() => []);
    expect(await code(f.svc.setEntitlement(ent()))).toBe('AUTHZ_FORBIDDEN');
    expect(f.sqls).toHaveLength(1);
  });

  it('unknown tenant => NOT_FOUND_RESOURCE', async () => {
    const f = fakes((sql) => (sql.includes('control.tenants') ? [] : [{ ok: true }]));
    expect(await code(f.svc.setEntitlement(ent()))).toBe('NOT_FOUND_RESOURCE');
  });
});

describe('setQuota validation (limit ^\\d{1,16}(\\.\\d{1,4})?$)', () => {
  it.each([
    '',
    '-1',
    '+1',
    '1.',
    '.5',
    '1.12345',
    '1e3',
    ' 1',
    '1 ',
    'abc',
    '12345678901234567',
    '1,5',
    '0x10',
  ])('rejects limit %j', async (limit) => {
    const f = fakes();
    expect(await code(f.svc.setQuota(quota(limit)))).toBe('VALIDATION_FAILED');
    expect(f.run).not.toHaveBeenCalled();
  });

  it.each(['0', '5', '1234567890123456', '0.1', '10.5000', '9999999999999999.9999'])(
    'accepts limit %j past validation',
    async (limit) => {
      const f = fakes((sql) => (sql.includes('ref.quotas') ? [] : [{ ok: true }]));
      // reaches the faked unknown-quota check
      expect(await code(f.svc.setQuota(quota(limit)))).toBe('VALIDATION_FAILED');
      expect(f.run).toHaveBeenCalledOnce();
    },
  );

  it('unknown quota => VALIDATION_FAILED without an upsert', async () => {
    const f = fakes((sql) => (sql.includes('ref.quotas') ? [] : [{ ok: true }]));
    expect(await code(f.svc.setQuota(quota('5', { quotaCode: 'nope' })))).toBe('VALIDATION_FAILED');
    expect(f.sqls.some((s) => s.includes('INSERT INTO control.tenant_quotas'))).toBe(false);
  });

  it('inactive / non-super-admin operator => AUTHZ_FORBIDDEN', async () => {
    const f = fakes((sql) => (sql.includes('platform_operators') ? [{ ok: false }] : []));
    expect(await code(f.svc.setQuota(quota('5')))).toBe('AUTHZ_FORBIDDEN');
  });
});

describe('redis mirrors (fake redis)', () => {
  const redisFake = () => ({
    set: vi.fn(() => Promise.resolve('OK')),
    del: vi.fn(() => Promise.resolve(1)),
  });

  it('RedisQuotaMirror SETs quota:{tid}:{code} and rejects a non-UUID tenant', async () => {
    const r = redisFake();
    const m = new RedisQuotaMirror(r as unknown as Redis);
    await m.publish(T, 'storage_gb', '10.5');
    expect(r.set).toHaveBeenCalledWith(`quota:${T}:storage_gb`, '10.5');
    await expect(m.publish('TENANT', 'x', '1')).rejects.toThrow(TypeError);
    expect(r.set).toHaveBeenCalledOnce();
  });

  it('RedisEntitlementMirror: rebuild failure deletes t:{tid}:ent and rethrows the original error', async () => {
    const r = redisFake();
    const boom = new Error('db down');
    const m = new RedisEntitlementMirror(
      { rebuild: () => Promise.reject(boom) },
      r as unknown as Redis,
    );
    await expect(m.refresh(T)).rejects.toBe(boom);
    expect(r.del).toHaveBeenCalledWith(`t:${T}:ent`);
  });

  it('RedisEntitlementMirror: still rethrows the original error when DEL also fails', async () => {
    const boom = new Error('db down');
    const r = { del: vi.fn(() => Promise.reject(new Error('redis down'))) };
    const m = new RedisEntitlementMirror(
      { rebuild: () => Promise.reject(boom) },
      r as unknown as Redis,
    );
    await expect(m.refresh(T)).rejects.toBe(boom);
  });

  it('RedisEntitlementMirror: success does not delete; bad tenant id rejected before rebuild', async () => {
    const r = redisFake();
    const rebuild = vi.fn(() => Promise.resolve({ bitmap: 1n, version: 1n }));
    const m = new RedisEntitlementMirror({ rebuild }, r as unknown as Redis);
    await m.refresh(T);
    expect(r.del).not.toHaveBeenCalled();
    await expect(m.refresh('x')).rejects.toThrow(TypeError);
    expect(rebuild).toHaveBeenCalledOnce();
  });
});
