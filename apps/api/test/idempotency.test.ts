// S01-C4c SCAFFOLDING tests — the R0 LLD §8.3 decision logic against an in-memory store and a crypto
// TEST DOUBLE. These are NOT LLD-R0-TEST-022: TEST-022 runs against `app.idempotency_keys`
// (migration 0004, S03) with the real `CryptoFacade` (S05) and stays NOT COMPLETE until both exist.
import { ProblemError, problemHeaders, tenantContext, toProblem, uuidv7 } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import {
  IdempotencyService,
  canonicalJson,
  requestHash,
  type BeginInput,
  type CapturedResponse,
  type IdempotencyRecord,
  type IdempotencyScope,
  type IdempotencyStore,
  type IdempotentRequest,
  type ResponseCrypto,
} from '../src/http/idempotency/idempotency.js';

type Row = { -readonly [K in keyof IdempotencyRecord]: IdempotencyRecord[K] };

class MemoryStore implements IdempotencyStore {
  readonly rows = new Map<string, Row>();
  private k = (s: IdempotencyScope, key: string) => `${s.context.tenantId}|${s.actorId}|${key}`;
  async begin(s: IdempotencyScope, key: string, i: BeginInput) {
    const existing = this.rows.get(this.k(s, key));
    if (existing) return { ...existing };
    this.rows.set(this.k(s, key), {
      requestSha256: i.requestSha256,
      state: 'IN_PROGRESS',
      responseStatus: null,
      responseBodyEnc: null,
      responseHeaders: null,
      lockedUntil: i.lockedUntil,
      expiresAt: i.expiresAt,
    });
    return null;
  }
  async complete(
    s: IdempotencyScope,
    key: string,
    r: { status: number; bodyEnc: Buffer; headers: Record<string, string> },
  ) {
    const row = this.rows.get(this.k(s, key))!;
    Object.assign(row, {
      state: 'COMPLETED',
      responseStatus: r.status,
      responseBodyEnc: r.bodyEnc,
      responseHeaders: r.headers,
    });
  }
  async release(s: IdempotencyScope, key: string) {
    this.rows.delete(this.k(s, key));
  }
  async takeover(s: IdempotencyScope, key: string, old: Date, next: Date) {
    const row = this.rows.get(this.k(s, key));
    if (!row || row.lockedUntil.getTime() !== old.getTime()) return false;
    row.lockedUntil = next;
    return true;
  }
  async deleteExpired(s: IdempotencyScope, key: string, expiresAt: Date) {
    const row = this.rows.get(this.k(s, key));
    if (row && row.expiresAt.getTime() === expiresAt.getTime()) this.rows.delete(this.k(s, key));
  }
}

/** TEST DOUBLE only — marks bytes so the test can tell stored from plaintext. Not a cipher. */
const calls: Array<{ op: string; cls: string; purpose: string }> = [];
const fakeCrypto: ResponseCrypto = {
  async encryptField(_ctx, cls, purpose, plaintext) {
    calls.push({ op: 'enc', cls, purpose });
    return Buffer.concat([Buffer.from('ENC:'), plaintext]);
  },
  async decryptField(_ctx, cls, purpose, ciphertext) {
    calls.push({ op: 'dec', cls, purpose });
    return ciphertext.subarray(4);
  },
};

function setup(clock = { t: Date.parse('2026-12-07T00:00:00Z') }) {
  const store = new MemoryStore();
  const svc = new IdempotencyService({
    store,
    crypto: fakeCrypto,
    cryptoCtx: (s) => s,
    responsePurpose: 'test-purpose',
    hashedHeaders: ['content-type'],
    requestTimeoutMs: 10_000,
    now: () => new Date(clock.t),
    renderProblem: (e) => {
      const doc = toProblem(e, { instance: '/r', correlationId: 'c' });
      return {
        status: doc.status,
        headers: problemHeaders(e),
        body: Buffer.from(JSON.stringify(doc)),
      };
    },
  });
  return { store, svc, clock };
}

const T1 = uuidv7();
const T2 = uuidv7();
const scopeOf = (tenantId: string, actorId: string): IdempotencyScope => ({
  context: tenantContext({
    tenantId,
    actor: { type: 'USER', id: actorId },
    source: 'JWT',
    correlationId: 'corr-1',
    requestId: 'req-1',
  }),
  actorId,
});
const scope = scopeOf(T1, 'u1');
const req = (over: Partial<IdempotentRequest> = {}): IdempotentRequest => ({
  scope,
  method: 'POST',
  route: '/api/v1/things',
  headers: { 'idempotency-key': 'key-00000001', 'content-type': 'application/json' },
  body: { a: 1, b: [1, 2] },
  ...over,
});
const created = (n: number): CapturedResponse => ({
  status: 201,
  headers: { etag: `W/"${n}"`, location: `/api/v1/things/${n}` },
  body: Buffer.from(JSON.stringify({ id: n })),
});

async function problemOf(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return e as ProblemError;
  }
  throw new Error('expected a ProblemError');
}

