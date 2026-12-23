// JOB-008 `audit.export.tenant` — R0 LLD §5.4.5 "Export", §13.4, §9.2 (idempotency: `audit_exports
// UNIQUE(tenant, from_seq)` + WORM key per range).
//   rows seq > last_exported_seq (≤ 50 000 per chunk) -> chain re-verified from the previous export head
//   (tamper => nothing is exported) -> NDJSON (one canonical row + prev_hash + hash per line) -> encrypted
//   under tenant KEK-B -> WORM object `WORM/audit/{tenant}/{from}-{to}.ndjson.enc` + plaintext manifest
//   `{tenant_id, from_seq, to_seq, rows, prev_hash, head_hash, sha256, object_sha256}` (ids and hashes
//   only, no values) -> audit_exports row + head.last_exported_seq in one TenantTx.
// Retention = ref.retention_policies('tenant_audit_chain') (NULL / missing => refuse). Object Lock mode is
// a deployment input: COMPLIANCE in production, GOVERNANCE elsewhere (§R-05, OPEN-R0-06).
// Crash safety: objects are write-once; a re-run that finds its objects verifies them (decrypts, compares
// the plaintext digest / manifest bytes) and adopts them, so retry after a crash between the WORM write
// and the ledger insert converges. A foreign or different object at the key is a loud conflict.
import { createHash } from 'node:crypto';

import { tenantContext, uuidv7 } from '@ems/kernel';

import {
  CANONICAL_TS_SQL,
  GENESIS_HASH,
  verifyChain,
  type ChainLink,
  type TenantAuditRow,
} from '../domain/canonical.js';
import type { AuditTenantTx, ExportCipher, WormObjectStore } from '../ports/index.js';

export const EXPORT_CHUNK_ROWS = 50_000;
export const EXPORTER_ACTOR_ID = 'system:audit-exporter';
const RETENTION_RECORD_TYPE = 'tenant_audit_chain';

export type AuditExportErrorCode =
  'CHAIN_INTEGRITY' | 'RETENTION_UNDEFINED' | 'OBJECT_CONFLICT' | 'MANIFEST_CONFLICT';

export class AuditExportError extends Error {
  constructor(
    readonly code: AuditExportErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AuditExportError';
  }
}

export interface ExportDeps {
  readonly tenantTx: AuditTenantTx;
  readonly cipher: ExportCipher;
  readonly store: WormObjectStore;
  readonly wormMode: 'COMPLIANCE' | 'GOVERNANCE';
  readonly chunkRows?: number;
  readonly newId?: () => string;
}

export interface ExportResult {
  readonly exported: boolean;
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly objectKey: string | null;
  /** `CONCURRENT`: another exporter advanced the ledger first (its objects are identical). */
  readonly skipped?: 'NOTHING_PENDING' | 'CONCURRENT';
}

export const exportObjectKey = (tenantId: string, from: number, to: number): string =>
  `WORM/audit/${tenantId}/${String(from).padStart(12, '0')}-${String(to).padStart(12, '0')}.ndjson.enc`;
export const manifestObjectKey = (tenantId: string, from: number, to: number): string =>
  exportObjectKey(tenantId, from, to).replace(/\.ndjson\.enc$/, '.manifest.json');

export interface ExportManifest {
  readonly version: 1;
  readonly tenant_id: string;
  readonly from_seq: number;
  readonly to_seq: number;
  readonly rows: number;
  readonly prev_hash: string;
  readonly head_hash: string;
  /** SHA-256 of the plaintext NDJSON. */
  readonly sha256: string;
  /** SHA-256 of the stored (encrypted) object. */
  readonly object_sha256: string;
}

const sha256 = (b: Uint8Array): Buffer => createHash('sha256').update(b).digest();

/** One NDJSON line: keys in fixed (sorted) order so the file is reproducible. */
export function ndjsonLine(l: ChainLink<TenantAuditRow>): string {
  const o: Record<string, unknown> = { ...l.row, prev_hash: l.prev_hash, hash: l.hash };
  return JSON.stringify(
    Object.fromEntries(
      Object.keys(o)
        .sort()
        .map((k) => [k, o[k]]),
    ),
  );
}

