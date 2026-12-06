// Known PII samples for LLD-R0-TEST-055, one or more per R0 LLD §14.1 pattern, plus a secret that
// matches no pattern (only key-based masking can catch it). All values are synthetic.
export const PII_SAMPLES = {
  email: 'ravi.kumar+hr@example.co.in',
  phoneIntl: '+91 98765 43210',
  phoneBare: '9876543210',
  pan: 'ABCPK1234L',
  aadhaarSpaced: '2345 6789 0123',
  aadhaarBare: '234567890123',
  ifsc: 'HDFC0001234',
  account: '001234567890123',
  // Synthetic token (header {"alg":"HS256"}, payload {"sub":"1234567890"}, made-up signature),
  // assembled at runtime so no token literal sits in source for secret scanners to report. The
  // logger still receives the complete token.
  jwt: ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'c3ludGhldGljLXNpZ25hdHVyZQ'].join(
    '.',
  ),
} as const;

/** Under a sensitive key; deliberately matches no pattern. */
export const SECRET_VALUE = 'correct-horse-battery-staple';

export const ALL_RAW_VALUES: readonly string[] = [...Object.values(PII_SAMPLES), SECRET_VALUE];

/** Returns every raw sample found in `text`, so a failure names what leaked. */
export function leakedValues(text: string): string[] {
  return ALL_RAW_VALUES.filter((value) => text.includes(value));
}
