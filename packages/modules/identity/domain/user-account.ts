// UserAccount domain rules — R0 LLD §5.2.8 (status machine) and §5.4.2 (policies). Pure: no I/O.
//   INVITED → ACTIVE (first login / SCIM active=true with subject linked)
//   ACTIVE ↔ SUSPENDED (admin or SCIM active=false)
//   → DEACTIVATED (terminal for login; SCIM DELETE or admin). D-05: an INVITED account may be revoked to
//   DEACTIVATED (the §5.2.8 "→ DEACTIVATED" arrow applies to every state).
import { ProblemError } from '@ems/kernel';

export const USER_STATUSES = ['INVITED', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];
export const USER_SOURCES = ['INVITE', 'SCIM', 'PROVISIONING'] as const;
export type UserSource = (typeof USER_SOURCES)[number];
export const LOCALES = ['en', 'hi'] as const;
export type Locale = (typeof LOCALES)[number];

export const isUserStatus = (v: unknown): v is UserStatus =>
  USER_STATUSES.includes(v as UserStatus);
export const isLocale = (v: unknown): v is Locale => LOCALES.includes(v as Locale);

const TRANSITIONS: Readonly<Record<UserStatus, readonly UserStatus[]>> = {
  INVITED: ['ACTIVE', 'DEACTIVATED'],
  ACTIVE: ['SUSPENDED', 'DEACTIVATED'],
  SUSPENDED: ['ACTIVE', 'DEACTIVATED'],
  DEACTIVATED: [],
};

export function canTransition(from: UserStatus, to: UserStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Admin PATCH (API-008): ACTIVE ↔ SUSPENDED and → DEACTIVATED. INVITED → ACTIVE only happens by login/SCIM. */
export function assertAdminTransition(from: UserStatus, to: UserStatus): void {
  if (to === 'ACTIVE' && from === 'INVITED')
    throw new ProblemError('CONFLICT_STATE', {
      detail: 'An invited user becomes active on first sign-in.',
    });
  if (!canTransition(from, to))
    throw new ProblemError('CONFLICT_STATE', { detail: `Cannot change status ${from} to ${to}.` });
}

/** Whether the target status ends sessions and role assignments (§5.2.8; EVT-007 for SUSPENDED/DEACTIVATED). */
export const endsAccess = (to: UserStatus): boolean => to === 'SUSPENDED' || to === 'DEACTIVATED';

// [DERIVED] RFC 5322 is not practical as a regex; the accepted form is the common addr-spec subset
// (dot-atom local part, DNS domain with at least one dot), ≤ 254 characters (RFC 5321 path limit).
const EMAIL =
  /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;

export function isValidEmail(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 254 && EMAIL.test(v);
}

/**
 * [DERIVED, CONF-IMPL candidate] blind-index normalisation: NFKC, trim, lower-case. The LLD says "email
 * uniqueness per tenant via HMAC-A blind index" without defining `normalize()` (S05_CRYPTO_ELIGIBILITY.md).
 */
export function normalizeEmail(v: string): string {
  return v.normalize('NFKC').trim().toLowerCase();
}

/** Masked display form (`j***@example.com`) for readers without `data.class_a.read`. [DERIVED format] */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}

export function validationFailed(path: string, code: string, message: string): ProblemError {
  return new ProblemError('VALIDATION_FAILED', { errors: [{ path, code, message }] });
}

export function requireDisplayName(v: unknown, path = 'displayName'): string {
  if (typeof v !== 'string' || v.trim() === '' || v.length > 200)
    throw validationFailed(path, 'invalid', 'displayName must be 1..200 characters');
  return v.trim();
}

export function requireEmail(v: unknown, path = 'email'): string {
  if (!isValidEmail(v)) throw validationFailed(path, 'invalid', 'email is not a valid address');
  return v;
}

export function requireLocale(v: unknown, path = 'locale'): Locale {
  if (!isLocale(v)) throw validationFailed(path, 'invalid', 'locale must be en or hi');
  return v;
}
