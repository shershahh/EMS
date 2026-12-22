// JWKS over HTTP(S) for the identity module's `JwksSource` port (RFC 7517). Vendor-neutral: any OIDC
// provider publishes this document (OPEN-R0-02). The endpoint comes from operator configuration only,
// never from a request. Bounded: timeout, no redirects, capped body; any failure throws, and the verifier
// turns that into JWKS_UNAVAILABLE (fail closed, serving cached keys for at most 2x TTL).
import type { JsonWebKeySet, JwksSource } from '@ems/identity';

const TIMEOUT_MS = 5_000;
const MAX_BYTES = 1_048_576;

export class HttpJwksSource implements JwksSource {
  constructor(
    private readonly url: string,
    private readonly doFetch: typeof fetch = fetch,
  ) {}

  async fetch(): Promise<JsonWebKeySet> {
    const res = await this.doFetch(this.url, {
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`JWKS endpoint answered ${String(res.status)}`);
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error('JWKS document too large');
    const doc: unknown = JSON.parse(text);
    if (typeof doc !== 'object' || doc === null || !Array.isArray((doc as { keys?: unknown }).keys))
      throw new Error('JWKS document has no keys array');
    return doc as JsonWebKeySet;
  }
}
