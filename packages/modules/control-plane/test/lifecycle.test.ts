// Unit: R0 LLD §5.2.1 transition table (TEST-042 rule half). Exhaustive over every (from, target) pair
// so a transition that is not in the table can never be accepted.
import { ProblemError } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import { TENANT_STATUSES, type TenantStatus } from '../domain/capability-policy.js';
import { resolveTransition, type TransitionActor } from '../domain/lifecycle.js';

const op: TransitionActor = 'PLATFORM_OPERATOR';
const run = (
  from: TenantStatus,
  target: TenantStatus,
  o: { emergency?: boolean; actor?: TransitionActor; before?: TenantStatus | null } = {},
) =>
  resolveTransition({
    from,
    target,
    statusBeforeLock: o.before ?? null,
    emergency: o.emergency ?? false,
    actor: o.actor ?? op,
  });
const code = (f: () => unknown): string | undefined => {
  try {
    f();
  } catch (e) {
    return e instanceof ProblemError ? e.code : 'OTHER';
  }
  return undefined;
};

describe('resolveTransition (§5.2.1)', () => {
  it.each([
    ['PROVISIONED', 'TRIAL', 'TL-01'],
    ['PROVISIONED', 'ACTIVE', 'TL-01'],
    ['TRIAL', 'ACTIVE', 'TL-02'],
    ['PAST_DUE', 'RESTRICTED', 'TL-05'],
    ['ACTIVE', 'OFFBOARDING', 'TL-07'],
    ['RESTRICTED', 'OFFBOARDING', 'TL-07'],
  ] as const)('%s → %s is %s for a Super-Admin', (from, to, id) => {
    expect(run(from, to)).toMatchObject({ id, kind: 'IMMEDIATE' });
  });

  it('billing-engine transitions TL-03/04/06 are not available to an operator, allowed to BILLING', () => {
    for (const [f, t] of [
      ['ACTIVE', 'PAST_DUE'],
      ['PAST_DUE', 'ACTIVE'],
      ['RESTRICTED', 'ACTIVE'],
    ] as const) {
      expect(code(() => run(f, t))).toBe('CONTROL_TRANSITION_NOT_AVAILABLE');
      expect(run(f, t, { actor: 'BILLING' }).kind).toBe('IMMEDIATE');
    }
  });

  it('TL-08 / TL-09 are blocked in R0 for everyone', () => {
    for (const actor of ['PLATFORM_OPERATOR', 'SCHEDULER'] as const) {
      expect(code(() => run('OFFBOARDING', 'ARCHIVED', { actor }))).toBe(
        'CONTROL_TRANSITION_NOT_AVAILABLE',
      );
      expect(code(() => run('ARCHIVED', 'PURGED', { actor }))).toBe(
        'CONTROL_TRANSITION_NOT_AVAILABLE',
      );
    }
  });

  it('lock: TL-10 needs approval, TL-11 (emergency) is immediate, from every state but PURGED/SECURITY_LOCK', () => {
    for (const s of TENANT_STATUSES) {
      if (s === 'PURGED' || s === 'SECURITY_LOCK') {
        expect(code(() => run(s, 'SECURITY_LOCK'))).toBe('CONTROL_TRANSITION_INVALID');
        expect(code(() => run(s, 'SECURITY_LOCK', { emergency: true }))).toBe(
          'CONTROL_TRANSITION_INVALID',
        );
      } else {
        expect(run(s, 'SECURITY_LOCK')).toMatchObject({ id: 'TL-10', kind: 'APPROVAL' });
        expect(run(s, 'SECURITY_LOCK', { emergency: true })).toMatchObject({
          id: 'TL-11',
          kind: 'EMERGENCY',
        });
      }
    }
  });

  it('TL-12 restores status_before_lock only, by approval', () => {
    expect(run('SECURITY_LOCK', 'TRIAL', { before: 'TRIAL' })).toMatchObject({
      id: 'TL-12',
      kind: 'APPROVAL',
      to: 'TRIAL',
    });
    expect(code(() => run('SECURITY_LOCK', 'ACTIVE', { before: 'TRIAL' }))).toBe(
      'CONTROL_TRANSITION_INVALID',
    );
    expect(code(() => run('SECURITY_LOCK', 'ACTIVE', { before: 'ACTIVE', emergency: true }))).toBe(
      'CONTROL_TRANSITION_INVALID',
    );
  });

  it('emergency on a non-lock target is invalid; PURGED is terminal', () => {
    expect(code(() => run('ACTIVE', 'OFFBOARDING', { emergency: true }))).toBe(
      'CONTROL_TRANSITION_INVALID',
    );
    for (const t of TENANT_STATUSES)
      expect(code(() => run('PURGED', t))).toBe('CONTROL_TRANSITION_INVALID');
  });

  it('an actor that the table does not list for the transition is refused (TL-01 by a tenant admin)', () => {
    expect(code(() => run('PROVISIONED', 'ACTIVE', { actor: 'TENANT_ADMIN' }))).toBe(
      'CONTROL_TRANSITION_NOT_AVAILABLE',
    );
    expect(run('ACTIVE', 'OFFBOARDING', { actor: 'TENANT_ADMIN' }).id).toBe('TL-07');
  });

  it('every pair outside the table is CONTROL_TRANSITION_INVALID or NOT_AVAILABLE, never accepted', () => {
    const accepted = new Set([
      'PROVISIONED>TRIAL', 'PROVISIONED>ACTIVE', 'TRIAL>ACTIVE', 'PAST_DUE>RESTRICTED',
      'ACTIVE>OFFBOARDING', 'RESTRICTED>OFFBOARDING',
    ]); // prettier-ignore
    for (const f of TENANT_STATUSES)
      for (const t of TENANT_STATUSES) {
        if (t === 'SECURITY_LOCK' || f === 'SECURITY_LOCK') continue; // covered above
        const c = code(() => run(f, t));
        if (accepted.has(`${f}>${t}`)) expect(c).toBeUndefined();
        else expect(c, `${f} → ${t}`).toMatch(/^CONTROL_TRANSITION_(INVALID|NOT_AVAILABLE)$/);
      }
  });
});
