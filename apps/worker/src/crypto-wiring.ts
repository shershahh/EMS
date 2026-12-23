// Production wiring of the S05 crypto adapters and the S10 storage router for the worker. Nothing here
// talks to a vendor at construction time: KMS is called lazily on first use (IAM role credentials in AWS,
// LocalStack endpoint locally), keys are read through platform_ro, and the storage credentials come from a
// secret-store-injected JSON document (D-3 / OPEN-R0-03: no vendor SDK is assumed).
import { KMS } from '@aws-sdk/client-kms';
import { AuditFacade, type AuditTenantTx } from '@ems/audit';
import {
  NotConfiguredIdentityProvisioning,
  PgTenantSeeder,
  ProvisioningService,
  type IdentityProvisioning,
  type ControlTxRunner,
} from '@ems/control-plane';
import {
  AuditBStateHasher,
  ClassCAdminEmailVault,
  KmsKeyProvisioner,
  CryptoService,
  KekBClientIpCipher,
  KekBExportCipher,
  KmsClassCKeyResolver,
  PlatformRoTenantKeySource,
  PlatformRoWrappedKeySource,
  TenantSecretKeys,
  kmsClientProvider,
  type KmsRequestTally,
} from '@ems/crypto';
import {
  PlatformRoStorageConfigSource,
  StorageRouterService,
  s3ProviderFactory,
  type StorageCredentialResolver,
  type StorageCredentials,
} from '@ems/storage';
import type pg from 'pg';
import { z } from 'zod';

import type { WorkerConfig } from './config.js';
import { wormStoreFromProvider, type AuditExportWiring } from './jobs/export-jobs.js';

const credentialsDoc = z.record(
  z.string(),
  z.object({
    accessKeyId: z.string().min(1),
    secretAccessKey: z.string().min(1),
    sessionToken: z.string().min(1).optional(),
  }),
);

/** `credentials_ref` → access keys, from the secret-store-injected JSON `{ "<ref>": {accessKeyId, secretAccessKey} }`. */
export class JsonStorageCredentialResolver implements StorageCredentialResolver {
  private readonly docs: Record<string, StorageCredentials>;
  constructor(
    json: string | undefined,
    /** Dev fallback for every ref (LocalStack/MinIO); ignored when a secret-store document names the ref. */
    private readonly localFallback?: StorageCredentials,
  ) {
    if (json === undefined) {
      this.docs = {};
      return;
    }
    const parsed = credentialsDoc.safeParse(JSON.parse(json));
    if (!parsed.success)
      throw new Error(
        'STORAGE_CREDENTIALS_JSON does not match { ref: {accessKeyId, secretAccessKey} }',
      );
    this.docs = parsed.data as Record<string, StorageCredentials>;
  }
  resolve(ref: string): Promise<StorageCredentials> {
    const c = this.docs[ref] ?? this.localFallback;
    // Names the ref, never a secret.
    return c
      ? Promise.resolve(c)
      : Promise.reject(new Error(`no storage credentials for ref ${ref}`));
  }
}

export interface CryptoWiring {
  /** JOB-016 saga; PV-05/06 use `idp` (default: fail-closed NotConfigured until the S07 adapter, OPEN-R0-02). */
  readonly provisioning: (a: {
    tx: ControlTxRunner;
    tenantTx: never;
    idp?: IdentityProvisioning;
  }) => ProvisioningService;
  readonly audit: (tenantTx: AuditTenantTx) => AuditFacade;
  readonly auditExport: AuditExportWiring | undefined;
  /** The process-wide crypto facade and tenant secrets (HMAC-A blind index, notification/storage fields). */
  readonly crypto: CryptoService;
  /** Region -> KMS client (counted by the optional tally); JOB-019 inventory reads through it. */
  readonly kmsClient: (region: string) => KMS;
  readonly secrets: TenantSecretKeys;
  /** Storage credentials (secret-store JSON, then the local fallback). */
  readonly storageCredentials: StorageCredentialResolver;
}

export function buildCryptoWiring(
  config: WorkerConfig,
  platformRo: pg.Pool,
  tally?: KmsRequestTally,
): CryptoWiring {
  const provider = kmsClientProvider({
    ...(tally ? { tally } : {}),
    region: config.KMS_REGION,
    ...(config.KMS_ENDPOINT ? { endpoint: config.KMS_ENDPOINT } : {}),
  });
  const crypto = new CryptoService({
    keys: new PlatformRoTenantKeySource(platformRo),
    classC: new KmsClassCKeyResolver(provider(config.KMS_REGION), config.EMS_ENV),
    kms: provider,
  });
  const secrets = new TenantSecretKeys({
    crypto,
    source: new PlatformRoWrappedKeySource(platformRo),
  });
  const storageCredentials = new JsonStorageCredentialResolver(
    config.STORAGE_CREDENTIALS_JSON,
    config.STORAGE_LOCAL_ACCESS_KEY_ID !== undefined &&
      config.STORAGE_LOCAL_SECRET_ACCESS_KEY !== undefined
      ? {
          accessKeyId: config.STORAGE_LOCAL_ACCESS_KEY_ID,
          secretAccessKey: config.STORAGE_LOCAL_SECRET_ACCESS_KEY,
        }
      : undefined,
  );
  let auditExport: AuditExportWiring | undefined;
  if (config.AUDIT_EXPORT_ENABLED) {
    const router = new StorageRouterService(
      new PlatformRoStorageConfigSource(platformRo),
      storageCredentials,
      s3ProviderFactory,
    );
    auditExport = {
      cipher: new KekBExportCipher(crypto),
      storeFor: async (tenantId) =>
        wormStoreFromProvider(await (await router.forTenant(tenantId)).worm()),
      wormMode: config.AUDIT_EXPORT_WORM_MODE,
    };
  }
  const kms = new KMS({
    region: config.KMS_REGION,
    ...(config.KMS_ENDPOINT ? { endpoint: config.KMS_ENDPOINT } : {}),
  });
  return {
    provisioning: ({ tx, tenantTx, idp }) =>
      new ProvisioningService({
        tx,
        keys: new KmsKeyProvisioner(kms, config.EMS_ENV),
        secrets,
        seeder: new PgTenantSeeder(tenantTx),
        idp: idp ?? new NotConfiguredIdentityProvisioning(),
        vault: new ClassCAdminEmailVault(crypto),
      }),
    audit: (tenantTx) =>
      new AuditFacade({
        stateHasher: new AuditBStateHasher(secrets),
        ipCipher: new KekBClientIpCipher(crypto),
        tenantTx,
      }),
    auditExport,
    kmsClient: provider as never,
    crypto,
    secrets,
    storageCredentials,
  };
}
