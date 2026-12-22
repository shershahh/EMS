// HMAC-A blind-index adapter (R0 LLD §5.4.2 "email uniqueness per tenant via HMAC-A blind index", §5.4.9).
// Structurally satisfies identity's `BlindIndexer` port (no import of the identity package: crypto sits below it).
//
// MAC input = length-framed `field` + `normalized` (UInt32BE length prefix per part), so an e-mail index can
// never equal a phone index and no (field, value) pair collides with another by concatenation.
// [CONF-IMPL candidate] the LLD names HMAC-A but not the field-binding framing; this is the smallest derived
// choice. The key version returned is the version of the secret that produced the MAC (`hmacWithVersion`).
import type { TenantSecretKeys } from '../application/tenant-secrets.js';

const frame = (s: string): Buffer => {
  const body = Buffer.from(s, 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  return Buffer.concat([len, body]);
};

export class TenantSecretBlindIndexer {
  constructor(private readonly secrets: Pick<TenantSecretKeys, 'hmacWithVersion'>) {}

  async index(
    tenantId: string,
    field: string,
    normalized: string,
  ): Promise<{ readonly bidx: Buffer; readonly keyVersion: number }> {
    const { mac, keyVersion } = await this.secrets.hmacWithVersion(
      tenantId,
      'HMAC_A',
      Buffer.concat([frame(field), frame(normalized)]),
    );
    return { bidx: mac, keyVersion };
  }
}
