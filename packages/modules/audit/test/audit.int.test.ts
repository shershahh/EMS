// Integration test (needs Docker): S04-C2/C3 audit write path, tenant chainer (JOB-007 body) and platform
// chain on PostgreSQL 16 with the §6.2.1 roles and migrations 0001..0015. The tenant chain runs as the
// RUNTIME role app_rw inside tenant transactions; the platform chain runs as control_rw. The chain is
// re-verified here by the independent verifier from rows read back out of the database.
import { createHash, createHmac, randomUUID, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { CLUSTER_BOOTSTRAP_FILE, migrateUp } from '@ems/db';
import { uuidv7, type TenantContext } from '@ems/kernel';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AuditFacade,
  CHAIN_BATCH_SIZE,
  GENESIS_HASH,
  appendPlatformAudit,
  chainTenantBatch,
  drainTenantChain,
  verifyChain,
  type AuditTenantTx,
  type AuditTx,
  type ChainLink,
  type ClientIpCipher,
  type ExportCipher,
  type WormObjectStore,
  AuditExportError,
  exportObjectKey,
  exportTenantAudit,
  manifestObjectKey,
  type PlatformAuditRow,
  type PlatformTx,
  type StateHasher,
  type TenantAuditRow,
} from '../public/index.js';

const POSTGRES_IMAGE = 'postgres:16.16-alpine';
const ROLES = ['migrator', 'app_rw', 'platform_ro', 'analytics_ro', 'control_rw'] as const;
const A = uuidv7();
const B = uuidv7();
const USER = '0193e0a0-0000-7000-8000-0000000000a2';
const hmacKey = randomBytes(32);
const stateHasher: StateHasher = {
  hash: async (t, s) => createHmac('sha256', hmacKey).update(t).update(JSON.stringify(s)).digest(),
};
const ipCipher: ClientIpCipher = {
  encrypt: async (_t, p) => Buffer.concat([Buffer.from('enc:'), Buffer.from(p)]),
};

