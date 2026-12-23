// Tenant lifecycle rules — R0 LLD §5.2.1 (TL-01..TL-12), pure. [BP] §2.1 p20 + CONF-R0-17.
// This file decides WHICH transition a (from, target, emergency) request is and who may drive it; the
// service (application/lifecycle-service.ts) performs it. Unlisted pairs are invalid (fail closed).
import { ProblemError } from '@ems/kernel';

import type { TenantStatus } from './capability-policy.js';

export type TransitionActor = 'PLATFORM_OPERATOR' | 'BILLING' | 'SCHEDULER' | 'TENANT_ADMIN';
export type TransitionKind = 'IMMEDIATE' | 'APPROVAL' | 'EMERGENCY' | 'BLOCKED_R0' | 'BILLING_R1';

export interface TransitionRule {
  readonly id: string; // TL-nn (control.tenant_status_history.transition_id CHECK ^TL-[0-9]{2}$)
  readonly from: readonly TenantStatus[];
  readonly to: TenantStatus;
  readonly kind: TransitionKind;
  /** Who may request it. */
  readonly actors: readonly TransitionActor[];
}

const NOT_PURGED_NOR_LOCKED: readonly TenantStatus[] = [
  'PROVISIONED',
  'TRIAL',
  'ACTIVE',
  'PAST_DUE',
  'RESTRICTED',
  'OFFBOARDING',
  'ARCHIVED',
];

/** §5.2.1 table. TL-03/04/06 are billing-engine transitions (R1); TL-08/09 are blocked in R0. */
export const TRANSITION_RULES: readonly TransitionRule[] = [
  { id: 'TL-01', from: ['PROVISIONED'], to: 'TRIAL', kind: 'IMMEDIATE', actors: ['PLATFORM_OPERATOR'] },
  { id: 'TL-01', from: ['PROVISIONED'], to: 'ACTIVE', kind: 'IMMEDIATE', actors: ['PLATFORM_OPERATOR'] },
  { id: 'TL-02', from: ['TRIAL'], to: 'ACTIVE', kind: 'IMMEDIATE', actors: ['PLATFORM_OPERATOR', 'BILLING'] },
  { id: 'TL-03', from: ['ACTIVE'], to: 'PAST_DUE', kind: 'BILLING_R1', actors: ['BILLING'] },
  { id: 'TL-04', from: ['PAST_DUE'], to: 'ACTIVE', kind: 'BILLING_R1', actors: ['BILLING'] },
  { id: 'TL-05', from: ['PAST_DUE'], to: 'RESTRICTED', kind: 'IMMEDIATE', actors: ['BILLING', 'PLATFORM_OPERATOR'] },
  { id: 'TL-06', from: ['RESTRICTED'], to: 'ACTIVE', kind: 'BILLING_R1', actors: ['BILLING'] },
  { id: 'TL-07', from: ['ACTIVE', 'RESTRICTED'], to: 'OFFBOARDING', kind: 'IMMEDIATE', actors: ['TENANT_ADMIN', 'PLATFORM_OPERATOR'] },
  { id: 'TL-08', from: ['OFFBOARDING'], to: 'ARCHIVED', kind: 'BLOCKED_R0', actors: ['SCHEDULER'] },
  { id: 'TL-09', from: ['ARCHIVED'], to: 'PURGED', kind: 'BLOCKED_R0', actors: ['SCHEDULER'] },
  { id: 'TL-10', from: NOT_PURGED_NOR_LOCKED, to: 'SECURITY_LOCK', kind: 'APPROVAL', actors: ['PLATFORM_OPERATOR'] },
  { id: 'TL-11', from: NOT_PURGED_NOR_LOCKED, to: 'SECURITY_LOCK', kind: 'EMERGENCY', actors: ['PLATFORM_OPERATOR'] },
]; // prettier-ignore

/** TL-12 (SECURITY_LOCK → status_before_lock) is the only transition whose target depends on the row. */
export const UNLOCK_RULE: TransitionRule = {
  id: 'TL-12',
  from: ['SECURITY_LOCK'],
  to: 'ACTIVE', // placeholder: the real target is `status_before_lock` (see resolveTransition)
  kind: 'APPROVAL',
  actors: ['PLATFORM_OPERATOR'],
};

export interface ResolveInput {
  readonly from: TenantStatus;
  readonly target: TenantStatus;
  readonly statusBeforeLock: TenantStatus | null;
  readonly emergency: boolean;
  readonly actor: TransitionActor;
}

export interface ResolvedTransition {
  readonly id: string;
  readonly from: TenantStatus;
  readonly to: TenantStatus;
  readonly kind: 'IMMEDIATE' | 'APPROVAL' | 'EMERGENCY';
}

/**
 * Resolves a requested transition to its TL rule or throws the catalog error:
 *  - `CONTROL_TRANSITION_INVALID` (409): the pair is not in §5.2.1;
 *  - `CONTROL_TRANSITION_NOT_AVAILABLE` (409): blocked in R0 (TL-08/09) or driven by the R1 billing
 *    engine, or the actor may not drive it (never silently allowed).
 */
export function resolveTransition(input: ResolveInput): ResolvedTransition {
  const { from, target, emergency, actor } = input;

  if (from === 'PURGED') throw invalid(from, target, 'PURGED is terminal');

  if (from === 'SECURITY_LOCK') {
    if (emergency) throw invalid(from, target, 'emergency applies only to a lock');
    if (target !== input.statusBeforeLock)
      throw invalid(from, target, 'unlock restores status_before_lock only');
    assertActor(UNLOCK_RULE, actor);
    return { id: UNLOCK_RULE.id, from, to: target, kind: 'APPROVAL' };
  }

  if (emergency && target !== 'SECURITY_LOCK')
    throw invalid(from, target, 'emergency applies only to a lock');

  const wantedKind: TransitionKind | undefined =
    target === 'SECURITY_LOCK' ? (emergency ? 'EMERGENCY' : 'APPROVAL') : undefined;
  const rule = TRANSITION_RULES.find(
    (r) =>
      r.from.includes(from) &&
      r.to === target &&
      (wantedKind === undefined || r.kind === wantedKind),
  );
  if (!rule) throw invalid(from, target, 'transition is not defined');

  if (rule.kind === 'BLOCKED_R0')
    throw new ProblemError('CONTROL_TRANSITION_NOT_AVAILABLE', {
      detail: `${rule.id} (${from} → ${target}) is blocked in R0`,
    });
  if (rule.kind === 'BILLING_R1' && actor !== 'BILLING')
    throw new ProblemError('CONTROL_TRANSITION_NOT_AVAILABLE', {
      detail: `${rule.id} (${from} → ${target}) is driven by the billing engine (R1)`,
    });
  assertActor(rule, actor);
  return {
    id: rule.id,
    from,
    to: target,
    kind:
      rule.kind === 'BILLING_R1'
        ? 'IMMEDIATE'
        : (rule.kind as 'IMMEDIATE' | 'APPROVAL' | 'EMERGENCY'),
  };
}

function assertActor(rule: TransitionRule, actor: TransitionActor): void {
  if (!rule.actors.includes(actor))
    throw new ProblemError('CONTROL_TRANSITION_NOT_AVAILABLE', {
      detail: `${rule.id} cannot be driven by ${actor}`,
    });
}

function invalid(from: TenantStatus, target: TenantStatus, why: string): ProblemError {
  return new ProblemError('CONTROL_TRANSITION_INVALID', {
    detail: `${from} → ${target}: ${why}`,
  });
}
