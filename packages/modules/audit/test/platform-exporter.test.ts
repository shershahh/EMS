// JOB-009 `audit.platform.chain_export` core (R0 LLD §9.2, §6.5, DB-024, TEST-030) over fakes: an in-memory
// control.platform_audit_* "database" behind PlatformTxRunner and an in-memory write-once WORM store.
import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { GENESIS_HASH, chainHash, type PlatformAuditRow } from '../domain/canonical.js';
import { AuditExportError } from '../application/exporter.js';
import {
  exportPlatformAudit,
  exportPlatformChunk,
  platformExportObjectKey,
  platformManifestObjectKey,
  type PlatformExportManifest,
} from '../application/platform-exporter.js';
import type { PlatformTx, PlatformTxRunner, WormObjectStore } from '../ports/index.js';

interface Ev {
  row: PlatformAuditRow;
  prev_hash: string;
  hash: string;
}

function buildChain(n: number): Ev[] {
  const out: Ev[] = [];
  let prev: Buffer = GENESIS_HASH;
  for (let seq = 1; seq <= n; seq++) {
    const row: PlatformAuditRow = {
      seq,
      actor_type: 'PLATFORM_OPERATOR',
      actor_id: 'op-1',
      action: 'platform.tenant.suspend',
      target_tenant_id: null,
      resource_type: 'tenant',
      resource_id: `t-${String(seq)}`,
      detail: { n: seq },
      correlation_id: `corr-${String(seq)}`,
      source_ip: null,
      at: `2026-05-01T00:00:${String(seq).padStart(2, '0')}.000000Z`,
    };
    const h = chainHash(prev, row);
    out.push({ row, prev_hash: prev.toString('hex'), hash: h.toString('hex') });
    prev = h;
  }
  return out;
}

class FakeDb {
  lastExported = 0;
  headMissing = false;
  retention: 'present' | 'null' | 'missing' = 'present';
  updates: number[] = [];
  txCount = 0;
  constructor(public events: Ev[]) {}

  readonly runner: PlatformTxRunner = async (fn) => {
    this.txCount++;
    const tx: PlatformTx = {
      query: (sql: string, params: unknown[] = []) => {
        const rows = this.handle(sql, params);
        return Promise.resolve({ rows: rows as never[] });
      },
    };
    return fn(tx);
  };

  private handle(sql: string, params: unknown[]): unknown[] {
    if (sql.includes('UPDATE control.platform_audit_head')) {
      this.lastExported = params[0] as number;
      this.updates.push(this.lastExported);
      return [];
    }
    if (sql.includes('FROM control.platform_audit_head'))
      return this.headMissing ? [] : [{ last_exported_seq: String(this.lastExported) }];
    if (sql.includes('SELECT encode(hash')) {
      const e = this.events.find((x) => x.row.seq === params[0]);
      return e ? [{ h: e.hash }] : [];
    }
    if (sql.includes('FROM control.platform_audit_events')) {
      const [after, limit] = params as [number, number];
      return this.events
        .filter((e) => e.row.seq > after)
        .slice(0, limit)
        .map((e) => ({
          ...e.row,
          seq: String(e.row.seq),
          prev_hash: e.prev_hash,
          hash: e.hash,
        }));
    }
    if (sql.includes('ref.retention_policies')) {
      expect(params).toEqual(['platform_security_audit']);
      if (this.retention === 'missing') return [];
      return [{ until: this.retention === 'null' ? null : new Date('2033-01-01T00:00:00Z') }];
    }
    throw new Error(`unexpected SQL: ${sql}`);
  }
}

class FakeStore implements WormObjectStore {
  readonly providerId = 'fake';
  objects = new Map<string, Buffer>();
  puts: { key: string; opts: Parameters<WormObjectStore['put']>[2] }[] = [];
  onPut: (() => void) | undefined;
  put(key: string, body: Uint8Array, opts: Parameters<WormObjectStore['put']>[2]) {
    this.puts.push({ key, opts });
    this.onPut?.();
    if (this.objects.has(key)) return Promise.resolve('EXISTS' as const);
    this.objects.set(key, Buffer.from(body));
    return Promise.resolve('CREATED' as const);
  }
  get(key: string): Promise<Buffer> {
    const b = this.objects.get(key);
    return b ? Promise.resolve(b) : Promise.reject(new Error('missing'));
  }
}

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const setup = (n: number) => {
  const db = new FakeDb(buildChain(n));
  const store = new FakeStore();
  return { db, store, deps: { tx: db.runner, store, wormMode: 'GOVERNANCE' as const } };
};

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(AuditExportError);
    return (e as AuditExportError).code;
  }
  throw new Error('expected AuditExportError');
}

