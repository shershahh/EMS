// ObjectCipher over the crypto facade (`CryptoService.encryptField` / `decryptField`, R0 LLD §5.4.9).
// Context purpose is the literal `object` (R0 LLD §5.4.9 purpose grammar). The facade binds
// `{tenant, class, purpose}` only; §11.3 additionally names `objectId` in the encryption context, which the
// frozen facade does not accept [CONF-IMPL-R0-26: not invented here; ciphertext is still bound to the tenant
// and class, and the row lookup is tenant-scoped by RLS].
import type { DataClassLike, FieldCrypto } from './field-crypto.js';
import type { ObjectCipher, StorageContext } from '../ports/upload.js';

export class FieldCryptoObjectCipher<C extends StorageContext> implements ObjectCipher<C> {
  constructor(private readonly crypto: FieldCrypto<C>) {}

  encrypt(ctx: C, cls: Extract<DataClassLike, 'A' | 'B'>, plaintext: Buffer): Promise<Buffer> {
    return this.crypto.encryptField(ctx, cls, 'object', plaintext);
  }

  decrypt(ctx: C, cls: Extract<DataClassLike, 'A' | 'B'>, ciphertext: Buffer): Promise<Buffer> {
    return this.crypto.decryptField(ctx, cls, 'object', ciphertext);
  }
}
