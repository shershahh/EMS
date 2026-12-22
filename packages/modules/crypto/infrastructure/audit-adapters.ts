// Production adapters for the @ems/audit ports (R0 LLD §5.4.5, CONF-R0-12). They implement the audit
// module's `StateHasher` and `ClientIpCipher` structurally, so @ems/crypto does not import @ems/audit
// (dependency direction: audit ports ← adapters wired in the composition root).
//   AUDIT-B:  before_hash / after_hash = HMAC-SHA256(AUDIT-B key, JCS(state))
//   KEK-B:    client_ip_enc = ESDK message under the tenant KEK-B (Class B, retained with the chain)
import { jcs } from '../domain/jcs.js';
import type { CryptoFieldFacade } from '../application/crypto-service.js';
import { systemCryptoContext, type TenantSecretKeys } from '../application/tenant-secrets.js';

export class AuditBStateHasher {
  constructor(private readonly secrets: TenantSecretKeys) {}
  // async: a non-JSON state must surface as a rejected promise (port contract), never a sync throw.
  async hash(tenantId: string, state: unknown): Promise<Buffer> {
    return await this.secrets.hmac(tenantId, 'AUDIT_B', Buffer.from(jcs(state), 'utf8'));
  }
}

/** Purpose of the encrypted client IP column (`<table.column>` grammar, §5.4.9). */
export const CLIENT_IP_PURPOSE = 'audit_events.client_ip_enc';

export class KekBClientIpCipher {
  constructor(private readonly crypto: CryptoFieldFacade) {}
  encrypt(tenantId: string, plaintext: Uint8Array): Promise<Buffer> {
    return this.crypto.encryptField(
      systemCryptoContext(tenantId, 'audit'),
      'B',
      CLIENT_IP_PURPOSE,
      Buffer.from(plaintext),
    );
  }
  /** API-045: reverse of `encrypt` (same context and purpose); the caller gates on `audit.event.read_ip`. */
  decrypt(tenantId: string, ciphertext: Buffer): Promise<Buffer> {
    return this.crypto.decryptField(
      systemCryptoContext(tenantId, 'audit'),
      'B',
      CLIENT_IP_PURPOSE,
      ciphertext,
    );
  }
}

/** Purpose of the audit export object (`<table.column>` grammar, §5.4.9). */
export const AUDIT_EXPORT_PURPOSE = 'audit_exports.object_key';

/** JOB-008: export files are ESDK messages under the tenant KEK-B (§5.4.5, §13.4). */
export class KekBExportCipher {
  constructor(private readonly crypto: CryptoFieldFacade) {}
  encrypt(tenantId: string, plaintext: Uint8Array): Promise<Buffer> {
    return this.crypto.encryptField(
      systemCryptoContext(tenantId, 'audit-export'),
      'B',
      AUDIT_EXPORT_PURPOSE,
      Buffer.from(plaintext),
    );
  }
  decrypt(tenantId: string, ciphertext: Buffer): Promise<Buffer> {
    return this.crypto.decryptField(
      systemCryptoContext(tenantId, 'audit-export'),
      'B',
      AUDIT_EXPORT_PURPOSE,
      ciphertext,
    );
  }
}

/** `control.provisioning_jobs.admin_email_enc` (Class C platform key, cleared at COMPLETE; §5.2.2, DB-019). */
export const ADMIN_EMAIL_PURPOSE = 'provisioning_jobs.admin_email_enc';

export class ClassCAdminEmailVault {
  constructor(private readonly crypto: CryptoFieldFacade) {}
  async seal(tenantId: string, email: string): Promise<Buffer> {
    return this.crypto.encryptField(
      systemCryptoContext(tenantId, 'provisioning'),
      'C',
      ADMIN_EMAIL_PURPOSE,
      Buffer.from(email, 'utf8'),
    );
  }
  async open(tenantId: string, sealed: Buffer): Promise<string> {
    const p = await this.crypto.decryptField(
      systemCryptoContext(tenantId, 'provisioning'),
      'C',
      ADMIN_EMAIL_PURPOSE,
      sealed,
    );
    try {
      return p.toString('utf8');
    } finally {
      p.fill(0);
    }
  }
}
