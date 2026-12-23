// OIDC access-token verification — R0 LLD §5.4.2 "Access token claims required" ([DERIVED] §1.1 p14, §2.3 p21):
//   iss, aud, sub, exp (≤ 5 min after iat), iat, tid (tenant UUID), org_id, amr, auth_time, sid.
//   Roles are NOT read from the token (authorization is EMS-side). Platform realm tokens carry
//   realm=platform, no tid, and amr must include "mfa".
// Vendor-neutral: only standard OIDC/JWKS (RFC 7517/7519) — the IdP vendor (OPEN-R0-02) is irrelevant to
// verification. [DERIVED, CONF-IMPL-R0-17]: algorithms RS256 and ES256 only (never `none` / HS*, no key
// confusion); 30 s clock skew; the JWKS is cached 10 min (§5.4.2) and re-fetched on an unknown `kid` at most
// once per 30 s so a forged `kid` cannot turn the API into a JWKS-fetch amplifier; every failure is the
// same AUTH_TOKEN_INVALID to the client (reason kept for logs), except a platform token without `mfa`
// which is AUTH_STEP_UP_REQUIRED.
import { createPublicKey, verify, type KeyObject } from 'node:crypto';

import { ProblemError, isUuidV7 } from '@ems/kernel';

/** RFC 7517 JWK (members vary by `kty`; unknown members are ignored). */
export interface Jwk {
  readonly kty: string;
  readonly kid?: string;
  readonly use?: string;
  readonly [member: string]: unknown;
}
export interface JsonWebKeySet {
  readonly keys: readonly Jwk[];
}
export interface JwksSource {
  fetch(): Promise<JsonWebKeySet>;
}

export interface RealmConfig {
  readonly issuer: string;
  readonly audience: string;
  readonly jwks: JwksSource;
}

export interface TenantClaims {
  readonly realm: 'tenant';
  readonly sub: string;
  readonly tid: string;
  readonly orgId: string;
  readonly amr: readonly string[];
  readonly authTime: number;
  readonly sid: string;
  readonly exp: number;
}
export interface PlatformClaims {
  readonly realm: 'platform';
  readonly sub: string;
  readonly amr: readonly string[];
  readonly authTime: number;
  readonly sid: string | null;
  readonly exp: number;
}

export type TokenFailure =
  | 'MALFORMED'
  | 'ALGORITHM'
  | 'UNKNOWN_KID'
  | 'SIGNATURE'
  | 'ISSUER'
  | 'AUDIENCE'
  | 'EXPIRED'
  | 'NOT_YET_VALID'
  | 'LIFETIME'
  | 'CLAIMS'
  | 'REALM'
  | 'JWKS_UNAVAILABLE';

export class TokenError extends ProblemError {
  constructor(
    readonly reason: TokenFailure,
    code: 'AUTH_TOKEN_INVALID' | 'AUTH_STEP_UP_REQUIRED' = 'AUTH_TOKEN_INVALID',
  ) {
    super(code);
    this.name = 'TokenError';
  }
}

export const MAX_ACCESS_TOKEN_LIFETIME_SEC = 300;
export const CLOCK_SKEW_SEC = 30;
export const JWKS_TTL_MS = 600_000;
export const JWKS_REFETCH_COOLDOWN_MS = 30_000;

export interface TokenVerifierOptions {
  readonly tenant: RealmConfig;
  readonly platform?: RealmConfig;
  readonly now?: () => number;
}

interface KeyCache {
  keys: Map<string, KeyObject>;
  fetchedAt: number;
  lastRefetchAt: number;
}

const b64 = (s: string): Buffer => Buffer.from(s, 'base64url');

function parseJson(buf: Buffer): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(buf.toString('utf8'));
    if (typeof v === 'object' && v !== null && !Array.isArray(v))
      return v as Record<string, unknown>;
  } catch {
    /* fallthrough */
  }
  throw new TokenError('MALFORMED');
}

export class OidcTokenVerifier {
  private readonly now: () => number;
  private readonly caches = new Map<RealmConfig, KeyCache>();

  constructor(private readonly opts: TokenVerifierOptions) {
    this.now = opts.now ?? Date.now;
  }

  async verifyTenant(token: string): Promise<TenantClaims> {
    const c = await this.verify(this.opts.tenant, token);
    if (c['realm'] === 'platform') throw new TokenError('REALM');
    const tid = c['tid'];
    const org = c['org_id'];
    const sid = c['sid'];
    const amr = stringArray(c['amr']);
    if (
      typeof tid !== 'string' ||
      !isUuidV7(tid) ||
      typeof org !== 'string' ||
      org === '' ||
      typeof sid !== 'string' ||
      sid === '' ||
      typeof c['auth_time'] !== 'number' ||
      amr === null
    )
      throw new TokenError('CLAIMS');
    return {
      realm: 'tenant',
      sub: c['sub'] as string,
      tid,
      orgId: org,
      amr,
      authTime: c['auth_time'],
      sid,
      exp: c['exp'] as number,
    };
  }