describe('§8.3 idempotency logic (scaffolding)', () => {
  it('replays the exact stored response; the handler runs once; body stored via KEK-A crypto port', async () => {
    const { store, svc } = setup();
    let runs = 0;
    const handler = async () => created(++runs);
    const first = await svc.execute(req(), handler);
    const again = await svc.execute(req(), handler);
    expect(runs).toBe(1);
    expect(again).toEqual(first);
    const row = [...store.rows.values()][0]!;
    expect(row.responseBodyEnc!.subarray(0, 4).toString()).toBe('ENC:');
    expect(calls.filter((c) => c.cls !== 'A' || c.purpose !== 'test-purpose')).toEqual([]);
  });

  it('a concurrent duplicate gets 409 IDEMPOTENCY_IN_PROGRESS with Retry-After 1', async () => {
    const { svc } = setup();
    let release!: () => void;
    const slow = svc.execute(req(), () => new Promise((r) => (release = () => r(created(1)))));
    await Promise.resolve();
    const err = await problemOf(svc.execute(req(), async () => created(2)));
    expect(err).toMatchObject({
      code: 'IDEMPOTENCY_IN_PROGRESS',
      status: 409,
      retryAfterSeconds: 1,
    });
    release();
    await slow;
  });

  it('same key with a different body or hashed header → 422 IDEMPOTENCY_BODY_MISMATCH', async () => {
    const { svc } = setup();
    await svc.execute(req(), async () => created(1));
    expect(
      await problemOf(svc.execute(req({ body: { a: 2, b: [1, 2] } }), async () => created(2))),
    ).toMatchObject({
      code: 'IDEMPOTENCY_BODY_MISMATCH',
      status: 422,
    });
    const h = { 'idempotency-key': 'key-00000001', 'content-type': 'text/plain' };
    expect(await problemOf(svc.execute(req({ headers: h }), async () => created(2)))).toMatchObject(
      {
        code: 'IDEMPOTENCY_BODY_MISMATCH',
      },
    );
  });

  it('key order in the body does not change the hash (canonical JSON)', async () => {
    expect(canonicalJson({ b: 1, a: { d: 1, c: [2, { y: 1, x: 0 }] } })).toBe(
      '{"a":{"c":[2,{"x":0,"y":1}],"d":1},"b":1}',
    );
    expect(requestHash(req({ body: { b: [1, 2], a: 1 } }), ['content-type'])).toEqual(
      requestHash(req(), ['content-type']),
    );
  });

  it('an expired IN_PROGRESS lease is taken over and the handler runs again', async () => {
    const { svc, store, clock } = setup();
    await store.begin(scope, 'key-00000001', {
      method: 'POST',
      route: '/api/v1/things',
      requestSha256: requestHash(req(), ['content-type']),
      lockedUntil: new Date(clock.t - 1),
      expiresAt: new Date(clock.t + 86_400_000),
    });
    const res = await svc.execute(req(), async () => created(7));
    expect(res.status).toBe(201);
    expect([...store.rows.values()][0]!.state).toBe('COMPLETED');
  });

  it('after 24 h the key is a new request, not a replay', async () => {
    const { svc, clock } = setup();
    let runs = 0;
    await svc.execute(req(), async () => created(++runs));
    clock.t += 24 * 3_600_000;
    await svc.execute(req({ body: { other: true } }), async () => created(++runs));
    expect(runs).toBe(2);
  });

  it('5xx releases the key (client may retry); 4xx is stored and replayed', async () => {
    const { svc, store } = setup();
    await svc.execute(req(), async () => {
      throw new Error('db down');
    });
    expect(store.rows.size).toBe(0);
    let runs = 0;
    const conflict = async () => {
      runs++;
      throw new ProblemError('CONFLICT_VERSION_MISMATCH');
    };
    const a = await svc.execute(req(), conflict);
    const b = await svc.execute(req(), conflict);
    expect([a.status, b.status, runs]).toEqual([412, 412, 1]);
    expect(b.body.toString()).toBe(a.body.toString());
  });

  it('keys are scoped by (tenant, actor)', async () => {
    const { svc } = setup();
    let runs = 0;
    await svc.execute(req(), async () => created(++runs));
    await svc.execute(req({ scope: scopeOf(T1, 'u2') }), async () => created(++runs));
    await svc.execute(req({ scope: scopeOf(T2, 'u1') }), async () => created(++runs));
    expect(runs).toBe(3);
  });

  it('POST without a key → 428; PATCH without a key runs unguarded; malformed key → 422', async () => {
    const { svc } = setup();
    expect(
      await problemOf(svc.execute(req({ headers: {} }), async () => created(1))),
    ).toMatchObject({
      code: 'IDEMPOTENCY_KEY_REQUIRED',
      status: 428,
    });
    expect(
      (await svc.execute(req({ method: 'PATCH', headers: {} }), async () => created(1))).status,
    ).toBe(201);
    for (const bad of ['short', 'x'.repeat(129), 'has space key', ['key-00000001', 'key-00000002']])
      expect(
        await problemOf(
          svc.execute(req({ headers: { 'idempotency-key': bad } }), async () => created(1)),
        ),
      ).toMatchObject({
        code: 'VALIDATION_FAILED',
        status: 422,
      });
  });

  it('refuses to construct without an explicit response purpose', () => {
    expect(
      () =>
        new IdempotencyService({ responsePurpose: '' } as unknown as ConstructorParameters<
          typeof IdempotencyService
        >[0]),
    ).toThrow(TypeError);
  });
});
