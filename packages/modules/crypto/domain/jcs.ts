// RFC 8785 JSON Canonicalization Scheme for JSON values (R0 LLD §5.4.5: before_hash / after_hash =
// HMAC-SHA256(AUDIT-B key, JCS(state))). Pure. Object keys sorted by UTF-16 code units, no whitespace,
// strings and numbers serialized as ECMAScript JSON.stringify does (which is what RFC 8785 specifies).
// Anything that is not a JSON value (undefined, bigint, Date, function, NaN/Infinity, cycles) is refused:
// silently coercing would make two different states hash alike.
export class CanonicalizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CanonicalizationError';
  }
}

export function jcs(value: unknown): string {
  return write(value, new Set());
}

function write(v: unknown, path: Set<object>): string {
  if (v === null) return 'null';
  switch (typeof v) {
    case 'boolean':
      return v ? 'true' : 'false';
    case 'string':
      return JSON.stringify(v);
    case 'number':
      if (!Number.isFinite(v)) throw new CanonicalizationError('non-finite number');
      return JSON.stringify(v);
    case 'object':
      break;
    default:
      throw new CanonicalizationError(`unsupported type ${typeof v}`);
  }
  const o = v as object;
  if (path.has(o)) throw new CanonicalizationError('cyclic structure');
  path.add(o);
  try {
    if (Array.isArray(o)) return `[${o.map((x) => write(x, path)).join(',')}]`;
    const proto = Object.getPrototypeOf(o) as unknown;
    if (proto !== Object.prototype && proto !== null)
      throw new CanonicalizationError('only plain objects are canonicalizable');
    const rec = o as Record<string, unknown>;
    const keys = Object.keys(rec).sort(); // default sort = UTF-16 code unit order
    return `{${keys.map((k) => `${JSON.stringify(k)}:${write(rec[k], path)}`).join(',')}}`;
  } finally {
    path.delete(o);
  }
}