  async verifyPlatform(token: string): Promise<PlatformClaims> {
    if (!this.opts.platform) throw new TokenError('REALM');
    const c = await this.verify(this.opts.platform, token);
    if (c['realm'] !== 'platform' || 'tid' in c) throw new TokenError('REALM');
    const amr = stringArray(c['amr']);
    if (amr === null || typeof c['auth_time'] !== 'number') throw new TokenError('CLAIMS');
    if (!amr.includes('mfa')) throw new TokenError('CLAIMS', 'AUTH_STEP_UP_REQUIRED');
    return {
      realm: 'platform',
      sub: c['sub'] as string,
      amr,
      authTime: c['auth_time'],
      sid: typeof c['sid'] === 'string' ? c['sid'] : null,
      exp: c['exp'] as number,
    };
  }

  // ------------------------------------------------------------------------------------------------

  private async verify(realm: RealmConfig, token: string): Promise<Record<string, unknown>> {
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some((p) => p === '')) throw new TokenError('MALFORMED');
    const [h, p, s] = parts as [string, string, string];
    const header = parseJson(b64(h));
    const alg = header['alg'];
    if (alg !== 'RS256' && alg !== 'ES256') throw new TokenError('ALGORITHM');
    const kid = header['kid'];
    if (typeof kid !== 'string' || kid === '') throw new TokenError('UNKNOWN_KID');
    const key = await this.keyFor(realm, kid, alg);
    const sig = b64(s);
    const ok = verify(
      'sha256',
      Buffer.from(`${h}.${p}`, 'ascii'),
      alg === 'ES256' ? { key, dsaEncoding: 'ieee-p1363' } : key,
      sig,
    );
    if (!ok) throw new TokenError('SIGNATURE');

    const c = parseJson(b64(p));
    const t = Math.floor(this.now() / 1000);
    if (c['iss'] !== realm.issuer) throw new TokenError('ISSUER');
    const aud = c['aud'];
    if (!(aud === realm.audience || (Array.isArray(aud) && aud.includes(realm.audience))))
      throw new TokenError('AUDIENCE');
    const { exp, iat, nbf, sub } = c as {
      exp?: unknown;
      iat?: unknown;
      nbf?: unknown;
      sub?: unknown;
    };
    if (typeof exp !== 'number' || typeof iat !== 'number' || typeof sub !== 'string' || sub === '')
      throw new TokenError('CLAIMS');
    if (exp + CLOCK_SKEW_SEC <= t) throw new TokenError('EXPIRED');
    if (iat - CLOCK_SKEW_SEC > t) throw new TokenError('NOT_YET_VALID');
    if (nbf !== undefined && (typeof nbf !== 'number' || nbf - CLOCK_SKEW_SEC > t))
      throw new TokenError('NOT_YET_VALID');
    if (exp - iat > MAX_ACCESS_TOKEN_LIFETIME_SEC || exp <= iat) throw new TokenError('LIFETIME');
    return c;
  }

  private async keyFor(
    realm: RealmConfig,
    kid: string,
    alg: 'RS256' | 'ES256',
  ): Promise<KeyObject> {
    const t = this.now();
    let cache = this.caches.get(realm);
    if (!cache || t - cache.fetchedAt > JWKS_TTL_MS) cache = await this.refresh(realm, true);
    let key = cache.keys.get(kid);
    if (!key && t - cache.lastRefetchAt >= JWKS_REFETCH_COOLDOWN_MS) {
      cache = await this.refresh(realm, false);
      key = cache.keys.get(kid);
    }
    if (!key) throw new TokenError('UNKNOWN_KID');
    const type = key.asymmetricKeyType;
    if ((alg === 'RS256') !== (type === 'rsa')) throw new TokenError('ALGORITHM');
    return key;
  }

  private async refresh(realm: RealmConfig, scheduled: boolean): Promise<KeyCache> {
    const t = this.now();
    let set: JsonWebKeySet;
    try {
      set = await realm.jwks.fetch();
    } catch {
      const prev = this.caches.get(realm);
      // Keep serving cached keys through a JWKS outage (up to 2× TTL), otherwise fail closed.
      if (prev && t - prev.fetchedAt <= 2 * JWKS_TTL_MS) {
        prev.lastRefetchAt = t;
        return prev;
      }
      throw new TokenError('JWKS_UNAVAILABLE');
    }
    const keys = new Map<string, KeyObject>();
    for (const jwk of set.keys) {
      if (typeof jwk.kid !== 'string' || (jwk.use !== undefined && jwk.use !== 'sig')) continue;
      try {
        keys.set(jwk.kid, createPublicKey({ key: jwk as never, format: 'jwk' }));
      } catch {
        /* an unusable key never blocks the others */
      }
    }
    const cache: KeyCache = {
      keys,
      fetchedAt: scheduled ? t : (this.caches.get(realm)?.fetchedAt ?? t),
      lastRefetchAt: t,
    };
    this.caches.set(realm, cache);
    return cache;
  }
}

function stringArray(v: unknown): string[] | null {
  return Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null;
}

/** `Authorization: Bearer <token>` → token, or AUTH_TOKEN_MISSING. */
export function bearerToken(header: unknown): string {
  if (typeof header === 'string') {
    const m = /^Bearer ([A-Za-z0-9._~+/=-]+)$/.exec(header);
    if (m?.[1]) return m[1];
    if (header !== '') throw new TokenError('MALFORMED');
  }
  throw new ProblemError('AUTH_TOKEN_MISSING');
}
