// Pure policy domain (R0 LLD §5.4.3, §13.1): key grammar, scope containment, evaluation, SoD, assignable scopes.
import { describe, expect, it } from 'vitest';

import {
  assignableScopesOf,
  buildEffectiveGrants,
  evaluate,
  isPermissionKey,
  scopeContains,
  sodViolations,
  todayUtc,
} from '../domain/policy.js';
import type { GrantRow, ResourceRef, SodRule } from '../ports/index.js';
import { def } from './support/fakes.js';

const res = (a: ResourceRef['scopeAttributes']): ResourceRef => ({ scopeAttributes: a });
const row = (
  p: string,
  t: GrantRow['scopeType'],
  id: string | null = null,
  code = 'R',
): GrantRow => ({
  permissionKey: p,
  scopeType: t,
  scopeId: id,
  roleCode: code,
  roleIsSystem: false,
});

describe('isPermissionKey', () => {
  it.each(['a.b.c', 'org.unit_x.read', 'data.class_a.read'])('accepts %s', (k) => {
    expect(isPermissionKey(k)).toBe(true);
  });
  it.each(['a.b', 'a.b.c.d', 'A.b.c', 'a.b.c1', '', 'a..c', 'a.b.c\n', ' a.b.c'])(
    'rejects %j',
    (k) => {
      expect(isPermissionKey(k)).toBe(false);
    },
  );
  it.each([null, undefined, 5, {}])('rejects non-string %j', (v) => {
    expect(isPermissionKey(v)).toBe(false);
  });
});

describe('scopeContains', () => {
  it('TENANT contains everything', () => {
    expect(scopeContains({ type: 'TENANT' }, res({}), 'u')).toBe(true);
  });
  it('LEGAL_ENTITY / LOCATION / COST_CENTRE match on id equality only', () => {
    expect(
      scopeContains({ type: 'LEGAL_ENTITY', id: 'le1' }, res({ legalEntityId: 'le1' }), 'u'),
    ).toBe(true);
    expect(
      scopeContains({ type: 'LEGAL_ENTITY', id: 'le1' }, res({ legalEntityId: 'le2' }), 'u'),
    ).toBe(false);
    expect(scopeContains({ type: 'LOCATION', id: 'l1' }, res({ locationId: 'l1' }), 'u')).toBe(
      true,
    );
    expect(scopeContains({ type: 'LOCATION', id: 'l1' }, res({}), 'u')).toBe(false);
    expect(scopeContains({ type: 'COST_CENTRE', id: 'c1' }, res({ costCentreId: 'c1' }), 'u')).toBe(
      true,
    );
    expect(scopeContains({ type: 'COST_CENTRE', id: 'c1' }, res({ costCentreId: 'c2' }), 'u')).toBe(
      false,
    );
  });
  it('id-bearing scope without id never matches (fail closed)', () => {
    expect(scopeContains({ type: 'LEGAL_ENTITY' }, res({}), 'u')).toBe(false);
    expect(scopeContains({ type: 'ORG_UNIT' }, res({ orgUnitIds: ['x'] }), 'u')).toBe(false);
  });
  it('ORG_UNIT covers descendants through the ancestor chain', () => {
    const r = res({ orgUnitIds: ['child', 'parent', 'root'] });
    expect(scopeContains({ type: 'ORG_UNIT', id: 'parent' }, r, 'u')).toBe(true);
    expect(scopeContains({ type: 'ORG_UNIT', id: 'sibling' }, r, 'u')).toBe(false);
    expect(scopeContains({ type: 'ORG_UNIT', id: 'parent' }, res({}), 'u')).toBe(false);
  });
  it('SELF requires the subject to be the principal', () => {
    expect(scopeContains({ type: 'SELF' }, res({ subjectUserId: 'u' }), 'u')).toBe(true);
    expect(scopeContains({ type: 'SELF' }, res({ subjectUserId: 'other' }), 'u')).toBe(false);
    expect(scopeContains({ type: 'SELF' }, res({}), 'u')).toBe(false);
  });
  it('REPORTS is empty until a chain is supplied', () => {
    expect(scopeContains({ type: 'REPORTS' }, res({}), 'u')).toBe(false);
    expect(scopeContains({ type: 'REPORTS' }, res({ reportsOfUserIds: ['m1'] }), 'u')).toBe(false);
    expect(scopeContains({ type: 'REPORTS' }, res({ reportsOfUserIds: ['m1', 'u'] }), 'u')).toBe(
      true,
    );
  });
});

