// Idempotency store algorithm — R0 LLD §8.3 (REQ-R0-027) [BP §11.1 "stores the key with the response
// for 24 hours and replays it"], table LLD-R0-DB-027 `app.idempotency_keys`.
//
// S01-C4c SCAFFOLDING. What is complete here: the §8.3 decision logic (begin / replay / 409 / 422 /
// lease takeover / 5xx release / 4xx store / expiry), request hashing, key validation, and the two
// ports it runs on. What is NOT here and stays BLOCKED (TEST-022 not complete):
//   * `IdempotencyStore` on PostgreSQL — its table ships in migration 0004 (S03, CONF-IMPL-R0-01);
//   * `ResponseCrypto` — the frozen `CryptoFacade.encryptField/decryptField` (R0 LLD §20) is
//     implemented in S05 Crypto (KEK-A via KMS, D-3 / OPEN-R0-03). This file never encrypts.
//   * the crypto `purpose` value and the "selected headers" of the §8.3 hash are not specified in the
//     LLD: both are required constructor inputs with no default (OPEN, recorded in BLOCKERS).
import { createHash } from 'node:crypto';

import { ProblemError } from '@ems/kernel';

/** Frozen signature subset: R0 LLD §20 `CryptoFacade.encryptField` / `decryptField`. */
export interface ResponseCrypto {
  encryptField(
    ctx: unknown,
    cls: 'A' | 'B' | 'C',
    purpose: string,
    plaintext: Buffer,
  ): Promise<Buffer>;
  decryptField(
    ctx: unknown,
    cls: 'A' | 'B' | 'C',
    purpose: string,
    ciphertext: Buffer,
  ): Promise<Buffer>;
}

export interface IdempotencyScope {
  readonly tenantId: string;
  readonly actorId: string;
}

export interface IdempotencyRecord {
  readonly requestSha256: Buffer;
  readonly state: 'IN_PROGRESS' | 'COMPLETED';
  readonly responseStatus: number | null;
  readonly responseBodyEnc: Buffer | null;
  readonly responseHeaders: Readonly<Record<string, string>> | null;
  readonly lockedUntil: Date;
  readonly expiresAt: Date;
}

export interface BeginInput {
  readonly method: string;
  readonly route: string;
  readonly requestSha256: Buffer;
  readonly lockedUntil: Date;
  readonly expiresAt: Date;
}

/** Port over `app.idempotency_keys` (one TenantTx per call, §8.3 tx1 / tx2). */
export interface IdempotencyStore {
  /** INSERT … ON CONFLICT DO NOTHING; `null` = inserted, else the existing row. */
  begin(scope: IdempotencyScope, key: string, input: BeginInput): Promise<IdempotencyRecord | null>;
  complete(
    scope: IdempotencyScope,
    key: string,
    response: { status: number; bodyEnc: Buffer; headers: Record<string, string> },
  ): Promise<void>;
  /** 5xx: DELETE the key so the client may retry. */
  release(scope: IdempotencyScope, key: string): Promise<void>;
  /** UPDATE … SET locked_until = $new WHERE locked_until = $old; true when this caller won. */
  takeover(
    scope: IdempotencyScope,
    key: string,
    oldLockedUntil: Date,
    newLockedUntil: Date,
  ): Promise<boolean>;
  /** A row past `expires_at` that JOB-004 has not swept yet: DELETE … WHERE expires_at = $seen. */
  deleteExpired(scope: IdempotencyScope, key: string, expiresAt: Date): Promise<void>;
}

export interface IdempotentRequest {
  readonly scope: IdempotencyScope;
  readonly method: string;
  /** Route TEMPLATE (e.g. `/api/v1/users/:id`) plus resolved params is the caller's choice; §8.3 says "route". */
  readonly route: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: unknown;
}

export interface CapturedResponse {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: Buffer;
}

export interface IdempotencyOptions {
  readonly store: IdempotencyStore;
  readonly crypto: ResponseCrypto;
  /** Crypto context passed through to `CryptoFacade` (tenant binding is S05's contract). */
  readonly cryptoCtx: (scope: IdempotencyScope) => unknown;
  /** OPEN: purpose label for the KEK-A response field; must be supplied, never defaulted. */
  readonly responsePurpose: string;
  /** OPEN: §8.3 "selected headers" folded into the request hash; must be supplied explicitly. */
  readonly hashedHeaders: readonly string[];
  /** Renders a thrown error as the RFC 9457 response the client gets (and a replay repeats). */
  readonly renderProblem: (error: unknown) => CapturedResponse;
  /** §8.3 lease = request timeout + 5 s. */
  readonly requestTimeoutMs: number;
  readonly now?: () => Date;
}

const KEY_HEADER = 'idempotency-key';
const TTL_MS = 24 * 60 * 60 * 1000; // [BP §11.1] 24 h
const LEASE_SLACK_MS = 5_000;
const MAX_TAKEOVER_ATTEMPTS = 3;
const REQUIRED_ON = new Set(['POST']);
const OPTIONAL_ON = new Set(['PUT', 'PATCH', 'DELETE']);

