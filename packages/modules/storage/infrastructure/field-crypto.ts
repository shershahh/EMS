// Structural view of the crypto module's `CryptoFieldFacade` (`@ems/crypto`), so the storage module need
// not depend on the crypto package: `CryptoService` satisfies it with `C = TenantContext`.
import type { StorageContext } from '../ports/upload.js';

export type DataClassLike = 'A' | 'B' | 'C';

export interface FieldCrypto<C extends StorageContext> {
  encryptField(ctx: C, cls: DataClassLike, purpose: string, plaintext: Buffer): Promise<Buffer>;
  decryptField(ctx: C, cls: DataClassLike, purpose: string, ciphertext: Buffer): Promise<Buffer>;
}
