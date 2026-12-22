// SQL for app.user_accounts (+ persons / person_pii joins). Used inside the caller's TenantTx only; every
// statement filters by tenant explicitly in addition to RLS (defence in depth, §6.3).
import { ProblemError } from '@ems/kernel';

import type { UserSource, UserStatus } from '../domain/user-account.js';
import type { IdentityTx } from '../ports/index.js';

export interface UserRow {
  readonly id: string;
  readonly personId: string | null;
  readonly idpSubject: string | null;
  readonly status: UserStatus;
  readonly source: UserSource;
  readonly scimExternalId: string | null;
  readonly lastLoginAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly version: number;
  readonly locale: 'en' | 'hi' | null;
  readonly displayNameEnc: Buffer | null;
  readonly emailEnc: Buffer | null;
}

interface RawUser {
  id: string;
  person_id: string | null;
  idp_subject: string | null;
  status: UserStatus;
  source: UserSource;
  scim_external_id: string | null;
  last_login_at: Date | null;
  created_at: Date;
  updated_at: Date;
  version: number;
  locale: 'en' | 'hi' | null;
  display_name_enc: Uint8Array | null;
  email_enc: Uint8Array | null;
}

const toRow = (r: RawUser): UserRow => ({
  id: r.id,
  personId: r.person_id,
  idpSubject: r.idp_subject,
  status: r.status,
  source: r.source,
  scimExternalId: r.scim_external_id,
  lastLoginAt: r.last_login_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  version: Number(r.version),
  locale: r.locale,
  displayNameEnc: r.display_name_enc ? Buffer.from(r.display_name_enc) : null,
  emailEnc: r.email_enc ? Buffer.from(r.email_enc) : null,
});

/** The column list and joins shared by every user read. */
export interface UserFilter {
  readonly id?: string;
  readonly subject?: string;
  readonly emailBidx?: Buffer;
  readonly scimExternalId?: string;
  readonly status?: UserStatus;
  readonly afterId?: string;
  readonly offset?: number;
  readonly limit: number;
  /** `FOR UPDATE OF u` (row lock before a state change, §8.1). */
  readonly lock?: boolean;
}

export async function selectUsers(
  tx: IdentityTx,
  tenantId: string,
  f: UserFilter,
): Promise<UserRow[]> {
  const id = f.id ?? null;
  const subject = f.subject ?? null;
  const bidx = f.emailBidx ?? null;
  const ext = f.scimExternalId ?? null;
  const status = f.status ?? null;
  const after = f.afterId ?? null;
  const offset = f.offset ?? 0;
  const base = async (lock: boolean) =>
    lock
      ? tx.$queryRaw<RawUser[]>`
        SELECT u.id, u.person_id, u.idp_subject, u.status, u.source, u.scim_external_id, u.last_login_at,
               u.created_at, u.updated_at, u.version, p.locale, p.display_name_enc, e.value_enc AS email_enc
          FROM app.user_accounts u
          LEFT JOIN app.persons p ON p.tenant_id = u.tenant_id AND p.id = u.person_id
          LEFT JOIN app.person_pii e ON e.tenant_id = u.tenant_id AND e.person_id = u.person_id AND e.field_key = 'email'
         WHERE u.tenant_id = ${tenantId}::uuid
           AND (${id}::uuid IS NULL OR u.id = ${id}::uuid)
           AND (${subject}::text IS NULL OR u.idp_subject = ${subject})
           AND (${bidx}::bytea IS NULL OR (u.login_email_bidx = ${bidx}::bytea AND u.status <> 'DEACTIVATED'))
           AND (${ext}::text IS NULL OR u.scim_external_id = ${ext})
           AND (${status}::text IS NULL OR u.status = ${status})
           AND (${after}::uuid IS NULL OR u.id > ${after}::uuid)
         ORDER BY u.id LIMIT ${f.limit}::int OFFSET ${offset}::int
           FOR UPDATE OF u`
      : tx.$queryRaw<RawUser[]>`
        SELECT u.id, u.person_id, u.idp_subject, u.status, u.source, u.scim_external_id, u.last_login_at,
               u.created_at, u.updated_at, u.version, p.locale, p.display_name_enc, e.value_enc AS email_enc
          FROM app.user_accounts u
          LEFT JOIN app.persons p ON p.tenant_id = u.tenant_id AND p.id = u.person_id
          LEFT JOIN app.person_pii e ON e.tenant_id = u.tenant_id AND e.person_id = u.person_id AND e.field_key = 'email'
         WHERE u.tenant_id = ${tenantId}::uuid
           AND (${id}::uuid IS NULL OR u.id = ${id}::uuid)
           AND (${subject}::text IS NULL OR u.idp_subject = ${subject})
           AND (${bidx}::bytea IS NULL OR (u.login_email_bidx = ${bidx}::bytea AND u.status <> 'DEACTIVATED'))
           AND (${ext}::text IS NULL OR u.scim_external_id = ${ext})
           AND (${status}::text IS NULL OR u.status = ${status})
           AND (${after}::uuid IS NULL OR u.id > ${after}::uuid)
         ORDER BY u.id LIMIT ${f.limit}::int OFFSET ${offset}::int`;
  return (await base(f.lock === true)).map(toRow);
}

