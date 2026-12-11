// Expected capability matrix copied from R0 LLD §6.5 (matrix_version = 1) — independent of the
// migration seed, so the tests compare the guard against the approved document, not against itself.
// TRIAL uses the ACTIVE column; PROVISIONED, ARCHIVED, PURGED have no rows (deny, CONF-R0-17).
import type { Capability, CapabilityMode, TenantStatus } from '../domain/capability-policy.js';

type Column = 'ACTIVE' | 'PAST_DUE' | 'RESTRICTED' | 'SECURITY_LOCK' | 'OFFBOARDING';
const COLUMNS: readonly Column[] = [
  'ACTIVE',
  'PAST_DUE',
  'RESTRICTED',
  'SECURITY_LOCK',
  'OFFBOARDING',
];

// | capability | ACTIVE, TRIAL | PAST_DUE | RESTRICTED | SECURITY_LOCK | OFFBOARDING |
const TABLE: Record<Capability, readonly CapabilityMode[]> = {
  SIGN_IN_READ: ['ALLOW', 'ALLOW', 'ALLOW', 'DENY', 'ADMINS_ONLY'],
  WRITE: ['ALLOW', 'ALLOW', 'DENY', 'DENY', 'DENY'],
  PAYSLIP_DOWNLOAD: ['ALLOW', 'ALLOW', 'ALLOW', 'DENY', 'ALLOW'],
  DATA_EXPORT: ['ALLOW', 'ALLOW', 'ALLOW', 'DENY', 'ALLOW'],
  PAYROLL_START: ['ALLOW', 'ALLOW', 'DENY', 'DENY', 'DENY'],
  PAYOUT_INFLIGHT: ['CONTINUE', 'CONTINUE', 'COMPLETES_OR_PARKS', 'PARKS', 'COMPLETES'],
  STATUTORY_DOWNLOAD: ['ALLOW', 'ALLOW', 'ALLOW', 'DENY', 'ALLOW'],
  OFFLINE_PUNCH_INGEST: ['ALLOW', 'ALLOW', 'QUARANTINE', 'QUARANTINE', 'DENY'],
  BOT_WEBHOOK_INBOUND: ['ALLOW', 'ALLOW', 'CANNED_200', 'CANNED_200', 'CANNED_200'],
  OUTBOUND_NOTIFY_NONCRITICAL: [
    'ALLOW',
    'ALLOW',
    'BILLING_SECURITY_ONLY',
    'DENY',
    'OFFBOARDING_ONLY',
  ],
};

/** The §6.5 mode, or `undefined` where the LLD has no row. */
export function lldMode(status: TenantStatus, capability: Capability): CapabilityMode | undefined {
  const column: Column | undefined =
    status === 'TRIAL'
      ? 'ACTIVE'
      : (COLUMNS as readonly string[]).includes(status)
        ? (status as Column)
        : undefined;
  return column === undefined ? undefined : TABLE[capability][COLUMNS.indexOf(column)];
}

export const LLD_ROWS = (Object.keys(TABLE) as Capability[]).flatMap((capability) =>
  (['ACTIVE', 'TRIAL', 'PAST_DUE', 'RESTRICTED', 'SECURITY_LOCK', 'OFFBOARDING'] as const).map(
    (state) => ({ state, capability, mode: lldMode(state, capability)! }),
  ),
);