describe('platform chain export (JOB-009)', () => {
  it('exports the chunk: NDJSON + manifest at the WORM keys with the manifest fields', async () => {
    const { db, store, deps } = setup(3);
    const r = await exportPlatformChunk(deps);
    expect(r).toMatchObject({ exported: true, fromSeq: 1, toSeq: 3 });

    const dk = platformExportObjectKey(1, 3);
    const mk = platformManifestObjectKey(1, 3);
    expect(dk).toBe('WORM/platform-audit/000000000001-000000000003.ndjson');
    expect(mk).toBe('WORM/platform-audit/000000000001-000000000003.manifest.json');
    expect(r.objectKey).toBe(dk);
    expect([...store.objects.keys()].sort()).toEqual([dk, mk].sort());

    const nd = store.objects.get(dk)!.toString('utf8');
    const lines = nd.trimEnd().split('\n');
    expect(nd.endsWith('\n')).toBe(true);
    expect(lines).toHaveLength(3);
    const first = JSON.parse(lines[0]!) as Record<string, unknown>;
    expect(Object.keys(first)).toEqual([...Object.keys(first)].sort());
    expect(first['prev_hash']).toBe('00'.repeat(32));
    expect(first['hash']).toBe(db.events[0]!.hash);

    const manifest = JSON.parse(store.objects.get(mk)!.toString('utf8')) as PlatformExportManifest;
    expect(manifest).toEqual({
      version: 1,
      chain: 'platform',
      from_seq: 1,
      to_seq: 3,
      rows: 3,
      prev_hash: '00'.repeat(32),
      head_hash: db.events[2]!.hash,
      sha256: sha(store.objects.get(dk)!),
    });
  });

  it('uses the write-once WORM retention from the policy and the configured mode', async () => {
    const { store, deps } = setup(2);
    await exportPlatformChunk(deps);
    for (const p of store.puts) {
      expect(p.opts.retention.mode).toBe('GOVERNANCE');
      expect(p.opts.retention.retainUntil.toISOString()).toBe('2033-01-01T00:00:00.000Z');
    }
    expect(store.puts.map((p) => p.opts.contentType)).toEqual([
      'application/x-ndjson',
      'application/json',
    ]);
  });

  it('advances last_exported_seq exactly once, to the chunk end', async () => {
    const { db, deps } = setup(4);
    await exportPlatformChunk(deps);
    expect(db.updates).toEqual([4]);
    expect(db.lastExported).toBe(4);
  });

  it('reports NOTHING_PENDING and writes nothing when the chain is fully exported', async () => {
    const { db, store, deps } = setup(2);
    db.lastExported = 2;
    const r = await exportPlatformChunk(deps);
    expect(r).toMatchObject({ exported: false, skipped: 'NOTHING_PENDING', objectKey: null });
    expect(store.puts).toHaveLength(0);
    expect(db.updates).toHaveLength(0);
  });

  it('reports NOTHING_PENDING when the head row does not exist', async () => {
    const { db, store, deps } = setup(2);
    db.headMissing = true;
    expect((await exportPlatformChunk(deps)).skipped).toBe('NOTHING_PENDING');
    expect(store.puts).toHaveLength(0);
  });

  it('honours the chunk size and exportPlatformAudit drains all chunks in order', async () => {
    const { db, store, deps } = setup(5);
    const first = await exportPlatformChunk({ ...deps, chunkRows: 2 });
    expect(first).toMatchObject({ fromSeq: 1, toSeq: 2 });
    expect(db.lastExported).toBe(2);

    const rest = await exportPlatformAudit({ ...deps, chunkRows: 2 });
    expect(rest.map((r) => [r.fromSeq, r.toSeq])).toEqual([
      [3, 4],
      [5, 5],
    ]);
    expect(db.updates).toEqual([2, 4, 5]);
    // Second chunk chains from the previous export head.
    const m = JSON.parse(
      store.objects.get(platformManifestObjectKey(3, 4))!.toString('utf8'),
    ) as PlatformExportManifest;
    expect(m.prev_hash).toBe(db.events[1]!.hash);
    expect(m.rows).toBe(2);
  });

  it('tamper in the chunk: loud CHAIN_INTEGRITY and nothing is written or advanced', async () => {
    const { db, store, deps } = setup(3);
    db.events[1] = {
      ...db.events[1]!,
      row: { ...db.events[1]!.row, action: 'platform.tenant.delete' },
    };
    expect(await codeOf(exportPlatformChunk(deps))).toBe('CHAIN_INTEGRITY');
    expect(store.puts).toHaveLength(0);
    expect(db.updates).toHaveLength(0);
  });

  it('exportPlatformAudit propagates the tamper error (not swallowed)', async () => {
    const { db, store, deps } = setup(3);
    db.events[2] = { ...db.events[2]!, hash: 'ff'.repeat(32) };
    expect(await codeOf(exportPlatformAudit(deps))).toBe('CHAIN_INTEGRITY');
    expect(store.puts).toHaveLength(0);
  });

  it('chain is re-verified from the previous head: a row not linking to it is rejected', async () => {
    const { db, store, deps } = setup(4);
    db.lastExported = 2;
    // Row 3 links to a different head than the stored hash of seq 2.
    db.events[2] = { ...db.events[2]!, prev_hash: 'aa'.repeat(32) };
    expect(await codeOf(exportPlatformChunk(deps))).toBe('CHAIN_INTEGRITY');
    expect(store.puts).toHaveLength(0);
  });

  it('a missing previous export head row is CHAIN_INTEGRITY', async () => {
    const { db, store, deps } = setup(4);
    db.lastExported = 2;
    db.events = db.events.filter((e) => e.row.seq !== 2);
    expect(await codeOf(exportPlatformChunk(deps))).toBe('CHAIN_INTEGRITY');
    expect(store.puts).toHaveLength(0);
  });

  it('a gap in seq is CHAIN_INTEGRITY', async () => {
    const { db, store, deps } = setup(4);
    db.events = db.events.filter((e) => e.row.seq !== 2);
    expect(await codeOf(exportPlatformChunk(deps))).toBe('CHAIN_INTEGRITY');
    expect(store.puts).toHaveLength(0);
  });

  it.each(['missing', 'null'] as const)(
    'RETENTION_UNDEFINED when the retention policy is %s; nothing written',
    async (mode) => {
      const { db, store, deps } = setup(2);
      db.retention = mode;
      expect(await codeOf(exportPlatformChunk(deps))).toBe('RETENTION_UNDEFINED');
      expect(store.puts).toHaveLength(0);
      expect(db.updates).toHaveLength(0);
    },
  );

  it('re-run (head not advanced, e.g. crash before bookkeeping) adopts identical objects', async () => {
    const { db, store, deps } = setup(3);
    await exportPlatformChunk(deps);
    const before = new Map(store.objects);
    db.lastExported = 0; // simulate the lost head update
    const r = await exportPlatformChunk(deps);
    expect(r).toMatchObject({ exported: true, fromSeq: 1, toSeq: 3 });
    expect(db.lastExported).toBe(3);
    expect(store.objects).toEqual(before);
  });

  it('OBJECT_CONFLICT when the existing data object differs', async () => {
    const { db, store, deps } = setup(2);
    store.objects.set(platformExportObjectKey(1, 2), Buffer.from('forged\n'));
    expect(await codeOf(exportPlatformChunk(deps))).toBe('OBJECT_CONFLICT');
    expect(db.updates).toHaveLength(0);
  });

  it('MANIFEST_CONFLICT when the existing manifest differs; head not advanced', async () => {
    const { db, store, deps } = setup(2);
    await exportPlatformChunk(deps);
    store.objects.set(platformManifestObjectKey(1, 2), Buffer.from('{"forged":true}\n'));
    db.lastExported = 0;
    db.updates.length = 0;
    expect(await codeOf(exportPlatformChunk(deps))).toBe('MANIFEST_CONFLICT');
    expect(db.updates).toHaveLength(0);
  });

  it('CONCURRENT when another exporter advanced the head; this run does not advance it', async () => {
    const { db, store, deps } = setup(3);
    store.onPut = () => {
      db.lastExported = 3; // another exporter finished meanwhile
    };
    const r = await exportPlatformChunk(deps);
    expect(r).toMatchObject({ exported: false, skipped: 'CONCURRENT', fromSeq: 1, toSeq: 3 });
    expect(db.updates).toHaveLength(0);
  });

  it('exportPlatformAudit stops after a CONCURRENT chunk', async () => {
    const { db, store, deps } = setup(4);
    store.onPut = () => {
      db.lastExported = 2;
    };
    const rs = await exportPlatformAudit({ ...deps, chunkRows: 2 });
    expect(rs).toHaveLength(1);
    expect(rs[0]!.skipped).toBe('CONCURRENT');
  });
});
