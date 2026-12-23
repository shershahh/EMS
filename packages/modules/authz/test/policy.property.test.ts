// LLD-R0-TEST-008 (unit/property): scope evaluation — "TENANT ⊇ ENTITY ⊇ UNIT subtree as-of date; SELF; REPORTS
// empty" and "deny unless an assignment covers". Properties over the pure policy domain (R0 LLD §5.4.3).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { buildEffectiveGrants, evaluate, scopeContains } from '../domain/policy.js';
import { SCOPE_TYPES, type GrantRow, type ResourceRef, type Scope } from '../ports/index.js';
import { def } from './support/fakes.js';

const RUNS = { numRuns: 500 };
const id = fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f');
const userId = fc.constantFrom('u1', 'u2', 'u3');
const ids = fc.array(id, { maxLength: 6 });
const attrs = fc.record(
  {
    legalEntityId: id,
    orgUnitIds: ids,
    locationId: id,
    costCentreId: id,
    subjectUserId: userId,
    reportsOfUserIds: fc.array(userId, { maxLength: 3 }),
  },
  { requiredKeys: [] },
);
const resource: fc.Arbitrary<ResourceRef> = attrs.map((scopeAttributes) => ({ scopeAttributes }));
const scope: fc.Arbitrary<Scope> = fc.oneof(
  fc.constant<Scope>({ type: 'TENANT' }),
  fc.constant<Scope>({ type: 'SELF' }),
  fc.constant<Scope>({ type: 'REPORTS' }),
  fc
    .tuple(fc.constantFrom('LEGAL_ENTITY', 'ORG_UNIT', 'LOCATION', 'COST_CENTRE'), id)
    .map(([type, i]) => ({ type, id: i }) as Scope),
);
const PERM = 'org.unit.read';
const rowsOf = (scopes: readonly Scope[]): GrantRow[] =>
  scopes.map((s) => ({
    permissionKey: PERM,
    scopeType: s.type,
    scopeId: s.id ?? null,
    roleCode: 'R',
    roleIsSystem: false,
  }));
const decide = (scopes: readonly Scope[], user: string, r: ResourceRef) =>
  evaluate(buildEffectiveGrants(rowsOf(scopes), '2026-01-01'), user, PERM, r, def(PERM));

