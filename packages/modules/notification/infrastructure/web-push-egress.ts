// SSRF-safe HTTPS transport for Web Push (LLD §11.5 "Outbound egress (SSRF-safe)").
// No kernel EgressClient exists in the repo yet, so this is a local equivalent for one integration:
// https only, no credentials in the URL, DNS resolved once and the validated address pinned for the
// connection (lookup hook), private/loopback/link-local/metadata ranges blocked, redirects never
// followed, connect timeout 3 s, total 10 s, response body capped. The push endpoint is untrusted
// (it comes from a user-supplied subscription) so no host allowlist is possible (CONF candidate).
import { lookup as dnsLookup } from 'node:dns';
import { request } from 'node:https';
import { isIP } from 'node:net';

export const PUSH_CONNECT_TIMEOUT_MS = 3_000;
export const PUSH_TOTAL_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 64 * 1024;

export class PushEndpointError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PushEndpointError';
  }
}

export interface PushHttpRequest {
  url: URL;
  headers: Record<string, string>;
  body: Buffer;
}
export interface PushHttpResponse {
  status: number;
  headers: Record<string, string | undefined>;
}
export type PushTransport = (req: PushHttpRequest) => Promise<PushHttpResponse>;

function v4Blocked(a: number, b: number, c: number): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** True for every address that must never be an egress target. Unparseable input is blocked. */
export function isBlockedAddress(address: string): boolean {
  const v = isIP(address);
  if (v === 4) {
    const [a, b, c] = address.split('.').map(Number) as [number, number, number];
    return v4Blocked(a, b, c);
  }
  if (v === 6) {
    const lower = address.toLowerCase().split('%')[0]!;
    const dotted = /^(?:::ffff:|::)(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (dotted) return isBlockedAddress(dotted[1]!);
    // Expand to 8 groups to inspect.
    const [head = '', tail] = lower.split('::');
    const h = head === '' ? [] : head.split(':');
    const t = tail === undefined || tail === '' ? [] : tail.split(':');
    const groups =
      tail === undefined ? h : [...h, ...Array<string>(8 - h.length - t.length).fill('0'), ...t];
    const g = groups.map((x) => parseInt(x || '0', 16));
    if (g.length !== 8 || g.some(Number.isNaN)) return true;
    const first = g[0]!;
    if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
      return v4Blocked(g[6]! >> 8, g[6]! & 255, g[7]! >> 8);
    }
    if (g.slice(0, 7).every((x) => x === 0)) return true; // :: and ::1
    return (
      (first & 0xfe00) === 0xfc00 || // fc00::/7
      (first & 0xffc0) === 0xfe80 || // fe80::/10
      (first & 0xff00) === 0xff00 || // multicast
      (first === 0x2001 && g[1] === 0x0db8) // documentation
    );
  }
  return true;
}

/** Syntactic checks before any I/O. Throws PushEndpointError. */
export function parsePushEndpoint(endpoint: string): URL {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new PushEndpointError('endpoint is not a URL');
  }
  if (url.protocol !== 'https:') throw new PushEndpointError('endpoint must be https');
  if (url.username !== '' || url.password !== '') throw new PushEndpointError('credentials in URL');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (
    host === '' ||
    host.toLowerCase() === 'localhost' ||
    host.toLowerCase().endsWith('.localhost')
  ) {
    throw new PushEndpointError('endpoint host not allowed');
  }
  if (isIP(host) !== 0 && isBlockedAddress(host)) {
    throw new PushEndpointError('endpoint address not allowed');
  }
  return url;
}

/** Default transport: node:https with a validating, pinning DNS lookup. */
export const defaultPushTransport: PushTransport = (req) =>
  new Promise((resolve, reject) => {
    const r = request(
      req.url,
      {
        method: 'POST',
        headers: { ...req.headers, 'Content-Length': String(req.body.length) },
        timeout: PUSH_CONNECT_TIMEOUT_MS,
        lookup: (hostname, options, cb) => {
          dnsLookup(hostname, { all: true, verbatim: true }, (err, addrs) => {
            if (err) return cb(err, '', 4);
            if (addrs.length === 0 || addrs.some((a) => isBlockedAddress(a.address))) {
              return cb(new PushEndpointError('endpoint resolves to a blocked address'), '', 4);
            }
            if (options.all) {
              return (cb as unknown as (e: null, a: typeof addrs) => void)(null, addrs);
            }
            return cb(null, addrs[0]!.address, addrs[0]!.family);
          });
        },
      },
      (res) => {
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_RESPONSE_BYTES) res.destroy();
        });
        const finish = () => {
          const headers: Record<string, string | undefined> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            headers[k] = Array.isArray(v) ? v[0] : v;
          }
          resolve({ status: res.statusCode ?? 0, headers });
        };
        res.on('end', finish);
        res.on('close', finish);
        res.on('error', reject);
      },
    );
    const total = setTimeout(
      () => r.destroy(new Error('push request timed out')),
      PUSH_TOTAL_TIMEOUT_MS,
    );
    r.on('close', () => clearTimeout(total));
    r.on('timeout', () => r.destroy(new Error('push connect/idle timeout')));
    r.on('error', reject);
    r.end(req.body);
  });
