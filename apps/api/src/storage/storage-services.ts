// Storage service wiring for the API process (R0 LLD §5.4.10, §11.3). Service construction only: the
// controllers API-047..052, their authorization (purpose `required_permission`, entitlement guard,
// idempotency interceptor) and the Problem+JSON mapping of `UploadError` come in wave 2.
// Requires `@ems/storage` in apps/api/package.json (not yet a dependency; integrator installs).
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';

import {
  AccessService,
  LifecycleService,
  UploadError,
  UploadService,
  getStorageObject,
  probeProviders,
  type ObjectAccessAuthorizer,
  type ProbeProviderCatalog,
  type ProbeResultStore,
  type ProbeResult,
  type StorageCredentialResolver,
  type ObjectCipher,
  type StorageAudit,
  type StorageEventOutbox,
  type StorageJobEnqueuer,
  type StorageQuotaPolicy,
  type StorageRouterService,
  type StorageTenantTx,
} from '@ems/storage';
import { uuidv7, type TenantContext } from '@ems/kernel';

export interface ApiStorageDeps {
  /** The kernel `tenantTx` (request-scoped contexts come from the tenant pipeline). */
  readonly tenantTx: StorageTenantTx<TenantContext>;
  readonly router: Pick<StorageRouterService, 'forTenant'>;
  /** `OutboxFacade` from `@ems/eventing`. */
  readonly outbox: StorageEventOutbox;
  /** `AuditFacade` from `@ems/audit`. */
  readonly audit: StorageAudit<TenantContext>;
  /** `EnqueueService` from `@ems/kernel` (JOB-025 enqueue on delete). */
  readonly enqueue: StorageJobEnqueuer;
  /** `FieldCryptoObjectCipher` over the crypto facade. */
  readonly cipher: ObjectCipher<TenantContext>;
  /** Entitlement `storage_gb` limit lookup. */
  readonly quota: StorageQuotaPolicy;
  /** Download authorization hook (AuthorizationFacade + owning-module read permission). */
  readonly authorizer: ObjectAccessAuthorizer<TenantContext>;
}

export interface ApiStorageServices {
  readonly content: ContentUploadService;
  readonly uploads: UploadService<TenantContext>;
  readonly access: AccessService<TenantContext>;
  readonly lifecycle: LifecycleService<TenantContext>;
}

/** Purpose facts the HTTP layer needs before a service call (permission, entitlement module). */
export interface PurposeFacts {
  readonly ownerModule: string;
  readonly requiredPermission: string;
}

/** Reads `ref.upload_purposes` through the tenant transaction (the table is global reference data). */
export async function lookupPurpose(
  tenantTx: StorageTenantTx<TenantContext>,
  ctx: TenantContext,
  code: string,
): Promise<PurposeFacts | null> {
  const rows = await tenantTx(
    ctx,
    async (tx) =>
      tx.$queryRaw<
        { owner_module: string; required_permission: string }[]
      >`SELECT owner_module, required_permission FROM ref.upload_purposes WHERE code = ${code}`,
  );
  const r = rows[0];
  return r ? { ownerModule: r.owner_module, requiredPermission: r.required_permission } : null;
}

/** Narrow view of `AuthorizationFacade.check` the storage HTTP layer needs (tenant-wide check). */
export interface PermissionChecker {
  has(ctx: TenantContext, permission: string): Promise<boolean>;
}

/**
 * Download authorization hook (API-050/051, `StorageFacade.authorize`): the purpose `required_permission` is
 * mandatory; Class A/B additionally needs `data.class_a.read` / `data.class_b.read` unless the caller created
 * the object (owner-self). Fail closed: a checker error denies (AccessService also catches).
 * [CONF-IMPL candidate] "owner-self" is evaluated as `created_by = actor`; the owner module's own record link
 * (owner_ref) is not resolved to a person in R0.
 */
export function createObjectAccessAuthorizer(
  checker: PermissionChecker,
): ObjectAccessAuthorizer<TenantContext> {
  return {
    async canRead(ctx, t) {
      if (t.requiredPermission === '' || !(await checker.has(ctx, t.requiredPermission)))
        return false;
      if (t.objectClass === 'PUBLIC' || t.createdBy === ctx.actor.id) return true;
      return checker.has(ctx, t.objectClass === 'A' ? 'data.class_a.read' : 'data.class_b.read');
    },
  };
}

export interface ContentUploadDeps {
  readonly tenantTx: StorageTenantTx<TenantContext>;
  readonly router: Pick<StorageRouterService, 'forTenant'>;
  readonly cipher: ObjectCipher<TenantContext>;
}

/**
 * API-048 body: reads the request stream bounded to `declared + 1` bytes, requires exactly the declared
 * length, encrypts (Class A/B) and writes the ciphertext to the quarantine key (overwrites until complete).
 * The cipher port is whole-buffer (no streaming ESDK in R0), so memory is bounded by the purpose `max_bytes`.
 */
