// Crypto domain rules (R0 LLD §5.4.9, §5.4.9.1). Pure: no I/O.
//
// [SPECIFIED] encryption context, bound at encrypt and verified on decrypt:
//   { "ems:tenant": tenantId, "ems:class": "A"|"B"|"C", "ems:purpose": "<table.column>|object" }
// [SPECIFIED] class → key: A → tenant KEK-A, B → tenant KEK-B, C → platform Class C key; the facade has
//   no override parameter (§5.4.9.1 "CryptoFacade maps class → KEK with no override parameter").

export const DATA_CLASSES = ['A', 'B', 'C'] as const;
export type DataClass = (typeof DATA_CLASSES)[number];
export type TenantKeyClass = Exclude<DataClass, 'C'>;

export function isDataClass(value: unknown): value is DataClass {
  return DATA_CLASSES.includes(value as DataClass);
}

export const CONTEXT_TENANT = 'ems:tenant';
export const CONTEXT_CLASS = 'ems:class';
export const CONTEXT_PURPOSE = 'ems:purpose';

/**
 * The ESDK adds this key itself for signing algorithm suites (the committing ECDSA P-384 suite of
 * §5.4.9 is one); it carries the message's verification key and is the only key allowed besides
 * the three EMS keys.
 */
export const ESDK_PUBLIC_KEY_CONTEXT = 'aws-crypto-public-key';

// [DERIVED] "<table.column>" read as unqualified snake_case identifiers (the §6.2 naming), or the
// literal "object". The LLD does not say whether a schema prefix is part of "table"; the purpose is
// bound into ciphertext, so the format is enforced strictly rather than guessed per caller.
const PURPOSE = /^(?:object|[a-z][a-z0-9_]{0,62}\.[a-z][a-z0-9_]{0,62})$/;

export function isPurpose(value: unknown): value is string {
  return typeof value === 'string' && PURPOSE.test(value);
}

export type EncryptionContext = Readonly<Record<string, string>>;

export function encryptionContext(
  tenantId: string,
  cls: DataClass,
  purpose: string,
): EncryptionContext {
  if (!isDataClass(cls)) throw new TypeError('data class must be A, B or C');
  if (!isPurpose(purpose)) throw new TypeError('purpose must be "<table.column>" or "object"');
  return Object.freeze({
    [CONTEXT_TENANT]: tenantId,
    [CONTEXT_CLASS]: cls,
    [CONTEXT_PURPOSE]: purpose,
  });
}

/**
 * §5.4.9.1 step 3: the context in the message header must equal the expected one. Extra keys other
 * than the ESDK's own signing public key are a mismatch (a message produced outside this facade).
 */
export function contextMatches(
  header: Readonly<Record<string, string>>,
  expected: EncryptionContext,
): boolean {
  for (const [k, v] of Object.entries(expected)) if (header[k] !== v) return false;
  for (const k of Object.keys(header))
    if (!(k in expected) && k !== ESDK_PUBLIC_KEY_CONTEXT) return false;
  return true;
}
