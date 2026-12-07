// Integration test (needs Docker): the PostgreSQL IdempotencyStore adapter (R0 LLD §8.3) on the REAL
// `app.idempotency_keys` (LLD-R0-DB-027, migration 0004), as app_rw through PgBouncer with the frozen
// ADR-003 Mode A config, every call inside the production TenantTx.
//
// NOT LLD-R0-TEST-022: TEST-022 needs the encrypted response path (S05 CryptoFacade, D-3 / OPEN-R0-03)
// and stays BLOCKED. This suite proves the persistence half: semantics, concurrency, tenant isolation.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { tenantContext, type TenantContext } from '../../tenant-context/index.js';
import { createTenantTx, type TenantTx } from '../../tenant-tx/index.js';
import {
  modeAPrisma,
  startStack,
  type PrismaHandle,
  type Stack,
} from '../../tenant-tx/test/support/stack.js';
import { uuidv7 } from '../../uuidv7/index.js';
import {
  createPgIdempotencyStore,
  type BeginInput,
  type IdempotencyScope,
  type IdempotencyStore,
} from '../store.js';

type Tx = Parameters<Parameters<PrismaHandle['prisma']['$transaction']>[0]>[0];

const ctxFor = (tenantId: string, actorId = 'u1'): TenantContext =>
  tenantContext({
    tenantId,
    actor: { type: 'USER', id: actorId },
    source: 'JWT',
    correlationId: uuidv7(),
    requestId: uuidv7(),
  });
const scopeFor = (tenantId: string, actorId = 'u1'): IdempotencyScope => ({
  context: ctxFor(tenantId, actorId),
  actorId,
});

const hash = (n: number) => Buffer.alloc(32, n);
const at = (offsetMs: number) => new Date(Date.UTC(2026, 11, 8, 12, 0, 0) + offsetMs);
const input = (n = 1, over: Partial<BeginInput> = {}): BeginInput => ({
  method: 'POST',
  route: '/api/v1/things',
  requestSha256: hash(n),
  lockedUntil: at(35_000),
  expiresAt: at(24 * 3_600_000),
  ...over,
});

let keySeq = 0;
const freshKey = () => `key-${String(++keySeq).padStart(8, '0')}-${uuidv7().slice(-8)}`;

