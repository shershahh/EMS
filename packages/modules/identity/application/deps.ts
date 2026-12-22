// Shared wiring record for the identity application services.
import type { TenantContext } from '@ems/kernel';

import type { PersonStore } from './person-store.js';
import type {
  AuditRecorder,
  CredentialStore,
  IdentityProviderPort,
  IdentityTenantTx,
  IdentityTx,
  OutboxAppender,
  RoleAssignments,
} from '../ports/index.js';

export interface IdentityDeps {
  readonly tenantTx: IdentityTenantTx;
  readonly persons: PersonStore;
  readonly audit: AuditRecorder;
  readonly outbox: OutboxAppender;
  readonly roles: RoleAssignments;
  readonly idp: IdentityProviderPort;
  readonly credentials: CredentialStore;
  /** Where the IdP sends an invited user after accepting (must be on the redirect allowlist). */
  readonly inviteRedirectUri: string;
  readonly now?: () => Date;
  /** Failures of best-effort post-commit work (IdP invite, block). Default: process warning. */
  readonly onBackgroundError?: (what: string, e: unknown) => void;
}

export const nowOf = (d: IdentityDeps): Date => (d.now ? d.now() : new Date());

export function reportBackground(d: IdentityDeps, what: string, e: unknown): void {
  if (d.onBackgroundError) d.onBackgroundError(what, e);
  else process.emitWarning(`identity background task failed: ${what}: ${String(e)}`);
}

export const OUTBOX_AGGREGATE = 'user_account';

/** EVT-008 `authz.role_assignment.changed` (producer authz; identity writes the assignment for invites / SCIM). */
export async function emitRoleChange(
  d: IdentityDeps,
  tx: IdentityTx,
  ctx: TenantContext,
  userId: string,
  assignmentId: string,
  roleId: string,
  change: 'GRANTED' | 'ENDED',
): Promise<void> {
  await d.outbox.append(
    tx,
    { tenantId: ctx.tenantId, correlationId: ctx.correlationId },
    {
      aggregateType: 'role_assignment',
      aggregateId: assignmentId,
      eventType: 'authz.role_assignment.changed',
      eventVersion: 1,
      payload: { userId, assignmentId, change, roleId },
    },
  );
}
export const emitRoleGranted = (
  d: IdentityDeps,
  tx: IdentityTx,
  ctx: TenantContext,
  userId: string,
  assignmentId: string,
  roleId: string,
) => emitRoleChange(d, tx, ctx, userId, assignmentId, roleId, 'GRANTED');

export async function emitUserEvent(
  d: IdentityDeps,
  tx: IdentityTx,
  ctx: TenantContext,
  userId: string,
  eventType: 'identity.user.invited' | 'identity.user.activated' | 'identity.user.deactivated',
  payload: unknown,
): Promise<void> {
  await d.outbox.append(
    tx,
    { tenantId: ctx.tenantId, correlationId: ctx.correlationId },
    { aggregateType: OUTBOX_AGGREGATE, aggregateId: userId, eventType, eventVersion: 1, payload },
  );
}
