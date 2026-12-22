// Selects the response headers persisted with an idempotent response (R0 LLD §8.3: the stored
// response is replayed with the same status, body and headers; DB-027 `response_headers jsonb`).
// Pure: the tenant pipeline passes `reply.getHeaders()` after the handler ran.

/** Never persisted: per-connection / per-transmission values and credentials (Set-Cookie). */
const EXCLUDED = new Set([
  'set-cookie',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'date',
]);

type HeaderValue = string | number | string[] | undefined;

/** Lower-cased name -> string value, for every header worth replaying (ETag, Location, Content-Type, ...). */
export function captureResponseHeaders(
  headers: Readonly<Record<string, HeaderValue>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const key = name.toLowerCase();
    if (value === undefined || EXCLUDED.has(key)) continue;
    out[key] = Array.isArray(value) ? value.join(', ') : String(value);
  }
  return out;
}
