// Ports of the org module (R0 LLD §5.4.4). Structural, so the audit / eventing / crypto / config adapters
// bind without org importing those packages (dependency direction, §4.4).
import type { TenantContext } from '@ems/kernel';

/** Raw-SQL surface of the caller's TenantTx (Prisma interactive transaction client, §5.4.1). */
export interface OrgTx {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<number>;
  afterCommit(hook: () => void | Promise<void>): void;
}

/** The kernel `TenantTx` function as org sees it. Writes run read-write on the primary. */
export type OrgTenantTx = <T>(
  ctx: TenantContext,
  fn: (tx: OrgTx) => Promise<T>,
  opts?: { readOnly?: boolean; replica?: boolean },
) => Promise<T>;

export type OrgSourceChannel = 'WEB' | 'API' | 'SCIM' | 'WEBHOOK' | 'WORKER' | 'CONSOLE';

export interface OrgAuditEntry {
  /** `org.<resource>.<verb>`, e.g. `org.unit.move`. */
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly before?: unknown;
  readonly after?: unknown;
  readonly sourceChannel: OrgSourceChannel;
}

export interface OrgSensitiveReadEntry {
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly fieldsRead: readonly string[];
  readonly sourceChannel: OrgSourceChannel;
}

/** Bound to `AuditFacade` (`@ems/audit`): `record` inside the caller's TenantTx, sensitive reads in their own. */
export interface OrgAuditPort {
  record(tx: OrgTx, ctx: TenantContext, entry: OrgAuditEntry): Promise<string>;
  recordSensitiveRead(ctx: TenantContext, entry: OrgSensitiveReadEntry): Promise<string>;
}

export interface OrgOutboxEvent {
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventType: string;
  readonly eventVersion: number;
  readonly payload: unknown;
}

/** Bound to `OutboxFacade.append` (`@ems/eventing`); validates the payload against the frozen registry. */
export interface OrgOutboxPort {
  append(
    tx: OrgTx,
    ctx: { readonly tenantId: string; readonly correlationId: string },
    event: OrgOutboxEvent,
  ): Promise<string>;
}

/**
 * Location address is Class A (KEK-A; `address_enc`, §6.2 DB-034). ESDK/KMS calls are external I/O and
 * therefore run OUTSIDE the TenantTx: encrypt before the write transaction, decrypt after the read.
 * Production binds this to `@ems/crypto` with purpose `app.locations.address_enc`.
 */
export interface OrgAddressCipher {
  encrypt(tenantId: string, plaintext: Uint8Array): Promise<Buffer>;
  decrypt(tenantId: string, ciphertext: Buffer): Promise<Buffer>;
}

export type OrgCustomFieldEntity = 'legal_entity' | 'org_unit' | 'location';

/**
 * Custom-field registry validation (§6.6, API-021: "custom fields per registry"). Bound to `@ems/config`
 * (P7). Called before the write transaction; must throw a `ProblemError` (VALIDATION_FAILED) on rejection.
 */
export interface OrgCustomFieldValidator {
  validate(
    ctx: TenantContext,
    entity: OrgCustomFieldEntity,
    fields: Readonly<Record<string, unknown>>,
  ): Promise<void>;
}
