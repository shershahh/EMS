// numeric(20,4) decimal strings as scaled BigInt (4 fractional digits). Pure; no floating point.
const SCALE = 4;
const DECIMAL = /^(-)?(\d{1,16})(?:\.(\d{1,4}))?$/;

/** Parses a numeric(20,4) string into an integer count of 1e-4 units. Throws RangeError on bad input. */
export function parseDecimal4(text: string): bigint {
  const m = DECIMAL.exec(text);
  if (!m) throw new RangeError('not a numeric(20,4) decimal string');
  const frac = (m[3] ?? '').padEnd(SCALE, '0');
  const v = BigInt(`${m[2] ?? '0'}${frac}`);
  return m[1] ? -v : v;
}

export const isDecimal4 = (text: unknown): text is string =>
  typeof text === 'string' && DECIMAL.test(text);

/** Formats 1e-4 units as the shortest numeric string that matches DecimalString (no trailing zeros). */
export function formatDecimal4(units: bigint): string {
  const neg = units < 0n;
  const abs = neg ? -units : units;
  const s = abs.toString().padStart(SCALE + 1, '0');
  const int = s.slice(0, -SCALE);
  const frac = s.slice(-SCALE).replace(/0+$/, '');
  return `${neg ? '-' : ''}${int}${frac === '' ? '' : `.${frac}`}`;
}