describe('buildEffectiveGrants + evaluate', () => {
  const catalog = def('org.unit.read', { stepUp: false });
  const stepUp = def('authz.assignment.write', { stepUp: true });

  it('deduplicates identical scopes and tracks system roles only at TENANT scope', () => {
    const g = buildEffectiveGrants(
      [
        { ...row('org.unit.read', 'TENANT', null, 'TENANT_ADMIN'), roleIsSystem: true },
        { ...row('org.unit.read', 'TENANT', null, 'OTHER'), roleIsSystem: false },
        { ...row('org.unit.read', 'ORG_UNIT', 'o1', 'HR'), roleIsSystem: true },
      ],
      '2026-01-01',
    );
    expect(g.scopes.get('org.unit.read')).toEqual([
      { type: 'TENANT' },
      { type: 'ORG_UNIT', id: 'o1' },
    ]);
    expect([...g.systemRoles]).toEqual(['TENANT_ADMIN']);
    expect(g.computedFor).toBe('2026-01-01');
  });

  it('unknown permission -> UNKNOWN_PERMISSION denied, even if a grant row exists', () => {
    const g = buildEffectiveGrants([row('x.y.z', 'TENANT')], 'd');
    expect(evaluate(g, 'u', 'x.y.z', res({}), undefined)).toEqual({
      allowed: false,
      reason: 'UNKNOWN_PERMISSION',
      stepUpRequired: false,
    });
  });
  it('no grant -> NO_GRANT (deny by default) carrying the step-up flag', () => {
    const g = buildEffectiveGrants([], 'd');
    expect(evaluate(g, 'u', 'authz.assignment.write', res({}), stepUp)).toEqual({
      allowed: false,
      reason: 'NO_GRANT',
      stepUpRequired: true,
    });
  });
  it('grant out of scope -> OUT_OF_SCOPE; in scope -> GRANTED with matched scope', () => {
    const g = buildEffectiveGrants([row('org.unit.read', 'ORG_UNIT', 'o1')], 'd');
    expect(evaluate(g, 'u', 'org.unit.read', res({ orgUnitIds: ['o2'] }), catalog).reason).toBe(
      'OUT_OF_SCOPE',
    );
    const ok = evaluate(g, 'u', 'org.unit.read', res({ orgUnitIds: ['o9', 'o1'] }), catalog);
    expect(ok).toMatchObject({
      allowed: true,
      reason: 'GRANTED',
      matchedScope: { type: 'ORG_UNIT', id: 'o1' },
    });
  });
  it('ORG_UNIT grant does not satisfy a tenant-wide resource (empty attributes)', () => {
    const g = buildEffectiveGrants([row('org.unit.read', 'ORG_UNIT', 'o1')], 'd');
    expect(evaluate(g, 'u', 'org.unit.read', res({}), catalog).allowed).toBe(false);
  });
});

describe('assignableScopesOf', () => {
  const cat = new Map([
    ['a.b.c', def('a.b.c', { assignableScopes: ['TENANT', 'ORG_UNIT'] })],
    ['a.b.d', def('a.b.d', { assignableScopes: ['ORG_UNIT', 'LOCATION'] })],
  ]);
  it('intersects the scopes of every permission', () => {
    expect([...(assignableScopesOf(['a.b.c', 'a.b.d'], cat) ?? [])]).toEqual(['ORG_UNIT']);
  });
  it('unknown permission yields the empty set (nothing assignable)', () => {
    expect(assignableScopesOf(['a.b.c', 'no.such.key'], cat)?.size).toBe(0);
  });
  it('empty permission list yields undefined', () => {
    expect(assignableScopesOf([], cat)).toBeUndefined();
  });
});

describe('sodViolations', () => {
  const rules: SodRule[] = [
    { id: 'SOD-001', permissionA: 'a.x.y', permissionB: 'b.x.y', description: '' },
    { id: 'SOD-002', permissionA: 'c.x.y', permissionB: 'd.x.y', description: '' },
  ];
  it('flags only pairs held on both sides (array and Set input)', () => {
    expect(sodViolations(['a.x.y', 'b.x.y'], rules)).toEqual(['SOD-001']);
    expect(sodViolations(new Set(['a.x.y', 'c.x.y']), rules)).toEqual([]);
    expect(sodViolations(['a.x.y', 'b.x.y', 'c.x.y', 'd.x.y'], rules)).toEqual([
      'SOD-001',
      'SOD-002',
    ]);
    expect(sodViolations([], rules)).toEqual([]);
  });
});

describe('todayUtc', () => {
  it('uses the UTC calendar date (not local)', () => {
    expect(todayUtc(new Date('2026-03-01T23:59:59.999Z'))).toBe('2026-03-01');
    expect(todayUtc(new Date('2026-03-02T00:00:00.000Z'))).toBe('2026-03-02');
  });
});
