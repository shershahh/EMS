// @ems/crypto public surface (R0 LLD §4.4: other modules import only through `public`).
// S05-C1: encryptField / decryptField / scheduleClassShred of the frozen §20 CryptoFacade, the AWS KMS
// adapter and the platform_ro key inventory. NOT here: CryptoFacade.blindIndex (normalize() is not
// specified), provisioning steps PV-01/PV-02, JOB-018/019, API-066 — see S05_CRYPTO_ELIGIBILITY.md.
export * from '../domain/encryption-context.js';
export type * from '../ports/index.js';
export {
  ALGORITHM_SUITE,
  CryptoError,
  CryptoService,
  DEFAULT_CACHE_CAPACITY,
  DEK_CACHE_LIMITS,
  type DekCacheLimits,
  KEY_ROW_CACHE_MS,
  type CryptoErrorReason,
  type CryptoFieldFacade,
  type CryptoServiceOptions,
} from '../application/crypto-service.js';
export * from '../application/kms-telemetry.js';
export * from '../infrastructure/kms-telemetry.js';
export {
  KmsRequestTally,
  KMS_MAX_ATTEMPTS,
  KMS_REQUESTS_TOTAL,
  KMS_THROTTLED_TOTAL,
  KmsClassCKeyResolver,
  classCAlias,
  isKmsThrottle,
  isKmsUnavailable,
  kmsClientProvider,
  type KmsClientOptions,
} from '../infrastructure/kms-aws.js';
export { PlatformRoTenantKeySource } from '../infrastructure/platform-ro-tenant-key-source.js';
// S05-C2 (CONF-IMPL-R0-15): tenant secrets (HMAC-A/B, AUDIT-B), JCS, and the audit-port adapters.
export * from '../domain/jcs.js';
export * from '../application/tenant-secrets.js';
export * from '../infrastructure/audit-adapters.js';
export { PlatformRoWrappedKeySource } from '../infrastructure/platform-ro-wrapped-key-source.js';
export * from '../infrastructure/kms-provisioner.js';
export { TenantSecretBlindIndexer } from '../infrastructure/hmac-blind-indexer.js';