/** Canonical JSON: object keys sorted (code-unit order), no insignificant whitespace. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const s = JSON.stringify(value);
    return s === undefined ? 'null' : s;
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/** §8.3: h = SHA-256(method || route || canonical-JSON(body) || selected headers), length-framed. */
export function requestHash(req: IdempotentRequest, hashedHeaders: readonly string[]): Buffer {
  const h = createHash('sha256');
  const part = (s: string) => {
    const b = Buffer.from(s, 'utf8');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(b.length);
    h.update(len).update(b);
  };
  part(req.method.toUpperCase());
  part(req.route);
  part(canonicalJson(req.body));
  for (const name of [...hashedHeaders].map((n) => n.toLowerCase()).sort()) {
    const v = req.headers[name];
    part(`${name}:${v === undefined ? '' : [v].flat().join(',')}`);
  }
  return h.digest();
}

/** The key, or `undefined` when the method is optional and none was sent. Throws 428 / 422. */
export function readIdempotencyKey(req: IdempotentRequest): string | undefined {
  const method = req.method.toUpperCase();
  if (!REQUIRED_ON.has(method) && !OPTIONAL_ON.has(method)) return undefined; // GET etc.
  const raw = req.headers[KEY_HEADER];
  if (raw === undefined || raw === '') {
    if (REQUIRED_ON.has(method)) throw new ProblemError('IDEMPOTENCY_KEY_REQUIRED');
    return undefined;
  }
  const key = Array.isArray(raw) ? raw[0] : raw;
  // DB CHECK length 8..128 (LLD-R0-DB-027) and §7.2 OpenAPI; printable ASCII keeps it log-safe.
  if (key === undefined || Array.isArray(raw) || !/^[\x21-\x7e]{8,128}$/.test(key))
    throw new ProblemError('VALIDATION_FAILED', {
      detail: 'Idempotency-Key must be 8 to 128 printable characters, sent once.',
      errors: [{ path: 'header.idempotency-key', code: 'INVALID', message: 'invalid key' }],
    });
  return key;
}

export class IdempotencyService {
  private readonly now: () => Date;

  constructor(private readonly opts: IdempotencyOptions) {
    if (opts.responsePurpose === '') throw new TypeError('responsePurpose is required');
    this.now = opts.now ?? (() => new Date());
  }

  /** Runs `handler` at most once per (tenant, actor, key); replays the stored response otherwise. */
  async execute(
    req: IdempotentRequest,
    handler: () => Promise<CapturedResponse>,
  ): Promise<CapturedResponse> {
    const key = readIdempotencyKey(req);
    if (key === undefined) return handler();
    const hash = requestHash(req, this.opts.hashedHeaders);

    for (let attempt = 0; attempt < MAX_TAKEOVER_ATTEMPTS; attempt++) {
      const now = this.now();
      const existing = await this.opts.store.begin(req.scope, key, {
        method: req.method.toUpperCase(),
        route: req.route,
        requestSha256: hash,
        lockedUntil: this.leaseFrom(now),
        expiresAt: new Date(now.getTime() + TTL_MS),
      });
      if (existing === null) return this.run(req.scope, key, handler);

      if (existing.expiresAt.getTime() <= now.getTime()) {
        await this.opts.store.deleteExpired(req.scope, key, existing.expiresAt);
        continue; // the key is free again: a new request, not a replay
      }
      if (!existing.requestSha256.equals(hash)) throw new ProblemError('IDEMPOTENCY_BODY_MISMATCH');
      if (existing.state === 'COMPLETED') return this.replay(req.scope, existing);
      if (existing.lockedUntil.getTime() > now.getTime())
        throw new ProblemError('IDEMPOTENCY_IN_PROGRESS', { retryAfterSeconds: 1 });
      if (await this.opts.store.takeover(req.scope, key, existing.lockedUntil, this.leaseFrom(now)))
        return this.run(req.scope, key, handler);
      // lost the takeover race: re-read
    }
    throw new ProblemError('IDEMPOTENCY_IN_PROGRESS', { retryAfterSeconds: 1 });
  }

  private leaseFrom(now: Date): Date {
    return new Date(now.getTime() + this.opts.requestTimeoutMs + LEASE_SLACK_MS);
  }

  private async run(
    scope: IdempotencyScope,
    key: string,
    handler: () => Promise<CapturedResponse>,
  ): Promise<CapturedResponse> {
    let res: CapturedResponse;
    try {
      res = await handler();
    } catch (error) {
      // §8.3: a thrown 4xx is deterministic and stored like any 4xx response; a thrown 5xx (or a
      // non-ProblemError, rendered as SYSTEM_INTERNAL) releases the key below.
      res = this.opts.renderProblem(error);
    }
    if (res.status >= 500) {
      await this.opts.store.release(scope, key);
      return res;
    }
    // §8.3: "encrypted before tx2"
    const bodyEnc = await this.opts.crypto.encryptField(
      this.opts.cryptoCtx(scope),
      'A',
      this.opts.responsePurpose,
      res.body,
    );
    await this.opts.store.complete(scope, key, {
      status: res.status,
      bodyEnc,
      headers: res.headers,
    });
    return res;
  }

  private async replay(scope: IdempotencyScope, row: IdempotencyRecord): Promise<CapturedResponse> {
    const body =
      row.responseBodyEnc === null
        ? Buffer.alloc(0)
        : await this.opts.crypto.decryptField(
            this.opts.cryptoCtx(scope),
            'A',
            this.opts.responsePurpose,
            row.responseBodyEnc,
          );
    return { status: row.responseStatus ?? 200, headers: { ...(row.responseHeaders ?? {}) }, body };
  }
}
