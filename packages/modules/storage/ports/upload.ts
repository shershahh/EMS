// Ports of the upload pipeline (R0 LLD §5.2.4, §11.3). The storage module depends on no other EMS
// package: the composition root binds these to `tenantTx`, `AuditFacade`, `OutboxFacade`,
// `EnqueueService`, the crypto facade and the entitlement service (ports/adapters, R0 LLD §4.4).
//
// `C` is the caller's tenant context type (the kernel `TenantContext`); the services only read the
// fields of `StorageContext` and pass the value through to the injected collaborators.

export interface StorageContext {
  readonly tenantId: string;
  readonly actor: { readonly type: string; readonly id: string };
  readonly correlationId: string;
}

/** Raw-SQL surface of the caller's TenantTx (structurally the eventing / audit `*Tx`). */
export interface StorageTx {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<number>;
  afterCommit(hook: () => void | Promise<void>): void;
}

/** The kernel `tenantTx` function. No external I/O inside `fn` (R0 LLD §5.4.1). */
export type StorageTenantTx<C extends StorageContext> = <T>(
  ctx: C,
  fn: (tx: StorageTx) => Promise<T>,
) => Promise<T>;

export interface StorageAuditEntry {
  /** `module.resource.verb` (AuditFacade rule). */
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly reason?: string;
  readonly sourceChannel: 'API' | 'WORKER';
}

/** `AuditFacade` satisfies this structurally (§5.4.5). */
export interface StorageAudit<C extends StorageContext> {
  record(tx: StorageTx, ctx: C, entry: StorageAuditEntry): Promise<unknown>;
  recordSensitiveRead(
    ctx: C,
    entry: StorageAuditEntry & { readonly fieldsRead: readonly string[] },
  ): Promise<unknown>;
}

/** `OutboxFacade` satisfies this structurally (§9.2 producer). */
export interface StorageEventOutbox {
  append(
    tx: StorageTx,
    ctx: { readonly tenantId: string; readonly correlationId: string },
    event: {
      readonly aggregateType: string;
      readonly aggregateId: string;
      readonly eventType: string;
      readonly eventVersion: number;
      readonly payload: unknown;
    },
  ): Promise<string>;
}

/** `EnqueueService` satisfies this structurally (signed envelope, §9.2). */
export interface StorageJobEnqueuer {
  enqueue(r: {
    readonly queue: string;
    readonly jobName: string;
    readonly tenantId: string;
    readonly jobId: string;
    readonly payload: Readonly<Record<string, unknown>>;
    readonly actorId: string;
    readonly attempts?: number;
  }): Promise<void>;
}

/**
 * Class A/B object encryption (R0 LLD §11.3: ESDK, KEK of the class, context purpose `object`). The
 * adapter in infrastructure wraps the crypto facade's `encryptField` / `decryptField`; the facade has no
 * streaming API in R0, so objects are processed whole in memory (bounded by the purpose `max_bytes`).
 */
export interface ObjectCipher<C extends StorageContext> {
  encrypt(ctx: C, cls: 'A' | 'B', plaintext: Buffer): Promise<Buffer>;
  decrypt(ctx: C, cls: 'A' | 'B', ciphertext: Buffer): Promise<Buffer>;
}

/** Magic-byte verification of the declared type on plaintext (§11.3 MIME validation). */
export interface ContentSniffer {
  matches(declaredType: string, head: Uint8Array): boolean;
}

/** Tenant `storage_gb` limit in bytes from the entitlement service (API-047 quota); null = unlimited. */
export interface StorageQuotaPolicy {
  limitBytes(tenantId: string): Promise<number | null>;
}

/** What the authorization hook sees about an object (API-050/051, `StorageFacade.authorize`). */
export interface ObjectAccessTarget {
  readonly objectId: string;
  readonly purpose: string;
  readonly objectClass: 'A' | 'B' | 'PUBLIC';
  readonly ownerRefType: string | null;
  readonly ownerRefId: string | null;
  readonly createdBy: string;
  readonly requiredPermission: string;
}

/**
 * Download authorization hook. The owning module / AuthorizationFacade decides: purpose
 * `required_permission`, Class A/B `data.class_x.read` or owner-self (API-051). Fail closed: any thrown
 * error denies.
 */
export interface ObjectAccessAuthorizer<C extends StorageContext> {
  canRead(ctx: C, target: ObjectAccessTarget): Promise<boolean>;
}

/** EVT-022 INFECTED → security alert (SO-04, §11.3 Quarantine). */
export interface StorageAlertSink {
  infected(alert: {
    tenantId: string;
    objectId: string;
    purpose: string;
    signature: string;
  }): void | Promise<void>;
}