export class ContentUploadService {
  constructor(private readonly d: ContentUploadDeps) {}

  async put(
    ctx: TenantContext,
    objectId: string,
    body: Readable,
    meta: { contentLength: number | undefined; contentType: string | undefined },
  ): Promise<void> {
    const row = await this.d.tenantTx(ctx, (tx) => getStorageObject(tx, objectId));
    if (!row || row.createdBy !== ctx.actor.id)
      throw new UploadError('NOT_FOUND_OBJECT', 'object not found');
    if (row.status !== 'PENDING_UPLOAD')
      throw new UploadError('CONFLICT_STATE', `object is ${row.status}`);
    if (row.class === 'PUBLIC')
      throw new UploadError(
        'CONFLICT_STATE',
        'public objects upload directly to the presigned URL',
      );
    if (row.quarantineKey === null) throw new UploadError('CONFLICT_STATE', 'no quarantine key');
    if (meta.contentLength !== row.size)
      throw new UploadError('VALIDATION_FAILED', 'Content-Length must equal the declared size');
    const declaredType = (meta.contentType ?? '').split(';')[0]!.trim().toLowerCase();
    if (declaredType !== row.contentType.toLowerCase())
      throw new UploadError('VALIDATION_FAILED', 'Content-Type must equal the declared type');

    const plaintext = await readExactly(body, row.size);
    const cls = row.class;
    const ciphertext = await this.d.cipher.encrypt(ctx, cls, plaintext);
    const route = await this.d.router.forTenant(ctx.tenantId);
    await route.primary.putObject(row.quarantineKey, ciphertext, {
      sha256: createHash('sha256').update(ciphertext).digest(),
      contentType: 'application/octet-stream',
      contentLength: ciphertext.length,
      metadata: {},
    });
  }
}

/** Reads at most `size + 1` bytes; anything other than exactly `size` bytes is rejected. */
export async function readExactly(body: Readable, size: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += b.length;
    if (total > size) {
      body.destroy();
      throw new UploadError('VALIDATION_FAILED', 'body is longer than the declared size');
    }
    chunks.push(b);
  }
  if (total !== size) throw new UploadError('VALIDATION_FAILED', 'body is shorter than declared');
  return Buffer.concat(chunks, total);
}

/** API-064/065 over the probe runner; `catalog` lists ACTIVE providers only. */
export interface StorageProviderAdminDeps {
  readonly catalog: ProbeProviderCatalog;
  readonly credentials: StorageCredentialResolver;
  readonly store: ProbeResultStore;
  /** Platform audit of the probe write (§6.5), bound by the integrator. */
  readonly onProbed?: (r: ProbeResult) => void | Promise<void>;
}

/** `StorageProviderDto` ([CONF-IMPL candidate]: the LLD names the DTO, no fields; secrets never included). */
export interface StorageProviderDto {
  id: string;
  kind: string;
  region: string;
  indiaRegion: boolean;
  status: string;
  probeStatus: string;
  wormCapable: boolean;
  capabilities: Record<string, boolean | undefined>;
}

export class StorageProviderAdminService {
  constructor(private readonly d: StorageProviderAdminDeps) {}

  async list(): Promise<StorageProviderDto[]> {
    return (await this.d.catalog.listActive()).map((p) => ({
      id: p.id,
      kind: p.kind,
      region: p.region,
      indiaRegion: p.indiaRegion,
      status: p.status,
      probeStatus: p.probeStatus,
      wormCapable: p.wormCapable,
      capabilities: { ...p.capabilities },
    }));
  }

  /** Runs the capability probe for one provider; `null` when the id is not an ACTIVE provider. */
  async probe(id: string): Promise<ProbeResult | null> {
    const results = await probeProviders(
      {
        catalog: this.d.catalog,
        credentials: this.d.credentials,
        store: this.d.store,
        ...(this.d.onProbed ? { onProbed: this.d.onProbed } : {}),
      },
      id,
    );
    return results[0] ?? null;
  }
}

export function buildStorageServices(d: ApiStorageDeps): ApiStorageServices {
  return {
    content: new ContentUploadService({ tenantTx: d.tenantTx, router: d.router, cipher: d.cipher }),
    uploads: new UploadService<TenantContext>({
      tenantTx: d.tenantTx,
      router: d.router,
      outbox: d.outbox,
      audit: d.audit,
      quota: d.quota,
      newId: uuidv7,
    }),
    access: new AccessService<TenantContext>({
      tenantTx: d.tenantTx,
      router: d.router,
      cipher: d.cipher,
      authorizer: d.authorizer,
      audit: d.audit,
    }),
    lifecycle: new LifecycleService<TenantContext>({
      tenantTx: d.tenantTx,
      router: d.router,
      audit: d.audit,
      enqueue: d.enqueue,
    }),
  };
}
