// Unit: feature-flag domain + FeatureFlagService over a fake source (R0 LLD DB-014/015, §5.4.8, API-063 reads).
import { ProblemError } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import {
  FLAG_KEY,
  resolveFlag,
  validateScopeRef,
  valueMatchesType,
  type FeatureFlagDefinition,
  type FeatureFlagOverride,
  type FlagScope,
  type FlagValue,
} from '../domain/feature-flag.js';
import { FeatureFlagService } from '../application/feature-flag-service.js';
import type { FeatureFlagSource } from '../ports/index.js';
import { createFeatureFlagFacade } from '../public/index.js';
import { FLAG_REGISTRY, validateFlagRegistry } from '../domain/flag-registry.js';
import type pg from 'pg';

const T1 = '0190b1c2-0000-7000-8000-000000000001';
const T2 = '0190b1c2-0000-7000-8000-000000000002';
const NOW = new Date('2026-01-01T00:00:00Z');

const ov = (scope: FlagScope, scopeRef: string, value: FlagValue, flagKey = 'f.one') =>
  ({ flagKey, scope, scopeRef, value, updatedBy: 'op', updatedAt: NOW }) as FeatureFlagOverride;
const def = (o: Partial<FeatureFlagDefinition> = {}): FeatureFlagDefinition => ({
  key: 'f.one',
  description: 'd',
  valueType: 'INTEGER',
  defaultValue: 0,
  ownerModule: 'config',
  expiresAt: null,
  version: 1,
  updatedAt: NOW,
  ...o,
});

describe('valueMatchesType', () => {
  it.each([
    ['BOOLEAN', true, true],
    ['BOOLEAN', false, true],
    ['BOOLEAN', 'true', false],
    ['BOOLEAN', 1, false],
    ['BOOLEAN', null, false],
    ['STRING', '', true],
    ['STRING', 'x', true],
    ['STRING', 1, false],
    ['STRING', false, false],
    ['STRING', null, false],
    ['STRING', ['a'], false],
    ['INTEGER', 0, true],
    ['INTEGER', -5, true],
    ['INTEGER', Number.MAX_SAFE_INTEGER, true],
    ['INTEGER', Number.MAX_SAFE_INTEGER + 1, false],
    ['INTEGER', 1.5, false],
    ['INTEGER', NaN, false],
    ['INTEGER', Infinity, false],
    ['INTEGER', '1', false],
    ['INTEGER', true, false],
    ['INTEGER', null, false],
    ['INTEGER', {}, false],
  ] as const)('%s accepts %j => %s', (type, value, ok) => {
    expect(valueMatchesType(type, value)).toBe(ok);
  });
});

describe('validateScopeRef', () => {
  it.each([
    ['GLOBAL', '*'],
    ['PLAN_TIER', 'FREE'],
    ['PLAN_TIER', 'STANDARD'],
    ['PLAN_TIER', 'ENTERPRISE'],
    ['TENANT', T1],
  ])('accepts %s/%s', (s, r) => expect(validateScopeRef(s, r)).toBeNull());

  it.each([
    ['GLOBAL', ''],
    ['GLOBAL', 'ENTERPRISE'],
    ['GLOBAL', '**'],
    ['PLAN_TIER', '*'],
    ['PLAN_TIER', 'enterprise'],
    ['PLAN_TIER', 'PRO'],
    ['PLAN_TIER', ''],
    ['TENANT', '*'],
    ['TENANT', T1.toUpperCase()],
    ['TENANT', `${T1} `],
    ['TENANT', `${T1}\n`],
    ['TENANT', 'not-a-uuid'],
    ['TENANT', ''],
    ['global', '*'],
    ['USER', T1],
    ['', '*'],
  ])('rejects %j/%j', (s, r) => expect(validateScopeRef(s, r)).toEqual(expect.any(String)));
});

