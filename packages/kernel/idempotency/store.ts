// Idempotency store — R0 LLD §8.3 (REQ-R0-027) on table LLD-R0-DB-027 `app.idempotency_keys`
// (migration 0004, S03-C1). Owner: tenancy = kernel (R0 LLD §6.2 ownership table, §4.4 "tenancy
// (kernel)"); consumer: the API idempotency interceptor (apps/api, S01-C4c `IdempotencyService`).
//
// What this file is: the persistence port and its PostgreSQL adapter. Each port call is ONE TenantTx
// (§8.3 "tx1 (TenantTx)" / "tx2"), so RLS (`tenant_isolation`, FORCE) binds every statement to the
// caller's tenant; `tenant_id` is also written and filtered explicitly from the verified TenantContext,
// never from client input (LLD-R0-ADR-005).
//
// What it deliberately is not: it stores and returns the bytes it is given. Encrypting the response
// body (§8.3 "encrypted before tx2", KEK-A) is the caller's job through S05 CryptoFacade, which is not
// implemented (D-3 / OPEN-R0-03); TEST-022 stays BLOCKED on it. The lease and TTL instants are computed
// by the caller (S01-C4c), exactly as the port received them.
//
// [DERIVED] guards beyond the literal §8.3 text, each to keep "exact replay" and the lease meaningful:
//   complete — `AND state = 'IN_PROGRESS'`: a response, once COMPLETED, is never overwritten (a late
//              runner whose lease was taken over cannot replace the stored response).
//   release  — `AND state = 'IN_PROGRESS'`: a 5xx release never deletes a COMPLETED response.
//   takeover — `AND state = 'IN_PROGRESS'` next to §8.3's `WHERE locked_until = old`.
//   begin    — §8.3 "ON CONFLICT DO NOTHING … else SELECT row" runs in the same TenantTx; if the
//              conflicting row is gone by the SELECT (released or swept concurrently) the INSERT is
//              retried, at most 3 times.
import type { TenantContext } from '../tenant-context/index.js';
import type { RawTxClient, TenantTx } from '../tenant-tx/index.js';

export interface IdempotencyScope {
  /** Verified request context; its `tenantId` is the row's `tenant_id` and the TenantTx binding. */
  readonly context: TenantContext;
  /** `app.idempotency_keys.actor_id`: keys are scoped by (tenant, actor) — R0 LLD §8.3. */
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

export interface StoredResponse {
  readonly status: number;
  readonly bodyEnc: Buffer;
  readonly headers: Readonly<Record<string, string>>;
}

/** Port over `app.idempotency_keys` (one TenantTx per call, §8.3 tx1 / tx2). */
export interface IdempotencyStore {
  /** INSERT … ON CONFLICT DO NOTHING; `null` = inserted, else the existing row. */
  begin(scope: IdempotencyScope, key: string, input: BeginInput): Promise<IdempotencyRecord | null>;
  complete(scope: IdempotencyScope, key: string, response: StoredResponse): Promise<void>;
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

/** The raw-SQL surface the adapter needs from the Prisma transaction client (tagged, parameterised). */
export interface RawSqlTxClient extends RawTxClient {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
}

interface Row {
  request_sha256: Uint8Array;
  state: string;
  response_status: number | null;
  response_body_enc: Uint8Array | null;
  response_headers: unknown;
  locked_until: Date;
  expires_at: Date;
}

const BEGIN_ATTEMPTS = 3;

function assertActor(scope: IdempotencyScope): void {
  if (typeof scope.actorId !== 'string' || scope.actorId.length === 0)
    throw new TypeError('idempotency scope: actorId is required');
}

function assertDate(d: Date, name: string): void {
  if (!(d instanceof Date) || Number.isNaN(d.getTime()))
    throw new TypeError(`${name}: invalid date`);
}

function toHeaders(value: unknown): Record<string, string> | null {
  if (value === null || value === undefined) return null;
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    throw new TypeError('idempotency_keys.response_headers is not a JSON object');
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof v !== 'string')
      throw new TypeError('idempotency_keys.response_headers holds a non-string value');
    out[k] = v;
  }
  return out;
}

function toRecord(row: Row): IdempotencyRecord {
  if (row.state !== 'IN_PROGRESS' && row.state !== 'COMPLETED')
    throw new TypeError(`idempotency_keys.state unexpected: ${row.state}`);
  return {
    requestSha256: Buffer.from(row.request_sha256),
    state: row.state,
    responseStatus: row.response_status === null ? null : Number(row.response_status),
    responseBodyEnc: row.response_body_enc === null ? null : Buffer.from(row.response_body_enc),
    responseHeaders: toHeaders(row.response_headers),
    lockedUntil: new Date(row.locked_until),
    expiresAt: new Date(row.expires_at),
  };
}