describe('S03 IdempotencyStore adapter (R0 LLD §8.3) on app.idempotency_keys as app_rw', () => {
  let stack: Stack | undefined;
  let handle: PrismaHandle | undefined;
  let store: IdempotencyStore;
  let tenantTx: TenantTx<Tx>;
  const tA = uuidv7();
  const tB = uuidv7();

  /** Reads as `migrator` (table owner; FORCE RLS still applies, so bind the tenant explicitly). */
  async function rowsAsOwner(tenantId: string, key: string): Promise<Record<string, unknown>[]> {
    if (!stack) throw new Error('stack did not start');
    const c = new pg.Client({ connectionString: stack.directUrl('migrator') });
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.current_tenant', $1, true)`, [tenantId]);
      const r = await c.query('SELECT * FROM app.idempotency_keys WHERE idem_key = $1', [key]);
      await c.query('COMMIT');
      return r.rows as Record<string, unknown>[];
    } finally {
      await c.end();
    }
  }

  beforeAll(async () => {
    stack = await startStack();
    handle = modeAPrisma(stack.bouncerUrl, 100);
    tenantTx = createTenantTx<Tx>({ primary: handle.prisma });
    store = createPgIdempotencyStore<Tx>(tenantTx);
  });
  afterAll(async () => {
    await handle?.close();
    await stack?.stop();
  });

  it('begin inserts IN_PROGRESS with the given lease and TTL; a repeat returns the stored row', async () => {
    const s = scopeFor(tA);
    const key = freshKey();
    expect(await store.begin(s, key, input(1))).toBeNull();
    const again = await store.begin(s, key, input(2, { lockedUntil: at(99_000) }));
    expect(again).toEqual({
      requestSha256: hash(1),
      state: 'IN_PROGRESS',
      responseStatus: null,
      responseBodyEnc: null,
      responseHeaders: null,
      lockedUntil: at(35_000),
      expiresAt: at(24 * 3_600_000),
    });
    const [row] = await rowsAsOwner(tA, key);
    expect(row).toMatchObject({
      tenant_id: tA,
      actor_id: 'u1',
      method: 'POST',
      route: '/api/v1/things',
      state: 'IN_PROGRESS',
    });
  });

  it('complete stores status, body bytes and headers; begin then replays them exactly', async () => {
    const s = scopeFor(tA);
    const key = freshKey();
    await store.begin(s, key, input(3));
    const body = Buffer.from([0, 1, 2, 250, 255]);
    await store.complete(s, key, {
      status: 201,
      bodyEnc: body,
      headers: { etag: '"v1"', location: '/x/1' },
    });
    const r = await store.begin(s, key, input(3));
    expect(r?.state).toBe('COMPLETED');
    expect(r?.responseStatus).toBe(201);
    expect(r?.responseBodyEnc?.equals(body)).toBe(true);
    expect(r?.responseHeaders).toEqual({ etag: '"v1"', location: '/x/1' });
  });

  it('a COMPLETED response is never overwritten by a later complete (exact replay)', async () => {
    const s = scopeFor(tA);
    const key = freshKey();
    await store.begin(s, key, input(4));
    await store.complete(s, key, { status: 201, bodyEnc: Buffer.from('first'), headers: {} });
    await store.complete(s, key, { status: 500, bodyEnc: Buffer.from('second'), headers: {} });
    const r = await store.begin(s, key, input(4));
    expect([r?.responseStatus, r?.responseBodyEnc?.toString()]).toEqual([201, 'first']);
  });

  it('release deletes an IN_PROGRESS key (client may retry) but never a COMPLETED one', async () => {
    const s = scopeFor(tA);
    const k1 = freshKey();
    await store.begin(s, k1, input(5));
    await store.release(s, k1);
    expect(await rowsAsOwner(tA, k1)).toHaveLength(0);
    expect(await store.begin(s, k1, input(5))).toBeNull();

    const k2 = freshKey();
    await store.begin(s, k2, input(6));
    await store.complete(s, k2, { status: 400, bodyEnc: Buffer.from('bad'), headers: {} });
    await store.release(s, k2);
    expect((await store.begin(s, k2, input(6)))?.state).toBe('COMPLETED');
  });

  it('takeover is a compare-and-set on locked_until; stale or COMPLETED rows are not taken', async () => {
    const s = scopeFor(tA);
    const key = freshKey();
    await store.begin(s, key, input(7));
    expect(await store.takeover(s, key, at(1), at(70_000))).toBe(false); // wrong old value
    expect(await store.takeover(s, key, at(35_000), at(70_000))).toBe(true);
    expect((await store.begin(s, key, input(7)))?.lockedUntil).toEqual(at(70_000));
    expect(await store.takeover(s, key, at(35_000), at(90_000))).toBe(false); // already moved
    await store.complete(s, key, { status: 200, bodyEnc: Buffer.alloc(0), headers: {} });
    expect(await store.takeover(s, key, at(70_000), at(95_000))).toBe(false);
  });

  it('deleteExpired removes the row only when expires_at still equals the value seen', async () => {
    const s = scopeFor(tA);
    const key = freshKey();
    await store.begin(s, key, input(8));
    await store.deleteExpired(s, key, at(1));
    expect(await rowsAsOwner(tA, key)).toHaveLength(1);
    await store.deleteExpired(s, key, at(24 * 3_600_000));
    expect(await rowsAsOwner(tA, key)).toHaveLength(0);
  });

  it('keys are scoped by (tenant, actor): the same key is independent per actor and per tenant', async () => {
    const key = freshKey();
    expect(await store.begin(scopeFor(tA, 'u1'), key, input(9))).toBeNull();
    expect(await store.begin(scopeFor(tA, 'u2'), key, input(10))).toBeNull();
    expect(await store.begin(scopeFor(tB, 'u1'), key, input(11))).toBeNull();
    expect((await store.begin(scopeFor(tA, 'u1'), key, input(9)))?.requestSha256).toEqual(hash(9));
    expect((await store.begin(scopeFor(tB, 'u1'), key, input(11)))?.requestSha256).toEqual(
      hash(11),
    );
  });

  it('concurrency: 50 simultaneous begins on one key insert exactly once; the rest see that row', async () => {
    const s = scopeFor(tA);
    const key = freshKey();
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) => store.begin(s, key, input(i === 0 ? 12 : 12))),
    );
    expect(results.filter((r) => r === null)).toHaveLength(1);
    for (const r of results.filter((x) => x !== null)) {
      expect(r?.state).toBe('IN_PROGRESS');
      expect(r?.requestSha256).toEqual(hash(12));
    }
    expect(await rowsAsOwner(tA, key)).toHaveLength(1);
  });

  it('concurrency: 20 simultaneous takeovers with the same old lease — exactly one wins', async () => {
    const s = scopeFor(tA);
    const key = freshKey();
    await store.begin(s, key, input(13));
    const won = await Promise.all(
      Array.from({ length: 20 }, (_, i) => store.takeover(s, key, at(35_000), at(40_000 + i))),
    );
    expect(won.filter(Boolean)).toHaveLength(1);
  });

  it('concurrency: simultaneous completes store exactly one response', async () => {
    const s = scopeFor(tA);
    const key = freshKey();
    await store.begin(s, key, input(14));
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        store.complete(s, key, { status: 200 + i, bodyEnc: Buffer.from(`r${i}`), headers: {} }),
      ),
    );
    const r = await store.begin(s, key, input(14));
    expect(r?.state).toBe('COMPLETED');
    expect(r?.responseBodyEnc?.toString()).toBe(`r${(r?.responseStatus ?? 0) - 200}`);
  });

  describe('tenant isolation (FORCE RLS on app.idempotency_keys, app_rw)', () => {
    it("tenant B's calls never read, complete, release, take over or expire tenant A's key", async () => {
      const key = freshKey();
      const a = scopeFor(tA);
      const b = scopeFor(tB);
      await store.begin(a, key, input(15));
      await store.complete(b, key, { status: 200, bodyEnc: Buffer.from('b'), headers: {} });
      await store.release(b, key);
      expect(await store.takeover(b, key, at(35_000), at(80_000))).toBe(false);
      await store.deleteExpired(b, key, at(24 * 3_600_000));
      const [row] = await rowsAsOwner(tA, key);
      expect(row).toMatchObject({ state: 'IN_PROGRESS', response_body_enc: null });
      expect((row?.['locked_until'] as Date).getTime()).toBe(at(35_000).getTime());
      // B sees nothing of A's key: its own begin inserts a fresh row under B.
      expect(await store.begin(b, key, input(16))).toBeNull();
      expect(await rowsAsOwner(tB, key)).toHaveLength(1);
    });

    it('raw SQL inside a tenant A TenantTx cannot see or write tenant B rows (policy, not the adapter filter)', async () => {
      const key = freshKey();
      await store.begin(scopeFor(tB), key, input(17));
      const seen = await tenantTx(
        ctxFor(tA),
        (tx) =>
          tx.$queryRaw<
            { n: bigint }[]
          >`SELECT count(*)::bigint AS n FROM app.idempotency_keys WHERE idem_key = ${key}`,
      );
      expect(Number(seen[0]?.n)).toBe(0);
      const updated = await tenantTx(
        ctxFor(tA),
        (tx) =>
          tx.$executeRaw`UPDATE app.idempotency_keys SET state = 'COMPLETED' WHERE idem_key = ${key}`,
      );
      expect(updated).toBe(0);
      await expect(
        tenantTx(
          ctxFor(tA),
          (tx) =>
            tx.$executeRaw`INSERT INTO app.idempotency_keys
            (tenant_id, actor_id, idem_key, method, route, request_sha256, state, locked_until, expires_at)
            VALUES (${tB}::uuid, 'u1', ${freshKey()}, 'POST', '/r', ${hash(1)}, 'IN_PROGRESS', now(), now())`,
        ),
      ).rejects.toThrow(/row-level security|42501/);
    });

    it('rejects a malformed tenant context before any statement runs', async () => {
      const bad = {
        context: { tenantId: 'not-a-uuid' } as unknown as TenantContext,
        actorId: 'u1',
      };
      await expect(store.begin(bad, freshKey(), input(1))).rejects.toThrow(
        /invalid tenant context/,
      );
    });
  });

  describe('negative paths', () => {
    it('the DB CHECKs hold: key length 8..128 and a 32-byte request hash', async () => {
      await expect(store.begin(scopeFor(tA), 'short', input(1))).rejects.toThrow(
        /23514|check constraint/,
      );
      await expect(
        store.begin(scopeFor(tA), freshKey(), input(1, { requestSha256: Buffer.alloc(31) })),
      ).rejects.toThrow(/23514|check constraint/);
    });

    it('refuses an empty actor, invalid dates and a non-HTTP status before touching the DB', async () => {
      const key = freshKey();
      await expect(store.begin({ ...scopeFor(tA), actorId: '' }, key, input(1))).rejects.toThrow(
        /actorId/,
      );
      await expect(
        store.begin(scopeFor(tA), key, input(1, { lockedUntil: new Date(Number.NaN) })),
      ).rejects.toThrow(/lockedUntil/);
      await expect(
        store.complete(scopeFor(tA), key, { status: 42, bodyEnc: Buffer.alloc(0), headers: {} }),
      ).rejects.toThrow(/status/);
      expect(await rowsAsOwner(tA, key)).toHaveLength(0);
    });
  });
});
