// Ports of the audit module (R0 LLD §5.4.5, §13.4).
import type { TenantContext } from '@ems/kernel';

/** Raw-SQL surface of the caller's TenantTx (Prisma interactive transaction client, §5.4.1). */
export interface AuditTx {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<number>;
}

export type AuditTenantTx = <T>(ctx: TenantContext, fn: (tx: AuditTx) => Promise<T>) => Promise<T>;

/**
 * `before_hash` / `after_hash` = HMAC-SHA256(AUDIT-B key, JCS(state)) (§5.4.5 [LLD-DECISION]): keyed so
 * low-entropy states cannot be brute-forced; the values stay in the owning module. Production binds this
 * to the tenant's AUDIT-B key (KMS HMAC key created by provisioning step PV-02, S05); tests inject a
 * keyed test hasher.
 */
export interface StateHasher {
  hash(tenantId: string, state: unknown): Promise<Buffer>;
}

/** `client_ip_enc`: ESDK under the tenant KEK-B (Class B, retained with the chain). */
export interface ClientIpCipher {
  encrypt(tenantId: string, plaintext: Uint8Array): Promise<Buffer>;
}

/** Reverse of `ClientIpCipher` for API-045 (`audit.event.read_ip` holders only). */
export interface ClientIpReader {
  decrypt(tenantId: string, ciphertext: Buffer): Promise<Buffer>;
}

/** The minimal pg-style client of the platform chain (a `control_rw` transaction). */
export interface PlatformTx {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): PromiseLike<{ rows: R[] }>;
}

/** Opens a `control_rw` transaction around `fn` (commit on resolve, rollback on throw). */
export type PlatformTxRunner = <T>(fn: (tx: PlatformTx) => Promise<T>) => Promise<T>;

/** JOB-008 export file encryption: ESDK under the tenant KEK-B (production: `KekBExportCipher`, @ems/crypto). */
export interface ExportCipher {
  encrypt(tenantId: string, plaintext: Uint8Array): Promise<Buffer>;
  decrypt(tenantId: string, ciphertext: Buffer): Promise<Buffer>;
}

/**
 * The tenant's WORM bucket (Object Lock). `put` is write-once: an existing key answers `EXISTS` and is
 * never overwritten. Production binds this to `IStorageProvider` for the `WORM` bucket role.
 */
export interface WormObjectStore {
  readonly providerId: string;
  put(
    key: string,
    body: Uint8Array,
    opts: {
      sha256: Uint8Array;
      contentType: string;
      retention: { mode: 'COMPLIANCE' | 'GOVERNANCE'; retainUntil: Date };
    },
  ): Promise<'CREATED' | 'EXISTS'>;
  get(key: string): Promise<Buffer>;
}
