// Control-plane domain (R0 LLD §5.4.7 LLD-R0-DOM-007, [BP] §2.2–§2.3): tenant status values, the
// capability vocabulary of `control.capability_matrix` (LLD-R0-DB-005) and TenantGuard's mode
// handling. Pure: no I/O. Every value list below is copied from the approved DDL CHECK constraints.

/** `control.tenants.status` CHECK (LLD-R0-DB-001). */
export const TENANT_STATUSES = [
  'PROVISIONED',
  'TRIAL',
  'ACTIVE',
  'PAST_DUE',
  'RESTRICTED',
  'SECURITY_LOCK',
  'OFFBOARDING',
  'ARCHIVED',
  'PURGED',
] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

/** `control.capability_matrix.capability` CHECK (LLD-R0-DB-005). */
export const CAPABILITIES = [
  'SIGN_IN_READ',
  'WRITE',
  'PAYSLIP_DOWNLOAD',
  'DATA_EXPORT',
  'PAYROLL_START',
  'PAYOUT_INFLIGHT',
  'STATUTORY_DOWNLOAD',
  'OFFLINE_PUNCH_INGEST',
  'BOT_WEBHOOK_INBOUND',
  'OUTBOUND_NOTIFY_NONCRITICAL',
] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** `control.capability_matrix.mode` CHECK (LLD-R0-DB-005). */
export const CAPABILITY_MODES = [
  'ALLOW',
  'DENY',
  'ADMINS_ONLY',
  'QUARANTINE',
  'CANNED_200',
  'CONTINUE',
  'COMPLETES_OR_PARKS',
  'PARKS',
  'COMPLETES',
  'BILLING_SECURITY_ONLY',
  'OFFBOARDING_ONLY',
] as const;
export type CapabilityMode = (typeof CAPABILITY_MODES)[number];

/**
 * Modes TenantGuard does not decide itself: "handled by the consuming adapter (R1+ bot, punch,
 * payout, notification paths; notification mode used in R0)" — R0 LLD §5.4.7.
 */
export const ADAPTER_HANDLED_MODES = [
  'QUARANTINE',
  'CANNED_200',
  'COMPLETES_OR_PARKS',
  'CONTINUE',
  'PARKS',
  'COMPLETES',
  'BILLING_SECURITY_ONLY',
  'OFFBOARDING_ONLY',
] as const satisfies readonly CapabilityMode[];
export type AdapterHandledMode = (typeof ADAPTER_HANDLED_MODES)[number];

export const isTenantStatus = (v: unknown): v is TenantStatus =>
  typeof v === 'string' && (TENANT_STATUSES as readonly string[]).includes(v);
export const isCapability = (v: unknown): v is Capability =>
  typeof v === 'string' && (CAPABILITIES as readonly string[]).includes(v);
export const isCapabilityMode = (v: unknown): v is CapabilityMode =>
  typeof v === 'string' && (CAPABILITY_MODES as readonly string[]).includes(v);
const isAdapterHandled = (m: CapabilityMode): m is AdapterHandledMode =>
  (ADAPTER_HANDLED_MODES as readonly string[]).includes(m);

/** Status as cached and published: `{status}:{status_version}` (R0 LLD §5.4.7, §10). */
export interface TenantStatusSnapshot {
  readonly status: TenantStatus;
  readonly statusVersion: bigint;
}

/** Request access class for [BP] §2.3 rule 4 (writes fail closed; reads may use a ≤ 30 s cache). */
export type Access = 'read' | 'write';

/**
 * R0 LLD §5.4.7: "default `SIGN_IN_READ` for GET and `WRITE` for others", unless the route declares
 * a capability (`ROUTE_CAPABILITY` metadata). Literal reading: only GET is a read.
 */
export function capabilityForRequest(method: string, declared?: Capability): Capability {
  if (declared !== undefined) return declared;
  return method.toUpperCase() === 'GET' ? 'SIGN_IN_READ' : 'WRITE';
}

/** [DERIVED] the §2.3 rule 4 read/write split follows the same GET-only rule as the capability default. */
export function accessForRequest(method: string): Access {
  return method.toUpperCase() === 'GET' ? 'read' : 'write';
}

/** Read-only view of `capability_matrix(state, capability) → mode` for one `matrix_version`. */
export interface CapabilityMatrix {
  readonly version: number;
  mode(status: TenantStatus, capability: Capability): CapabilityMode | undefined;
}

export function capabilityMatrix(
  version: number,
  rows: ReadonlyArray<{ state: TenantStatus; capability: Capability; mode: CapabilityMode }>,
): CapabilityMatrix {
  const table = new Map<string, CapabilityMode>();
  for (const r of rows) {
    const key = `${r.state}|${r.capability}`;
    if (table.has(key)) throw new Error(`capability matrix has duplicate row ${key}`);
    table.set(key, r.mode);
  }
  return { version, mode: (s, c) => table.get(`${s}|${c}`) };
}

export type GuardDecision =
  | { readonly kind: 'allow' }
  | { readonly kind: 'deny'; readonly code: 'TENANT_CAPABILITY_DENIED' | 'TENANT_LOCKED' }
  | { readonly kind: 'admins-only' }
  | { readonly kind: 'adapter'; readonly mode: AdapterHandledMode };

/**
 * Mode handling, R0 LLD §5.4.7. A state with no matrix row denies (PROVISIONED, ARCHIVED, PURGED:
 * "unlisted states deny every capability (fail-closed, CONF-R0-17)"). DENY in SECURITY_LOCK is
 * 423 TENANT_LOCKED, otherwise 403 TENANT_CAPABILITY_DENIED.
 */
export function decide(status: TenantStatus, mode: CapabilityMode | undefined): GuardDecision {
  if (mode === undefined || mode === 'DENY')
    return {
      kind: 'deny',
      code: status === 'SECURITY_LOCK' ? 'TENANT_LOCKED' : 'TENANT_CAPABILITY_DENIED',
    };
  if (mode === 'ALLOW') return { kind: 'allow' };
  if (mode === 'ADMINS_ONLY') return { kind: 'admins-only' };
  if (isAdapterHandled(mode)) return { kind: 'adapter', mode };
  // Exhaustive over CAPABILITY_MODES; an unknown value fails closed.
  return { kind: 'deny', code: 'TENANT_CAPABILITY_DENIED' };
}

/** `{status}:{status_version}` — the redis-control value format (R0 LLD §10). */
export function formatStatusValue(s: TenantStatusSnapshot): string {
  return `${s.status}:${s.statusVersion.toString()}`;
}

/** Parses `{status}:{status_version}`; `undefined` for anything else (treated as a cache miss). */
export function parseStatusValue(value: string): TenantStatusSnapshot | undefined {
  const m = /^([A-Z_]+):([1-9][0-9]{0,18})$/.exec(value);
  if (!m || !isTenantStatus(m[1])) return undefined;
  return { status: m[1], statusVersion: BigInt(m[2]!) };
}