describe('FLAG_KEY (DB-014 CHECK)', () => {
  it.each(['abc', 'a.b_c9', 'a'.repeat(81)])('accepts %s', (k) =>
    expect(FLAG_KEY.test(k)).toBe(true),
  );
  it.each(['ab', 'A.bc', '1abc', 'a-b-c', 'a'.repeat(82), '', 'abc\n', 'ab c'])('rejects %j', (k) =>
    expect(FLAG_KEY.test(k)).toBe(false),
  );
});

describe('resolveFlag precedence default -> GLOBAL -> PLAN_TIER -> TENANT', () => {
  const g = ov('GLOBAL', '*', 1);
  const p = ov('PLAN_TIER', 'ENTERPRISE', 2);
  const t = ov('TENANT', T1, 3);
  const ctx = { tenantId: T1, planTier: 'ENTERPRISE' } as const;

  it.each([
    ['none', [], 0, 'DEFAULT'],
    ['global', [g], 1, 'GLOBAL'],
    ['plan', [p], 2, 'PLAN_TIER'],
    ['tenant', [t], 3, 'TENANT'],
    ['global+plan', [g, p], 2, 'PLAN_TIER'],
    ['global+tenant', [g, t], 3, 'TENANT'],
    ['plan+tenant', [p, t], 3, 'TENANT'],
    ['all (any order)', [t, p, g], 3, 'TENANT'],
    ['all (reverse)', [g, p, t], 3, 'TENANT'],
  ] as const)('%s', (_n, overrides, value, source) => {
    expect(resolveFlag(def(), overrides, ctx)).toEqual({ value, source });
  });

  it('ignores overrides for another tenant / another plan tier', () => {
    const others = [ov('TENANT', T2, 9), ov('PLAN_TIER', 'FREE', 8)];
    expect(resolveFlag(def(), others, ctx)).toEqual({ value: 0, source: 'DEFAULT' });
    expect(resolveFlag(def(), [...others, g], ctx)).toEqual({ value: 1, source: 'GLOBAL' });
  });

  it('missing context skips TENANT/PLAN_TIER levels (global/default only)', () => {
    expect(resolveFlag(def(), [t, p, g], {})).toEqual({ value: 1, source: 'GLOBAL' });
    expect(resolveFlag(def(), [t, p], {})).toEqual({ value: 0, source: 'DEFAULT' });
    expect(resolveFlag(def(), [t, p, g], { planTier: 'ENTERPRISE' }).source).toBe('PLAN_TIER');
    expect(resolveFlag(def(), [t, p, g], { tenantId: T1 }).source).toBe('TENANT');
  });

  it('falsy override values still win (false / 0 / "")', () => {
    expect(resolveFlag(def({ defaultValue: true }), [ov('GLOBAL', '*', false)], {})).toEqual({
      value: false,
      source: 'GLOBAL',
    });
    expect(resolveFlag(def({ defaultValue: 5 }), [ov('TENANT', T1, 0)], ctx)).toEqual({
      value: 0,
      source: 'TENANT',
    });
    expect(resolveFlag(def({ defaultValue: 'a' }), [ov('GLOBAL', '*', '')], {})).toEqual({
      value: '',
      source: 'GLOBAL',
    });
  });
});

function fakeSource(flags: FeatureFlagDefinition[], overrides: FeatureFlagOverride[]) {
  const calls: string[] = [];
  const source: FeatureFlagSource = {
    listFlags: () => (calls.push('listFlags'), Promise.resolve(flags)),
    getFlag: (k) => (
      calls.push(`getFlag:${k}`),
      Promise.resolve(flags.find((f) => f.key === k) ?? null)
    ),
    listOverrides: (k) => (
      calls.push(`listOverrides:${k ?? '*'}`),
      Promise.resolve(k === undefined ? overrides : overrides.filter((o) => o.flagKey === k))
    ),
  };
  return { svc: new FeatureFlagService(source), calls };
}
const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof ProblemError ? e.code : `OTHER:${String(e)}`;
  }
  return 'NO_ERROR';
};