describe('S04 audit (PostgreSQL, app_rw tenant tx + control_rw platform tx)', () => {
  let postgres: StartedPostgreSqlContainer;
  let appRw: pg.Pool;
  let controlRw: pg.Pool;
  let admin: pg.Pool;

  const adapter = (c: pg.PoolClient): AuditTx => {
    const toSql = (q: TemplateStringsArray) =>
      q.reduce((acc, part, i) => (i === 0 ? part : `${acc}$${i}${part}`), '');
    return {
      $queryRaw: async <T>(q: TemplateStringsArray, ...v: unknown[]) =>
        (await c.query(toSql(q), v)).rows as T,
      $executeRaw: async (q: TemplateStringsArray, ...v: unknown[]) =>
        (await c.query(toSql(q), v)).rowCount ?? 0,
    };
  };
  const tenantTx: AuditTenantTx = async (ctx, fn) => {
    const c = await appRw.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_tenant', $1, true)", [ctx.tenantId]);
      const r = await fn(adapter(c));
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  };
  const platformTx = async <T>(fn: (tx: PlatformTx) => Promise<T>): Promise<T> => {
    const c = await controlRw.connect();
    try {
      await c.query('BEGIN');
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  };
  const ctxFor = (tenantId: string, correlationId = 'corr-1'): TenantContext =>
    ({
      tenantId,
      actor: { type: 'USER', id: USER },
      source: 'JWT',
      correlationId,
      requestId: 'req-1',
    }) as unknown as TenantContext;
  const facade = new AuditFacade({ stateHasher, ipCipher, tenantTx });
  const entry = (i: number) => ({
    action: 'org.unit.move',
    resourceType: 'unit',
    resourceId: `unit-${i}`,
    sourceChannel: 'API' as const,
  });
  const record = (tenantId: string, i: number) =>
    tenantTx(ctxFor(tenantId), (tx) => facade.record(tx, ctxFor(tenantId), entry(i)));
  const deps = { tenantTx };
  const q = <T>(sql: string, p: unknown[] = []) => admin.query(sql, p).then((r) => r.rows as T[]);

  const readTenantChain = async (tenantId: string): Promise<ChainLink<TenantAuditRow>[]> => {
    const rows = await q<Record<string, unknown>>(
      `SELECT tenant_id, seq::int AS seq, actor_type, actor_id, action, resource_type, resource_id,
              encode(before_hash,'hex') AS before_hash, encode(after_hash,'hex') AS after_hash, sensitive_read,
              fields_read, reason, correlation_id, source_channel, encode(client_ip_enc,'hex') AS client_ip_enc,
              encode(user_agent_sha256,'hex') AS user_agent_sha256,
              to_char(at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at,
              encode(prev_hash,'hex') AS prev_hash, encode(hash,'hex') AS hash
         FROM app.audit_events WHERE tenant_id = $1 ORDER BY seq`,
      [tenantId],
    );
    return rows.map((r) => {
      const { prev_hash, hash, ...row } = r;
      return {
        row: row as unknown as TenantAuditRow,
        prev_hash: prev_hash as string,
        hash: hash as string,
      };
    });
  };
  const readPlatformChain = async (): Promise<ChainLink<PlatformAuditRow>[]> => {
    const rows = await q<Record<string, unknown>>(
      `SELECT seq::int AS seq, actor_type, actor_id, action, target_tenant_id, resource_type, resource_id, detail,
              correlation_id, host(source_ip) AS source_ip,
              to_char(at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at,
              encode(prev_hash,'hex') AS prev_hash, encode(hash,'hex') AS hash
         FROM control.platform_audit_events ORDER BY seq`,
    );
    return rows.map((r) => {
      const { prev_hash, hash, ...row } = r;
      return {
        row: row as unknown as PlatformAuditRow,
        prev_hash: prev_hash as string,
        hash: hash as string,
      };
    });
  };

  let tearingDown = false;
  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    const passwords = Object.fromEntries(ROLES.map((r) => [r, randomUUID().replace(/-/g, '')]));
    const su = new pg.Client({ connectionString: postgres.getConnectionUri() });
    await su.connect();
    try {
      await su.query(readFileSync(CLUSTER_BOOTSTRAP_FILE, 'utf8'));
      for (const r of ROLES) await su.query(`ALTER ROLE ${r} PASSWORD '${passwords[r]}'`);
    } finally {
      await su.end();
    }
    const url = (role: string) =>
      `postgres://${role}:${passwords[role]}@${postgres.getHost()}:${postgres.getPort()}/${postgres.getDatabase()}`;
    await migrateUp(url('migrator'));
    // The container is stopped in afterAll while pooled server connections may still be open: Postgres then
    // sends FATAL 57P01 (administrator command) to an idle client, which pg re-emits as a pool 'error' and,
    // without a listener, as an uncaught exception that fails the run although every test passed (CI).
    // Only that teardown error is ignored (and only once teardown started); any other pool error still throws.
    const onPoolError = (e: Error & { code?: string }): void => {
      if (tearingDown && e.code === '57P01') return;
      throw e;
    };
    appRw = new pg.Pool({ connectionString: url('app_rw'), max: 10 });
    controlRw = new pg.Pool({ connectionString: url('control_rw'), max: 10 });
    admin = new pg.Pool({ connectionString: postgres.getConnectionUri(), max: 2 });
    for (const p of [appRw, controlRw, admin]) p.on('error', onPoolError);
  });
  afterAll(async () => {
    tearingDown = true;
    await appRw?.end();
    await controlRw?.end();
    await admin?.end();
    await postgres?.stop();
  });

  describe('AuditFacade write path', () => {
    it('stages a row with hashed before/after, encrypted IP, UA digest and no plaintext state', async () => {
      const id = await tenantTx(ctxFor(A), async (tx) =>
        facade.record(tx, ctxFor(A), {
          ...entry(1),
          before: { name: 'Old' },
          after: { name: 'New' },
          reason: 'restructure',
          clientIp: '203.0.113.9',
          userAgent: 'UA/1.0',
        }),
      );
      const [r] = await q<{
        before_hash: Buffer;
        after_hash: Buffer;
        client_ip_enc: Buffer;
        user_agent_sha256: Buffer;
        reason: string;
        sensitive_read: boolean;
      }>('SELECT * FROM app.audit_pending WHERE tenant_id=$1 AND id=$2', [A, id]);
      expect(r!.before_hash).toHaveLength(32);
      expect(r!.after_hash.equals(r!.before_hash)).toBe(false);
      expect(r!.client_ip_enc.toString()).toBe('enc:203.0.113.9');
      expect(r!.user_agent_sha256).toHaveLength(32);
      expect(r!.sensitive_read).toBe(false);
      expect(JSON.stringify(r)).not.toContain('"Old"');
      await drainTenantChain(deps, A);
    });

    it('rejects invalid entries and missing dependencies', async () => {
      const bad = (e: Record<string, unknown>) =>
        tenantTx(ctxFor(A), (tx) => facade.record(tx, ctxFor(A), { ...entry(1), ...e } as never));
      await expect(bad({ action: 'BadAction' })).rejects.toMatchObject({ code: 'INVALID_ENTRY' });
      await expect(bad({ sourceChannel: 'FAX' })).rejects.toMatchObject({ code: 'INVALID_ENTRY' });
      await expect(bad({ reason: '' })).rejects.toMatchObject({ code: 'INVALID_ENTRY' });
      const bare = new AuditFacade({ tenantTx });
      await expect(
        tenantTx(ctxFor(A), (tx) => bare.record(tx, ctxFor(A), { ...entry(1), before: {} })),
      ).rejects.toMatchObject({ code: 'MISSING_DEPENDENCY' });
      await expect(
        tenantTx(ctxFor(A), (tx) =>
          bare.record(tx, ctxFor(A), { ...entry(1), clientIp: '1.1.1.1' }),
        ),
      ).rejects.toMatchObject({ code: 'MISSING_DEPENDENCY' });
    });

    it('a rolled-back business transaction leaves no audit row', async () => {
      const before = (
        await q<{ n: string }>('SELECT count(*) n FROM app.audit_pending WHERE tenant_id=$1', [A])
      )[0]!.n;
      await expect(
        tenantTx(ctxFor(A), async (tx) => {
          await facade.record(tx, ctxFor(A), entry(99));
          throw new Error('business failure');
        }),
      ).rejects.toThrow('business failure');
      const after = (
        await q<{ n: string }>('SELECT count(*) n FROM app.audit_pending WHERE tenant_id=$1', [A])
      )[0]!.n;
      expect(after).toBe(before);
    });

    it('recordSensitiveRead stores field names and sets sensitive_read', async () => {
      await facade.recordSensitiveRead(ctxFor(A), {
        ...entry(7),
        fieldsRead: ['salary', 'national_id'],
      });
      const [r] = await q<{ sensitive_read: boolean; fields_read: string[] }>(
        "SELECT sensitive_read, fields_read FROM app.audit_pending WHERE tenant_id=$1 AND resource_id='unit-7'",
        [A],
      );
      expect(r).toEqual({ sensitive_read: true, fields_read: ['salary', 'national_id'] });
      await expect(
        facade.recordSensitiveRead(ctxFor(A), { ...entry(8), fieldsRead: [] }),
      ).rejects.toMatchObject({ code: 'INVALID_ENTRY' });
      await drainTenantChain(deps, A);
    });

    it('RLS: tenant B cannot read or write tenant A staging rows', async () => {
      await record(A, 50);
      const seenByB = await tenantTx(
        ctxFor(B),
        async (tx) =>
          tx.$queryRaw<{ n: string }[]>`SELECT count(*)::text AS n FROM app.audit_pending`,
      );
      expect(seenByB[0]!.n).toBe('0');
      await expect(
        tenantTx(
          ctxFor(B),
          async (tx) =>
            tx.$executeRaw`INSERT INTO app.audit_pending (tenant_id,id,actor_type,actor_id,action,resource_type,resource_id,correlation_id,source_channel)
                         VALUES (${A}::uuid, ${uuidv7()}::uuid, 'USER','x','a.b.c','r','r','c','API')`,
        ),
      ).rejects.toThrow();
      await drainTenantChain(deps, A);
    });
  });

  describe('tenant chainer (JOB-007)', () => {
    it('chains staged rows with contiguous seq, valid links, genesis start; independent verification passes', async () => {
      const T = uuidv7();
      for (let i = 0; i < 7; i++) await record(T, i);
      const r = await chainTenantBatch(deps, T);
      expect(r).toMatchObject({ chained: 7, lastSeq: 7, acquired: true });
      const chain = await readTenantChain(T);
      expect(chain.map((l) => l.row.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      expect(chain[0]!.prev_hash).toBe(GENESIS_HASH.toString('hex'));
      expect(verifyChain(chain)).toMatchObject({ ok: true, checked: 7 });
      const [head] = await q<{ last_seq: string; last_hash: string }>(
        "SELECT last_seq, encode(last_hash,'hex') last_hash FROM app.audit_chain_heads WHERE tenant_id=$1",
        [T],
      );
      expect(head).toEqual({ last_seq: '7', last_hash: chain[6]!.hash });
      expect(
        (
          await q<{ n: string }>('SELECT count(*) n FROM app.audit_pending WHERE tenant_id=$1', [T])
        )[0]!.n,
      ).toBe('0');
      // staged order is preserved
      expect(chain.map((l) => l.row.resource_id)).toEqual(
        [0, 1, 2, 3, 4, 5, 6].map((i) => `unit-${i}`),
      );
    });

    it('a second run continues from the head (no seq reuse) and an empty run is a no-op', async () => {
      const T = uuidv7();
      await record(T, 1);
      await chainTenantBatch(deps, T);
      await record(T, 2);
      await record(T, 3);
      expect(await chainTenantBatch(deps, T)).toMatchObject({ chained: 2, lastSeq: 3 });
      expect(await chainTenantBatch(deps, T)).toMatchObject({ chained: 0, lastSeq: 3 });
      expect(verifyChain(await readTenantChain(T)).ok).toBe(true);
    });

    it(`drains more than one batch (> ${CHAIN_BATCH_SIZE} rows) in order`, async () => {
      const T = uuidv7();
      const n = CHAIN_BATCH_SIZE + 37;
      await tenantTx(ctxFor(T), async (tx) => {
        for (let i = 0; i < n; i++) await facade.record(tx, ctxFor(T), entry(i));
      });
      const first = await chainTenantBatch(deps, T);
      expect(first.chained).toBe(CHAIN_BATCH_SIZE);
      expect(await drainTenantChain(deps, T)).toEqual({ chained: 37, batches: 1 });
      const chain = await readTenantChain(T);
      expect(chain).toHaveLength(n);
      expect(verifyChain(chain)).toMatchObject({ ok: true, checked: n });
      expect(chain.map((l) => l.row.resource_id)).toEqual(
        Array.from({ length: n }, (_, i) => `unit-${i}`),
      );
    });

    it('concurrent chainers never assign a seq twice and never lose or duplicate a row', async () => {
      const T = uuidv7();
      for (let i = 0; i < 60; i++) await record(T, i);
      const runs = await Promise.all(Array.from({ length: 6 }, () => chainTenantBatch(deps, T)));
      // keep draining writers racing with fresh stagings
      await Promise.all([
        ...Array.from({ length: 20 }, (_, i) => record(T, 100 + i)),
        ...Array.from({ length: 4 }, () => drainTenantChain(deps, T)),
      ]);
      await drainTenantChain(deps, T);
      expect(runs.reduce((n, r) => n + r.chained, 0)).toBeGreaterThanOrEqual(1);
      const chain = await readTenantChain(T);
      expect(chain).toHaveLength(80);
      expect(verifyChain(chain)).toMatchObject({ ok: true, checked: 80 });
      expect(new Set(chain.map((l) => l.row.resource_id)).size).toBe(80);
    });

    it('chains are per tenant: each starts at genesis, tenants do not see each other', async () => {
      const T1 = uuidv7();
      const T2 = uuidv7();
      await record(T1, 1);
      await record(T2, 1);
      await record(T2, 2);
      await Promise.all([drainTenantChain(deps, T1), drainTenantChain(deps, T2)]);
      expect((await readTenantChain(T1)).map((l) => l.row.seq)).toEqual([1]);
      expect((await readTenantChain(T2)).map((l) => l.row.seq)).toEqual([1, 2]);
      const seen = await tenantTx(
        ctxFor(T1),
        async (tx) => tx.$queryRaw<{ n: string }[]>`SELECT count(*)::text n FROM app.audit_events`,
      );
      expect(seen[0]!.n).toBe('1');
    });

    it('a failure in the batch rolls everything back (rows stay pending, head unchanged)', async () => {
      const T = uuidv7();
      await record(T, 1);
      await record(T, 2);
      const failing: AuditTenantTx = (ctx, fn) =>
        tenantTx(ctx, async (tx) => {
          const wrapped: AuditTx = {
            $queryRaw: tx.$queryRaw.bind(tx),
            $executeRaw: async (qs, ...v) => {
              const text = qs.join('?');
              if (text.includes('UPDATE app.audit_chain_heads')) throw new Error('boom');
              return tx.$executeRaw(qs, ...v);
            },
          };
          return fn(wrapped);
        });
      await expect(chainTenantBatch({ tenantTx: failing }, T)).rejects.toThrow('boom');
      expect(
        (
          await q<{ n: string }>('SELECT count(*) n FROM app.audit_pending WHERE tenant_id=$1', [T])
        )[0]!.n,
      ).toBe('2');
      expect(
        (
          await q<{ n: string }>('SELECT count(*) n FROM app.audit_events WHERE tenant_id=$1', [T])
        )[0]!.n,
      ).toBe('0');
      expect(await chainTenantBatch(deps, T)).toMatchObject({ chained: 2, lastSeq: 2 });
      expect(verifyChain(await readTenantChain(T)).ok).toBe(true);
    });
  });

  describe('immutability and tamper evidence', () => {
    it('app_rw cannot UPDATE/DELETE/TRUNCATE audit_events; even a superuser UPDATE is rejected by the trigger', async () => {
      const T = uuidv7();
      await record(T, 1);
      await drainTenantChain(deps, T);
      await expect(
        tenantTx(ctxFor(T), async (tx) => tx.$executeRaw`UPDATE app.audit_events SET actor_id='x'`),
      ).rejects.toThrow();
      await expect(
        tenantTx(ctxFor(T), async (tx) => tx.$executeRaw`DELETE FROM app.audit_events`),
      ).rejects.toThrow();
      await expect(
        admin.query("UPDATE app.audit_events SET actor_id='x' WHERE tenant_id=$1", [T]),
      ).rejects.toThrow();
      await expect(admin.query('TRUNCATE app.audit_events')).rejects.toThrow();
    });

    it('a row altered by someone who disabled the trigger is detected by the verifier at the right seq', async () => {
      const T = uuidv7();
      for (let i = 0; i < 5; i++) await record(T, i);
      await drainTenantChain(deps, T);
      const c = await admin.connect();
      try {
        await c.query('ALTER TABLE app.audit_events DISABLE TRIGGER audit_events_immutable');
        await c.query(
          "UPDATE app.audit_events SET actor_id='mallory' WHERE tenant_id=$1 AND seq=3",
          [T],
        );
        await c.query('ALTER TABLE app.audit_events ENABLE TRIGGER audit_events_immutable');
      } finally {
        c.release();
      }
      expect(verifyChain(await readTenantChain(T)).firstBad).toEqual({ seq: 3, reason: 'HASH' });
    });
  });

  describe('JOB-008 export (fake WORM store + fake KEK-B cipher; real PostgreSQL, app_rw)', () => {
    const worm = () => {
      const objects = new Map<string, { body: Buffer; retention: unknown }>();
      const store: WormObjectStore = {
        providerId: 'fake-worm',
        put: async (key, body, opts) => {
          if (objects.has(key)) return 'EXISTS';
          objects.set(key, { body: Buffer.from(body), retention: opts.retention });
          return 'CREATED';
        },
        get: async (key) => objects.get(key)!.body,
      };
      return { objects, store };
    };
    // Non-deterministic "encryption" like ESDK: random IV, so a retry's ciphertext differs.
    const cipher: ExportCipher = {
      encrypt: async (t, p) =>
        Buffer.concat([Buffer.from(`${t}|`), randomBytes(8), Buffer.from(p)]),
      decrypt: async (t, c) => {
        const pre = Buffer.from(`${t}|`);
        if (!c.subarray(0, pre.length).equals(pre)) throw new Error('wrong tenant');
        return c.subarray(pre.length + 8);
      },
    };
    const seed = async (n: number) => {
      const T = uuidv7();
      for (let i = 0; i < n; i++) await record(T, i);
      await drainTenantChain(deps, T);
      return T;
    };
    const exp = (store: WormObjectStore, chunkRows?: number) => ({
      tenantTx,
      cipher,
      store,
      wormMode: 'GOVERNANCE' as const,
      ...(chunkRows ? { chunkRows } : {}),
    });

    it('exports NDJSON + manifest to WORM, records the ledger and head; the exported chain re-verifies from the file', async () => {
      const T = await seed(7);
      const w = worm();
      const res = await exportTenantAudit(exp(w.store), T);
      expect(res.map((r) => [r.exported, r.fromSeq, r.toSeq])).toEqual([[true, 1, 7]]);
      const dataKey = exportObjectKey(T, 1, 7);
      expect([...w.objects.keys()].sort()).toEqual([dataKey, manifestObjectKey(T, 1, 7)].sort());
      const manifest = JSON.parse(w.objects.get(manifestObjectKey(T, 1, 7))!.body.toString());
      const plain = await cipher.decrypt(T, w.objects.get(dataKey)!.body);
      expect(createHash('sha256').update(plain).digest('hex')).toBe(manifest.sha256);
      expect(createHash('sha256').update(w.objects.get(dataKey)!.body).digest('hex')).toBe(
        manifest.object_sha256,
      );
      const links = plain
        .toString()
        .trim()
        .split('\n')
        .map((l) => {
          const { prev_hash, hash, ...row } = JSON.parse(l);
          return { row, prev_hash, hash } as ChainLink<TenantAuditRow>;
        });
      const v = verifyChain(links);
      expect(v.ok).toBe(true);
      expect(manifest).toMatchObject({
        tenant_id: T,
        from_seq: 1,
        to_seq: 7,
        rows: 7,
        head_hash: v.headHash,
      });
      // The ciphertext carries no plaintext field names.
      expect(w.objects.get(dataKey)!.body.includes(Buffer.from('mallory'))).toBe(false);
      const [ledger] = await q<{ n: string; last: string; to_seq: string; sha: string }>(
        `SELECT (SELECT count(*) FROM app.audit_exports WHERE tenant_id=$1)::text n,
                (SELECT last_exported_seq FROM app.audit_chain_heads WHERE tenant_id=$1)::text last,
                (SELECT to_seq FROM app.audit_exports WHERE tenant_id=$1)::text to_seq,
                (SELECT encode(object_sha256,'hex') FROM app.audit_exports WHERE tenant_id=$1) sha`,
        [T],
      );
      expect(ledger).toEqual({ n: '1', last: '7', to_seq: '7', sha: manifest.object_sha256 });
      // Retention comes from ref.retention_policies (8 years seed) and is passed to Object Lock.
      const ret = w.objects.get(dataKey)!.retention as { mode: string; retainUntil: Date };
      expect(ret.mode).toBe('GOVERNANCE');
      expect(ret.retainUntil.getUTCFullYear()).toBe(new Date().getUTCFullYear() + 8);
    });

    it('is incremental and chunked: a second run exports only new rows, chained from the previous head', async () => {
      const T = await seed(5);
      const w = worm();
      const first = await exportTenantAudit(exp(w.store, 2), T);
      expect(first.map((r) => [r.fromSeq, r.toSeq])).toEqual([
        [1, 2],
        [3, 4],
        [5, 5],
      ]);
      expect(await exportTenantAudit(exp(w.store, 2), T)).toEqual([]);
      for (let i = 5; i < 8; i++) await record(T, i);
      await drainTenantChain(deps, T);
      const more = await exportTenantAudit(exp(w.store, 2), T);
      expect(more.map((r) => [r.fromSeq, r.toSeq])).toEqual([
        [6, 7],
        [8, 8],
      ]);
      const m = JSON.parse(w.objects.get(manifestObjectKey(T, 6, 7))!.body.toString());
      const prev = JSON.parse(w.objects.get(manifestObjectKey(T, 3, 4))!.body.toString());
      expect(m.prev_hash).not.toBe(prev.head_hash); // 6 follows 5, not 4
      const m5 = JSON.parse(w.objects.get(manifestObjectKey(T, 5, 5))!.body.toString());
      expect(m.prev_hash).toBe(m5.head_hash);
    });

    it('crash between the WORM write and the ledger insert: retry adopts the existing objects (write-once, no duplicate, no conflict)', async () => {
      const T = await seed(4);
      const w = worm();
      // Simulate the crash: objects written, ledger not.
      // First call: snapshot tx passes, ledger tx throws.
      let calls = 0;
      const flaky: AuditTenantTx = async (ctx, fn) => {
        calls += 1;
        if (calls === 2) throw new Error('crash before ledger insert');
        return tenantTx(ctx, fn);
      };
      await expect(exportTenantAudit({ ...exp(w.store), tenantTx: flaky }, T)).rejects.toThrow(
        'crash',
      );
      expect(w.objects.size).toBe(2);
      const res = await exportTenantAudit(exp(w.store), T); // fresh ciphertext differs -> adoption path
      expect(res.map((r) => r.exported)).toEqual([true]);
      expect(w.objects.size).toBe(2);
      expect(
        (
          await q<{ n: string }>('SELECT count(*) n FROM app.audit_exports WHERE tenant_id=$1', [T])
        )[0]!.n,
      ).toBe('1');
    });

    it('a different object already at the WORM key is a loud conflict, nothing is recorded', async () => {
      const T = await seed(3);
      const w = worm();
      w.objects.set(exportObjectKey(T, 1, 3), {
        body: await cipher.encrypt(T, Buffer.from('forged')),
        retention: null,
      });
      await expect(exportTenantAudit(exp(w.store), T)).rejects.toMatchObject({
        code: 'OBJECT_CONFLICT',
      });
      expect(
        (
          await q<{ n: string }>('SELECT count(*) n FROM app.audit_exports WHERE tenant_id=$1', [T])
        )[0]!.n,
      ).toBe('0');
    });

    it('tampered chain: nothing is written to WORM or the ledger (CHAIN_INTEGRITY)', async () => {
      const T = await seed(5);
      const c = await admin.connect();
      try {
        await c.query('ALTER TABLE app.audit_events DISABLE TRIGGER audit_events_immutable');
        await c.query(
          "UPDATE app.audit_events SET actor_id='mallory' WHERE tenant_id=$1 AND seq=2",
          [T],
        );
        await c.query('ALTER TABLE app.audit_events ENABLE TRIGGER audit_events_immutable');
      } finally {
        c.release();
      }
      const w = worm();
      await expect(exportTenantAudit(exp(w.store), T)).rejects.toBeInstanceOf(AuditExportError);
      expect(w.objects.size).toBe(0);
      expect(
        (
          await q<{ n: string }>('SELECT count(*) n FROM app.audit_exports WHERE tenant_id=$1', [T])
        )[0]!.n,
      ).toBe('0');
    });

    it('tenant isolation: a tenant export never contains another tenant rows; ledger rows are RLS-isolated', async () => {
      const T1 = await seed(3);
      const T2 = await seed(2);
      const w = worm();
      await exportTenantAudit(exp(w.store), T1);
      await exportTenantAudit(exp(w.store), T2);
      const plain1 = (
        await cipher.decrypt(T1, w.objects.get(exportObjectKey(T1, 1, 3))!.body)
      ).toString();
      expect(plain1.includes(T2)).toBe(false);
      const seen = await tenantTx(
        ctxFor(T1),
        async (tx) =>
          tx.$queryRaw<{ tenant_id: string }[]>`SELECT tenant_id::text FROM app.audit_exports`,
      );
      expect(seen.map((r) => r.tenant_id)).toEqual([T1]);
      // decrypting under the wrong tenant is refused by the cipher binding
      await expect(
        cipher.decrypt(T2, w.objects.get(exportObjectKey(T1, 1, 3))!.body),
      ).rejects.toThrow();
    });

    it('the ledger is append-only: app_rw cannot UPDATE or DELETE app.audit_exports', async () => {
      const T = await seed(1);
      await exportTenantAudit(exp(worm().store), T);
      await expect(
        tenantTx(ctxFor(T), async (tx) => tx.$executeRaw`UPDATE app.audit_exports SET to_seq = 99`),
      ).rejects.toThrow();
      await expect(
        tenantTx(ctxFor(T), async (tx) => tx.$executeRaw`DELETE FROM app.audit_exports`),
      ).rejects.toThrow();
    });
  });

  describe('platform chain (PA-1 inline, genesis seeded by 0015)', () => {
    const input = (i: number) => ({
      actorType: 'PLATFORM_OPERATOR' as const,
      actorId: 'op-1',
      action: 'tenant.state.change',
      targetTenantId: A,
      resourceType: 'tenant',
      resourceId: A,
      detail: { to: 'SUSPENDED', i },
      correlationId: `c-${i}`,
      sourceIp: '198.51.100.7',
    });

    it('genesis head exists: seq 0, 32 zero bytes', async () => {
      const [h] = await q<{ last_seq: string; last_hash: string }>(
        "SELECT last_seq, encode(last_hash,'hex') last_hash FROM control.platform_audit_head WHERE id=1",
      );
      expect(h).toEqual({ last_seq: '0', last_hash: '00'.repeat(32) });
    });

    it('serial appends form a verifiable chain from genesis', async () => {
      for (let i = 0; i < 3; i++) await platformTx((tx) => appendPlatformAudit(tx, input(i)));
      const chain = await readPlatformChain();
      expect(chain.map((l) => l.row.seq)).toEqual([1, 2, 3]);
      expect(chain[0]!.prev_hash).toBe('00'.repeat(32));
      expect(verifyChain(chain)).toMatchObject({ ok: true, checked: 3 });
    });

    it('25 concurrent appends serialise on the head lock: contiguous seq, valid chain, head matches', async () => {
      await Promise.all(
        Array.from({ length: 25 }, (_, i) =>
          platformTx((tx) => appendPlatformAudit(tx, input(10 + i))),
        ),
      );
      const chain = await readPlatformChain();
      expect(chain).toHaveLength(28);
      expect(verifyChain(chain)).toMatchObject({ ok: true, checked: 28 });
      const [h] = await q<{ last_seq: string; last_hash: string }>(
        "SELECT last_seq, encode(last_hash,'hex') last_hash FROM control.platform_audit_head WHERE id=1",
      );
      expect(h).toEqual({ last_seq: '28', last_hash: chain[27]!.hash });
    });

    it('a rolled-back transaction leaves neither an event nor a head change', async () => {
      await expect(
        platformTx(async (tx) => {
          await appendPlatformAudit(tx, input(500));
          throw new Error('rollback me');
        }),
      ).rejects.toThrow('rollback me');
      expect(await readPlatformChain()).toHaveLength(28);
      expect(verifyChain(await readPlatformChain()).ok).toBe(true);
    });

    it('validation: empty fields are rejected; control_rw cannot update or delete events', async () => {
      await expect(
        platformTx((tx) => appendPlatformAudit(tx, { ...input(1), actorId: ' ' })),
      ).rejects.toThrow(/actorId/);
      await expect(
        controlRw.query("UPDATE control.platform_audit_events SET actor_id='x'"),
      ).rejects.toThrow();
      await expect(controlRw.query('DELETE FROM control.platform_audit_events')).rejects.toThrow();
    });

    it('tampering with a stored detail is detected', async () => {
      const chain = await readPlatformChain();
      const bad = chain.map((l, i) =>
        i === 10 ? { ...l, row: { ...l.row, detail: { to: 'ACTIVE' } } } : l,
      );
      expect(verifyChain(bad).firstBad).toEqual({ seq: 11, reason: 'HASH' });
    });
  });
});