describe('TEST-008 scope evaluation properties', () => {
  it('deny unless some held scope covers the resource (and the matched scope really covers it)', () => {
    fc.assert(
      fc.property(fc.array(scope, { maxLength: 5 }), userId, resource, (scopes, user, r) => {
        const d = decide(scopes, user, r);
        const covered = scopes.some((s) => scopeContains(s, r, user));
        expect(d.allowed).toBe(covered);
        if (d.allowed) expect(scopeContains(d.matchedScope!, r, user)).toBe(true);
        else expect(d.reason).toBe(scopes.length === 0 ? 'NO_GRANT' : 'OUT_OF_SCOPE');
      }),
      RUNS,
    );
  });

  it('TENANT contains every resource: a TENANT grant allows anything, whatever else is held', () => {
    fc.assert(
      fc.property(fc.array(scope, { maxLength: 4 }), userId, resource, (scopes, user, r) => {
        expect(decide([...scopes, { type: 'TENANT' }], user, r).allowed).toBe(true);
      }),
      RUNS,
    );
  });

  it('no grant at all, or an unknown permission, never allows', () => {
    fc.assert(
      fc.property(userId, resource, (user, r) => {
        expect(decide([], user, r)).toMatchObject({ allowed: false, reason: 'NO_GRANT' });
        const g = buildEffectiveGrants(rowsOf([{ type: 'TENANT' }]), '2026-01-01');
        expect(evaluate(g, user, PERM, r, undefined)).toMatchObject({
          allowed: false,
          reason: 'UNKNOWN_PERMISSION',
        });
        expect(evaluate(g, user, 'org.unit.write', r, def('org.unit.write')).allowed).toBe(false);
      }),
      RUNS,
    );
  });

  it('ORG_UNIT subtree: a grant on unit X covers exactly resources whose ancestor chain contains X, and stays covering when the chain grows', () => {
    fc.assert(
      fc.property(id, ids, ids, userId, (x, chain, extra, user) => {
        const s: Scope = { type: 'ORG_UNIT', id: x };
        const r = (c: readonly string[]): ResourceRef => ({ scopeAttributes: { orgUnitIds: c } });
        expect(scopeContains(s, r(chain), user)).toBe(chain.includes(x));
        if (chain.includes(x)) expect(scopeContains(s, r([...chain, ...extra]), user)).toBe(true);
        // a resource with no unit information is never inside a unit scope
        expect(scopeContains(s, { scopeAttributes: {} }, user)).toBe(false);
      }),
      RUNS,
    );
  });

  it('LEGAL_ENTITY / LOCATION / COST_CENTRE match on id equality only; a scope without an id matches nothing', () => {
    fc.assert(
      fc.property(id, id, userId, (x, y, user) => {
        const a = { legalEntityId: y, locationId: y, costCentreId: y };
        expect(scopeContains({ type: 'LEGAL_ENTITY', id: x }, { scopeAttributes: a }, user)).toBe(
          x === y,
        );
        expect(scopeContains({ type: 'LOCATION', id: x }, { scopeAttributes: a }, user)).toBe(
          x === y,
        );
        expect(scopeContains({ type: 'COST_CENTRE', id: x }, { scopeAttributes: a }, user)).toBe(
          x === y,
        );
        for (const t of ['LEGAL_ENTITY', 'ORG_UNIT', 'LOCATION', 'COST_CENTRE'] as const)
          expect(
            scopeContains({ type: t }, { scopeAttributes: { ...a, orgUnitIds: [x, y] } }, user),
          ).toBe(false);
      }),
      RUNS,
    );
  });

  it("SELF covers only the principal's own subject; REPORTS is empty unless the caller supplies the chain", () => {
    fc.assert(
      fc.property(
        userId,
        userId,
        ids.map((l) => l.map((v) => `u-${v}`)),
        (me, subject, others) => {
          expect(
            scopeContains({ type: 'SELF' }, { scopeAttributes: { subjectUserId: subject } }, me),
          ).toBe(me === subject);
          expect(scopeContains({ type: 'SELF' }, { scopeAttributes: {} }, me)).toBe(false);
          expect(
            scopeContains({ type: 'REPORTS' }, { scopeAttributes: { subjectUserId: subject } }, me),
          ).toBe(false);
          expect(
            scopeContains(
              { type: 'REPORTS' },
              { scopeAttributes: { reportsOfUserIds: others } },
              me,
            ),
          ).toBe(false);
          expect(
            scopeContains(
              { type: 'REPORTS' },
              { scopeAttributes: { reportsOfUserIds: [me, ...others] } },
              me,
            ),
          ).toBe(true);
        },
      ),
      RUNS,
    );
  });

  it('the decision does not depend on the order or duplication of grant rows', () => {
    fc.assert(
      fc.property(
        fc.array(scope, { minLength: 1, maxLength: 6 }),
        fc.nat(5),
        userId,
        resource,
        (scopes, k, user, r) => {
          const rotated = [
            ...scopes.slice(k % scopes.length),
            ...scopes.slice(0, k % scopes.length),
          ];
          const base = decide(scopes, user, r);
          expect(decide(rotated, user, r).allowed).toBe(base.allowed);
          expect(decide([...scopes, ...scopes], user, r).allowed).toBe(base.allowed);
        },
      ),
      RUNS,
    );
  });

  it('every scope type is handled (a new type must be added to the evaluator and to this suite)', () => {
    for (const t of SCOPE_TYPES)
      expect(() =>
        scopeContains({ type: t, id: 'a' }, { scopeAttributes: {} }, 'u1'),
      ).not.toThrow();
  });
});