describe('FeatureFlagService', () => {
  const a = def({ key: 'f.a', valueType: 'BOOLEAN', defaultValue: false, expiresAt: '2020-01-01' });
  const b = def({ key: 'f.b' });

  it('list groups overrides per flag and passes expired / version fields through unchanged', async () => {
    const { svc } = fakeSource(
      [a, b],
      [ov('GLOBAL', '*', true, 'f.a'), ov('GLOBAL', '*', 2, 'f.b')],
    );
    const out = await svc.list();
    expect(out.map((v) => v.definition.key)).toEqual(['f.a', 'f.b']);
    expect(out[0]!.definition.expiresAt).toBe('2020-01-01'); // expired flag is still listed and evaluated
    expect(out[0]!.overrides.map((o) => o.flagKey)).toEqual(['f.a']);
    expect(out[1]!.overrides.map((o) => o.flagKey)).toEqual(['f.b']);
  });

  it('get: unknown key => NOT_FOUND_RESOURCE and overrides are not loaded', async () => {
    const { svc, calls } = fakeSource([a], []);
    expect(await code(svc.get('f.zzz'))).toBe('NOT_FOUND_RESOURCE');
    expect(calls).toEqual(['getFlag:f.zzz']);
  });

  it('evaluate resolves by context; expired flag still evaluates', async () => {
    const { svc } = fakeSource(
      [a],
      [ov('GLOBAL', '*', false, 'f.a'), ov('TENANT', T1, true, 'f.a')],
    );
    expect(await svc.evaluate('f.a', { tenantId: T1 })).toEqual({ value: true, source: 'TENANT' });
    expect(await svc.evaluate('f.a', { tenantId: T2 })).toEqual({ value: false, source: 'GLOBAL' });
    expect(await svc.evaluate('f.a')).toEqual({ value: false, source: 'GLOBAL' });
  });

  it('isEnabled is true only for boolean true (non-boolean flags are never "enabled")', async () => {
    const s = def({ key: 'f.s', valueType: 'STRING', defaultValue: 'true' });
    const i = def({ key: 'f.i', valueType: 'INTEGER', defaultValue: 1 });
    const { svc } = fakeSource([a, s, i], [ov('TENANT', T1, true, 'f.a')]);
    expect(await svc.isEnabled('f.a')).toBe(false);
    expect(await svc.isEnabled('f.a', { tenantId: T1 })).toBe(true);
    expect(await svc.isEnabled('f.s')).toBe(false);
    expect(await svc.isEnabled('f.i')).toBe(false);
    expect(await code(svc.isEnabled('f.missing'))).toBe('NOT_FOUND_RESOURCE');
  });

  it('source failure propagates (fail closed, no default swallowed)', async () => {
    const svc = new FeatureFlagService({
      listFlags: () => Promise.reject(new Error('db down')),
      getFlag: () => Promise.reject(new Error('db down')),
      listOverrides: () => Promise.reject(new Error('db down')),
    });
    expect(await code(svc.isEnabled('f.a'))).toMatch(/^OTHER:/);
    expect(await code(svc.list())).toMatch(/^OTHER:/);
  });

  it('createFeatureFlagFacade wires a platform_ro source', async () => {
    const queries: string[] = [];
    const pool = {
      query: (sql: string) => (queries.push(sql), Promise.resolve({ rows: [] })),
    } as unknown as pg.Pool;
    const facade = createFeatureFlagFacade(pool);
    expect(await code(facade.get('f.x'))).toBe('NOT_FOUND_RESOURCE');
    expect(await facade.list()).toEqual([]);
    expect(queries.some((q) => q.includes('control.feature_flags'))).toBe(true);
  });
});

describe('FLAG_REGISTRY (D-07)', () => {
  it('is valid and registers every flag the R0 code reads', () => {
    expect(validateFlagRegistry(FLAG_REGISTRY)).toEqual([]);
    // SCIM_FLAG in @ems/identity; an unregistered flag makes SCIM token issuance answer 404 in production.
    const sso = FLAG_REGISTRY.find((f) => f.key === 'identity.enterprise_sso');
    expect(sso).toMatchObject({
      valueType: 'BOOLEAN',
      defaultValue: false,
      ownerModule: 'identity',
    });
  });
});
