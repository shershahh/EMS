// persons / person_pii — R0 LLD §5.4.2 (LLD-R0-DB-021/022, ADR-006). Encryption and HMAC run OUTSIDE any TenantTx
// (no external I/O in a transaction, §5.4.1): `prepare*` computes ciphertext and blind indexes first, the
// `insert*` / `upsert*` functions then run inside the caller's short TenantTx. Plaintext never reaches SQL.
import { uuidv7, type TenantContext } from '@ems/kernel';

import { normalizeEmail, type Locale } from '../domain/user-account.js';
import type { BlindIndexer, FieldCrypto, IdentityTx } from '../ports/index.js';

/** [SPECIFIED] persons.display_name context purpose (DDL comment). */
export const PURPOSE_DISPLAY_NAME = 'persons.display_name';
/** [DERIVED] value_enc column purpose: `<table.column>` (§5.4.9 encryption-context grammar). */
export const PURPOSE_PII_VALUE = 'person_pii.value_enc';

export const PII_FIELDS = ['email', 'phone'] as const;
export type PiiField = (typeof PII_FIELDS)[number];
/** [DERIVED, CONF-IMPL candidate] DB-022 lists R0 fields email and phone as "Class A or B per field_key"; both A. */
export const PII_CLASS: Readonly<Record<PiiField, 'A'>> = { email: 'A', phone: 'A' };

export interface PreparedPii {
  readonly fieldKey: PiiField;
  readonly dataClass: 'A';
  readonly valueEnc: Buffer;
  readonly bidx: Buffer | null;
  readonly keyVersion: number | null;
  readonly last4: string | null;
}

export interface PreparedPerson {
  readonly personId: string;
  readonly locale: Locale;
  readonly displayNameEnc: Buffer;
  readonly pii: readonly PreparedPii[];
  /** HMAC-A index of the normalised login e-mail (user_accounts.login_email_bidx). */
  readonly emailBidx: Buffer;
  readonly emailKeyVersion: number;
}

export interface PersonStoreDeps {
  readonly crypto: FieldCrypto;
  readonly blind: BlindIndexer;
  readonly newId?: () => string;
}

export class PersonStore {
  private readonly newId: () => string;
  constructor(private readonly deps: PersonStoreDeps) {
    this.newId = deps.newId ?? uuidv7;
  }

  async emailIndex(tenantId: string, email: string) {
    return this.deps.blind.index(tenantId, 'email', normalizeEmail(email));
  }

  async prepare(
    ctx: TenantContext,
    p: { displayName: string; email: string; phone?: string | undefined; locale: Locale },
  ): Promise<PreparedPerson> {
    const { crypto, blind } = this.deps;
    const personId = this.newId();
    const displayNameEnc = await crypto.encryptField(
      ctx,
      'A',
      PURPOSE_DISPLAY_NAME,
      Buffer.from(p.displayName, 'utf8'),
    );
    const email = normalizeEmail(p.email);
    const emailIdx = await blind.index(ctx.tenantId, 'email', email);
    const pii: PreparedPii[] = [
      {
        fieldKey: 'email',
        dataClass: 'A',
        valueEnc: await crypto.encryptField(
          ctx,
          'A',
          PURPOSE_PII_VALUE,
          Buffer.from(email, 'utf8'),
        ),
        bidx: emailIdx.bidx,
        keyVersion: emailIdx.keyVersion,
        last4: null,
      },
    ];
    if (p.phone !== undefined) {
      const phoneIdx = await blind.index(ctx.tenantId, 'phone', p.phone);
      pii.push({
        fieldKey: 'phone',
        dataClass: 'A',
        valueEnc: await crypto.encryptField(
          ctx,
          'A',
          PURPOSE_PII_VALUE,
          Buffer.from(p.phone, 'utf8'),
        ),
        bidx: phoneIdx.bidx,
        keyVersion: phoneIdx.keyVersion,
        last4: /^[0-9A-Za-z]{4}$/.test(p.phone.slice(-4)) ? p.phone.slice(-4) : null,
      });
    }
    return {
      personId,
      locale: p.locale,
      displayNameEnc,
      pii,
      emailBidx: emailIdx.bidx,
      emailKeyVersion: emailIdx.keyVersion,
    };
  }

  async insert(tx: IdentityTx, tenantId: string, p: PreparedPerson): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO app.persons (tenant_id, id, display_name_enc, locale)
      VALUES (${tenantId}::uuid, ${p.personId}::uuid, ${p.displayNameEnc}, ${p.locale})`;
    for (const f of p.pii) await this.upsertPii(tx, tenantId, p.personId, f);
  }

  async upsertPii(
    tx: IdentityTx,
    tenantId: string,
    personId: string,
    f: PreparedPii,
  ): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO app.person_pii (tenant_id, person_id, field_key, data_class, value_enc, value_bidx, bidx_key_version, value_last4)
      VALUES (${tenantId}::uuid, ${personId}::uuid, ${f.fieldKey}, ${f.dataClass}, ${f.valueEnc}, ${f.bidx}, ${f.keyVersion}::smallint, ${f.last4})
      ON CONFLICT (tenant_id, person_id, field_key)
      DO UPDATE SET value_enc = EXCLUDED.value_enc, value_bidx = EXCLUDED.value_bidx,
                    bidx_key_version = EXCLUDED.bidx_key_version, value_last4 = EXCLUDED.value_last4,
                    data_class = EXCLUDED.data_class, updated_at = now(), version = app.person_pii.version + 1`;
  }

  async updateDisplayName(
    tx: IdentityTx,
    tenantId: string,
    personId: string,
    displayNameEnc: Buffer,
  ): Promise<void> {
    await tx.$executeRaw`
      UPDATE app.persons SET display_name_enc = ${displayNameEnc}, updated_at = now(), version = version + 1
       WHERE tenant_id = ${tenantId}::uuid AND id = ${personId}::uuid`;
  }

  async encryptDisplayName(ctx: TenantContext, displayName: string): Promise<Buffer> {
    return this.deps.crypto.encryptField(
      ctx,
      'A',
      PURPOSE_DISPLAY_NAME,
      Buffer.from(displayName, 'utf8'),
    );
  }

  async prepareEmail(ctx: TenantContext, email: string): Promise<PreparedPii> {
    const n = normalizeEmail(email);
    const idx = await this.deps.blind.index(ctx.tenantId, 'email', n);
    return {
      fieldKey: 'email',
      dataClass: 'A',
      valueEnc: await this.deps.crypto.encryptField(
        ctx,
        'A',
        PURPOSE_PII_VALUE,
        Buffer.from(n, 'utf8'),
      ),
      bidx: idx.bidx,
      keyVersion: idx.keyVersion,
      last4: null,
    };
  }

  /** Decrypts display name and e-mail rows loaded by the caller inside its TenantTx. Called outside the TX. */
  async decrypt(
    ctx: TenantContext,
    row: { displayNameEnc: Buffer; emailEnc: Buffer | null },
    wantEmail: boolean,
  ): Promise<{ displayName: string; email: string | null }> {
    const displayName = (
      await this.deps.crypto.decryptField(ctx, 'A', PURPOSE_DISPLAY_NAME, row.displayNameEnc)
    ).toString('utf8');
    let email: string | null = null;
    if (wantEmail && row.emailEnc)
      email = (
        await this.deps.crypto.decryptField(ctx, 'A', PURPOSE_PII_VALUE, row.emailEnc)
      ).toString('utf8');
    return { displayName, email };
  }
}
