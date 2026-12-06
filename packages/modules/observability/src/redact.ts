// PII masking for operational telemetry (R0 LLD §14.1 "Logs" row; [BP] §1.9; LLD-R0-TEST-055).
//
// Two layers, both applied by the logger:
//   1. Key-based: values under sensitive keys (password, token, authorization, ...) are replaced whole,
//      because a secret need not match any pattern.
//   2. Pattern-based: the LLD-named patterns (email, phone, PAN, Aadhaar, IFSC/account, JWT) are masked
//      inside any string, including messages, error messages and stacks.
//
// Pattern boundaries exclude letters, digits, `-` and `_`, so identifiers that the logs must keep
// (UUID request ids, W3C trace/span ids, ISO timestamps) are not mistaken for numbers.

export interface RedactionPattern {
  readonly name: string;
  readonly regex: RegExp;
}

// Left/right guards: not preceded/followed by an identifier character.
const L = '(?<![A-Za-z0-9_\\-])';
const R = '(?![A-Za-z0-9_\\-])';

// Order matters: JWT before email/phone (a token segment can contain digit runs), Aadhaar before
// account numbers (12 digits would otherwise be reported as an account).
export const REDACTION_PATTERNS: readonly RedactionPattern[] = [
  {
    name: 'jwt',
    regex: new RegExp(`${L}eyJ[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]*${R}`, 'g'),
  },
  {
    name: 'email',
    regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
  },
  // PAN: 5 letters, 4 digits, 1 letter (Income Tax Department format).
  { name: 'pan', regex: new RegExp(`${L}[A-Z]{5}[0-9]{4}[A-Z]${R}`, 'gi') },
  // IFSC: 4 letters, a literal 0, 6 alphanumerics.
  { name: 'ifsc', regex: new RegExp(`${L}[A-Z]{4}0[A-Z0-9]{6}${R}`, 'gi') },
  // Aadhaar: 12 digits, first digit 2-9, optionally grouped 4-4-4 by spaces or hyphens.
  { name: 'aadhaar', regex: new RegExp(`${L}[2-9][0-9]{3}([ -]?)[0-9]{4}\\1[0-9]{4}${R}`, 'g') },
  // Indian mobile numbers with optional +91 / 0 prefix, optionally split 5-5.
  {
    name: 'phone',
    regex: new RegExp(`(?<![A-Za-z0-9_\\-+])(?:\\+91[ -]?|0)?[6-9][0-9]{4}[ -]?[0-9]{5}${R}`, 'g'),
  },
  // Bank account numbers: 9-18 digit runs (Indian account number lengths).
  { name: 'account', regex: new RegExp(`${L}[0-9]{9,18}${R}`, 'g') },
];

const SENSITIVE_KEY =
  /^(?:password|passwd|pwd|secret|client_?secret|token|access_?token|refresh_?token|id_?token|api_?key|authorization|cookie|set-cookie|session|private_?key|otp|pin|cvv)$/i;

export const REDACTED = '[REDACTED]';

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

export function redactString(input: string): string {
  let out = input;
  for (const { name, regex } of REDACTION_PATTERNS) {
    regex.lastIndex = 0;
    out = out.replace(regex, `[REDACTED:${name}]`);
  }
  return out;
}

/**
 * Returns a deep copy of `value` with sensitive keys replaced and every string pattern-masked.
 * Cycles are cut, and Error objects are flattened to {type, message, stack} so their text is masked.
 */
export function redactValue(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (typeof value === 'string') return redactString(value);
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (value instanceof Error) {
    return {
      type: value.name,
      message: redactString(value.message),
      ...(value.stack === undefined ? {} : { stack: redactString(value.stack) }),
    };
  }
  if (Array.isArray(value)) return value.map((item) => redactValue(item, seen));

  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = isSensitiveKey(key) ? REDACTED : redactValue(item, seen);
  }
  return out;
}