interface Snapshot {
  readonly fromSeq: number;
  readonly prevHash: Buffer;
  readonly links: ChainLink<TenantAuditRow>[];
  readonly retainUntil: Date;
}

export async function exportTenantChunk(deps: ExportDeps, tenantId: string): Promise<ExportResult> {
  const newId = deps.newId ?? uuidv7;
  const ctx = tenantContext({
    tenantId,
    actor: { type: 'SYSTEM', id: EXPORTER_ACTOR_ID },
    source: 'SCHEDULER',
    correlationId: `export-${newId()}`,
    requestId: newId(),
  });
  const limit = deps.chunkRows ?? EXPORT_CHUNK_ROWS;

  const snap = await deps.tenantTx(ctx, async (tx): Promise<Snapshot | null> => {
    const head = (
      await tx.$queryRaw<{ last_exported_seq: string }[]>`
        SELECT last_exported_seq::text FROM app.audit_chain_heads WHERE tenant_id = ${tenantId}::uuid`
    )[0];
    if (!head) return null;
    const lastExported = Number(head.last_exported_seq);
    const prev =
      lastExported === 0
        ? GENESIS_HASH
        : Buffer.from(
            (
              await tx.$queryRaw<{ h: string }[]>`
                SELECT encode(head_hash,'hex') AS h FROM app.audit_exports
                 WHERE tenant_id = ${tenantId}::uuid AND to_seq = ${lastExported}`
            )[0]?.h ??
              (
                await tx.$queryRaw<{ h: string }[]>`
                SELECT encode(hash,'hex') AS h FROM app.audit_events
                 WHERE tenant_id = ${tenantId}::uuid AND seq = ${lastExported}`
              )[0]?.h ??
              '',
            'hex',
          );
    if (lastExported !== 0 && prev.length !== 32)
      throw new AuditExportError('CHAIN_INTEGRITY', 'previous export head not found');
    // `ORDER BY seq::bigint` below: a bare `seq` binds to the `seq::text` output alias and sorts lexicographically.
    const rows = await tx.$queryRaw<Record<string, unknown>[]>`
      SELECT tenant_id::text AS tenant_id, seq::text AS seq, actor_type, actor_id, action, resource_type,
             resource_id, encode(before_hash,'hex') AS before_hash, encode(after_hash,'hex') AS after_hash,
             sensitive_read, fields_read, reason, correlation_id, source_channel,
             encode(client_ip_enc,'hex') AS client_ip_enc,
             encode(user_agent_sha256,'hex') AS user_agent_sha256,
             to_char(at AT TIME ZONE 'UTC', ${CANONICAL_TS_SQL.slice(1, -1)}) AS at,
             encode(prev_hash,'hex') AS prev_hash, encode(hash,'hex') AS hash
        FROM app.audit_events
       WHERE tenant_id = ${tenantId}::uuid AND seq > ${lastExported}
       ORDER BY seq::bigint LIMIT ${limit}`;
    if (rows.length === 0) return null;
    const ret = (
      await tx.$queryRaw<{ until: Date | null }[]>`
        SELECT (CURRENT_DATE + retention_period)::date AS until
          FROM ref.retention_policies WHERE record_type = ${RETENTION_RECORD_TYPE}`
    )[0];
    if (!ret?.until)
      throw new AuditExportError(
        'RETENTION_UNDEFINED',
        'no retention period for tenant_audit_chain',
      );
    const links = rows.map((r) => {
      const { prev_hash, hash, ...row } = r;
      return {
        row: { ...row, seq: Number(row.seq) } as unknown as TenantAuditRow,
        prev_hash: prev_hash as string,
        hash: hash as string,
      };
    });
    return { fromSeq: lastExported + 1, prevHash: prev, links, retainUntil: new Date(ret.until) };
  });
  if (!snap)
    return { exported: false, fromSeq: 0, toSeq: 0, objectKey: null, skipped: 'NOTHING_PENDING' };

  // Tamper check before anything is written to WORM: the chunk must chain from the previous export head.
  const v = verifyChain(snap.links, snap.prevHash, snap.fromSeq);
  if (!v.ok)
    throw new AuditExportError(
      'CHAIN_INTEGRITY',
      `chain verification failed at seq ${String(v.firstBad?.seq)}: ${String(v.firstBad?.reason)}`,
    );

  const last = snap.links[snap.links.length - 1]!;
  const toSeq = last.row.seq;
  const plain = Buffer.from(snap.links.map(ndjsonLine).join('\n') + '\n', 'utf8');
  const plainSha = sha256(plain);
  const retention = { mode: deps.wormMode, retainUntil: snap.retainUntil };
  const dataKey = exportObjectKey(tenantId, snap.fromSeq, toSeq);

  let cipherText = await deps.cipher.encrypt(tenantId, plain);
  let objectSha = sha256(cipherText);
  const put = await deps.store.put(dataKey, cipherText, {
    sha256: objectSha,
    contentType: 'application/octet-stream',
    retention,
  });
  if (put === 'EXISTS') {
    // Adopt a previous run's object only if it decrypts to exactly this chunk.
    cipherText = await deps.store.get(dataKey);
    const same = await deps.cipher.decrypt(tenantId, cipherText).then(
      (p) => sha256(p).equals(plainSha),
      () => false,
    );
    if (!same) throw new AuditExportError('OBJECT_CONFLICT', `WORM object differs at ${dataKey}`);
    objectSha = sha256(cipherText);
  }

  const manifest: ExportManifest = {
    version: 1,
    tenant_id: tenantId,
    from_seq: snap.fromSeq,
    to_seq: toSeq,
    rows: snap.links.length,
    prev_hash: snap.prevHash.toString('hex'),
    head_hash: last.hash,
    sha256: plainSha.toString('hex'),
    object_sha256: objectSha.toString('hex'),
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest) + '\n', 'utf8');
  const mKey = manifestObjectKey(tenantId, snap.fromSeq, toSeq);
  const mPut = await deps.store.put(mKey, manifestBytes, {
    sha256: sha256(manifestBytes),
    contentType: 'application/json',
    retention,
  });
  if (mPut === 'EXISTS' && !(await deps.store.get(mKey)).equals(manifestBytes))
    throw new AuditExportError('MANIFEST_CONFLICT', `WORM manifest differs at ${mKey}`);

  const id = newId();
  const recorded = await deps.tenantTx(ctx, async (tx) => {
    const head = (
      await tx.$queryRaw<{ last_exported_seq: string }[]>`
        SELECT last_exported_seq::text FROM app.audit_chain_heads
         WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`
    )[0];
    if (!head || Number(head.last_exported_seq) !== snap.fromSeq - 1) return false;
    await tx.$executeRaw`
      INSERT INTO app.audit_exports
        (tenant_id, id, from_seq, to_seq, head_hash, object_key, worm_provider, object_sha256, retain_until)
      VALUES (${tenantId}::uuid, ${id}::uuid, ${snap.fromSeq}, ${toSeq}, decode(${last.hash}, 'hex'),
              ${dataKey}, ${deps.store.providerId}, decode(${manifest.object_sha256}, 'hex'),
              ${snap.retainUntil}::date)`;
    await tx.$executeRaw`
      UPDATE app.audit_chain_heads SET last_exported_seq = ${toSeq}, last_exported_at = now()
       WHERE tenant_id = ${tenantId}::uuid`;
    return true;
  });
  return recorded
    ? { exported: true, fromSeq: snap.fromSeq, toSeq, objectKey: dataKey }
    : { exported: false, fromSeq: snap.fromSeq, toSeq, objectKey: dataKey, skipped: 'CONCURRENT' };
}

/** Exports every pending chunk (JOB-008 body). */
export async function exportTenantAudit(
  deps: ExportDeps,
  tenantId: string,
): Promise<ExportResult[]> {
  const out: ExportResult[] = [];
  for (;;) {
    const r = await exportTenantChunk(deps, tenantId);
    if (r.skipped === 'NOTHING_PENDING') return out;
    out.push(r);
    if (!r.exported) return out;
  }
}