export async function getUser(
  tx: IdentityTx,
  tenantId: string,
  id: string,
  lock = false,
): Promise<UserRow> {
  const [row] = await selectUsers(tx, tenantId, { id, limit: 1, lock });
  if (!row) throw new ProblemError('NOT_FOUND_RESOURCE');
  return row;
}

export async function countUsers(
  tx: IdentityTx,
  tenantId: string,
  f: { emailBidx?: Buffer; scimExternalId?: string },
): Promise<number> {
  const bidx = f.emailBidx ?? null;
  const ext = f.scimExternalId ?? null;
  const rows = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM app.user_accounts u
     WHERE u.tenant_id = ${tenantId}::uuid
       AND (${bidx}::bytea IS NULL OR (u.login_email_bidx = ${bidx}::bytea AND u.status <> 'DEACTIVATED'))
       AND (${ext}::text IS NULL OR u.scim_external_id = ${ext})`;
  return Number(rows[0]?.n ?? 0);
}

export async function insertUser(
  tx: IdentityTx,
  tenantId: string,
  u: {
    id: string;
    personId: string;
    idpSubject: string | null;
    emailBidx: Buffer;
    keyVersion: number;
    status: UserStatus;
    source: UserSource;
    scimExternalId: string | null;
  },
): Promise<void> {
  await tx.$executeRaw`
    INSERT INTO app.user_accounts
      (tenant_id, id, person_id, idp_subject, login_email_bidx, bidx_key_version, status, source, scim_external_id)
    VALUES (${tenantId}::uuid, ${u.id}::uuid, ${u.personId}::uuid, ${u.idpSubject}, ${u.emailBidx},
            ${u.keyVersion}::smallint, ${u.status}, ${u.source}, ${u.scimExternalId})`;
}

/**
 * CAS status change (`version = ANY(expected)` when given). Returns the new version, or `null` when no row matched
 * (the caller decides between 404 and 412 — it already holds the row lock).
 */
export async function updateStatus(
  tx: IdentityTx,
  tenantId: string,
  id: string,
  status: UserStatus,
  expected: readonly number[] | null,
): Promise<number | null> {
  const exp = expected === null ? null : [...expected];
  const rows = await tx.$queryRaw<{ version: number }[]>`
    UPDATE app.user_accounts SET status = ${status}, updated_at = now(), version = version + 1
     WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
       AND (${exp}::int[] IS NULL OR version = ANY(${exp}::int[]))
    RETURNING version`;
  return rows[0] ? Number(rows[0].version) : null;
}

/** CAS update of login e-mail index and / or SCIM external id; bumps `version`. `null` ⇒ no row matched. */
export async function updateIdentityFields(
  tx: IdentityTx,
  tenantId: string,
  id: string,
  f: { emailBidx?: Buffer; keyVersion?: number; scimExternalId?: string | null },
  expected: readonly number[] | null,
): Promise<number | null> {
  const bidx = f.emailBidx ?? null;
  const kv = f.keyVersion ?? null;
  const setExt = f.scimExternalId !== undefined;
  const ext = f.scimExternalId ?? null;
  const exp = expected === null ? null : [...expected];
  const rows = await tx.$queryRaw<{ version: number }[]>`
    UPDATE app.user_accounts
       SET login_email_bidx = coalesce(${bidx}::bytea, login_email_bidx),
           bidx_key_version = coalesce(${kv}::smallint, bidx_key_version),
           scim_external_id = CASE WHEN ${setExt}::boolean THEN ${ext}::text ELSE scim_external_id END,
           updated_at = now(), version = version + 1
     WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
       AND (${exp}::int[] IS NULL OR version = ANY(${exp}::int[]))
    RETURNING version`;
  return rows[0] ? Number(rows[0].version) : null;
}

export async function linkSubject(
  tx: IdentityTx,
  tenantId: string,
  id: string,
  subject: string,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE app.user_accounts
       SET idp_subject = ${subject}, status = 'ACTIVE', last_login_at = now(), updated_at = now(), version = version + 1
     WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid`;
}

export async function touchLogin(tx: IdentityTx, tenantId: string, id: string): Promise<void> {
  await tx.$executeRaw`
    UPDATE app.user_accounts SET last_login_at = now()
     WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid`;
}

/** Opaque keyset cursor over `id` (UUIDv7 ⇒ stable, time-ordered). */
export const encodeCursor = (id: string): string => Buffer.from(id, 'utf8').toString('base64url');
export function decodeCursor(c: string | undefined): string | undefined {
  if (c === undefined || c === '') return undefined;
  const id = Buffer.from(c, 'base64url').toString('utf8');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id))
    throw new ProblemError('VALIDATION_FAILED', {
      errors: [{ path: 'cursor', code: 'invalid', message: 'cursor is not valid' }],
    });
  return id;
}