/** PostgreSQL adapter over `app.idempotency_keys`, every call inside the injected TenantTx. */
export function createPgIdempotencyStore<Tx extends RawSqlTxClient>(
  tenantTx: TenantTx<Tx>,
): IdempotencyStore {
  return {
    async begin(scope, key, input) {
      assertActor(scope);
      assertDate(input.lockedUntil, 'lockedUntil');
      assertDate(input.expiresAt, 'expiresAt');
      const t = scope.context.tenantId;
      const a = scope.actorId;
      return tenantTx(scope.context, async (tx) => {
        for (let attempt = 0; attempt < BEGIN_ATTEMPTS; attempt++) {
          const inserted = await tx.$queryRaw<unknown[]>`
            INSERT INTO app.idempotency_keys
              (tenant_id, actor_id, idem_key, method, route, request_sha256, state, locked_until, expires_at)
            VALUES (${t}::uuid, ${a}, ${key}, ${input.method}, ${input.route}, ${input.requestSha256},
                    'IN_PROGRESS', ${input.lockedUntil}::timestamptz, ${input.expiresAt}::timestamptz)
            ON CONFLICT DO NOTHING
            RETURNING 1 AS inserted`;
          if (inserted.length === 1) return null;
          const rows = await tx.$queryRaw<Row[]>`
            SELECT request_sha256, state, response_status, response_body_enc, response_headers,
                   locked_until, expires_at
              FROM app.idempotency_keys
             WHERE tenant_id = ${t}::uuid AND actor_id = ${a} AND idem_key = ${key}`;
          const row = rows[0];
          if (row) return toRecord(row);
        }
        throw new Error('idempotency begin: key neither inserted nor readable after retries');
      });
    },

    async complete(scope, key, response) {
      assertActor(scope);
      if (!Number.isInteger(response.status) || response.status < 100 || response.status > 599)
        throw new TypeError('idempotency complete: status must be an HTTP status code');
      const t = scope.context.tenantId;
      const headers = JSON.stringify(response.headers);
      await tenantTx(
        scope.context,
        async (tx) => tx.$executeRaw`
          UPDATE app.idempotency_keys
             SET state = 'COMPLETED', response_status = ${response.status}::smallint,
                 response_body_enc = ${response.bodyEnc}, response_headers = ${headers}::jsonb
           WHERE tenant_id = ${t}::uuid AND actor_id = ${scope.actorId} AND idem_key = ${key}
             AND state = 'IN_PROGRESS'`,
      );
    },

    async release(scope, key) {
      assertActor(scope);
      const t = scope.context.tenantId;
      await tenantTx(
        scope.context,
        async (tx) => tx.$executeRaw`
          DELETE FROM app.idempotency_keys
           WHERE tenant_id = ${t}::uuid AND actor_id = ${scope.actorId} AND idem_key = ${key}
             AND state = 'IN_PROGRESS'`,
      );
    },

    async takeover(scope, key, oldLockedUntil, newLockedUntil) {
      assertActor(scope);
      assertDate(oldLockedUntil, 'oldLockedUntil');
      assertDate(newLockedUntil, 'newLockedUntil');
      const t = scope.context.tenantId;
      const n = await tenantTx(
        scope.context,
        async (tx) => tx.$executeRaw`
          UPDATE app.idempotency_keys
             SET locked_until = ${newLockedUntil}::timestamptz
           WHERE tenant_id = ${t}::uuid AND actor_id = ${scope.actorId} AND idem_key = ${key}
             AND state = 'IN_PROGRESS' AND locked_until = ${oldLockedUntil}::timestamptz`,
      );
      return n === 1;
    },

    async deleteExpired(scope, key, expiresAt) {
      assertActor(scope);
      assertDate(expiresAt, 'expiresAt');
      const t = scope.context.tenantId;
      await tenantTx(
        scope.context,
        async (tx) => tx.$executeRaw`
          DELETE FROM app.idempotency_keys
           WHERE tenant_id = ${t}::uuid AND actor_id = ${scope.actorId} AND idem_key = ${key}
             AND expires_at = ${expiresAt}::timestamptz`,
      );
    },
  };
}
