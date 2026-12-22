// JOB-009 `audit.platform.chain_export` — R0 LLD §9.2 row JOB-009 (worker, `control_rw`, concurrency 1,
// idempotency "head row"), §6.5 / DB-006 / DB-024, TRC-R0-018, TEST-030. Mirrors the tenant exporter (JOB-008):
//   rows seq > control.platform_audit_head.last_exported_seq (<= 50 000 per chunk) -> chain re-verified from the
//   previous export head (tamper => nothing is written) -> NDJSON -> write-once WORM object + plaintext manifest
//   -> head.last_exported_seq advanced under the head lock. The head row is the ledger (the LLD defines no
//   platform export table; DB-024 already carries `last_exported_seq`).
// [DERIVED, D-candidate] The LLD names no platform key hierarchy and platform audit rows hold no Class A/B
// payloads ([BP] §1.9: Class C), so the object is NOT encrypted; integrity/immutability come from Object Lock.
// Retention = ref.retention_policies('platform_security_audit') (NULL / missing => refuse).
import { createHash } from 'node:crypto';

import {
  CANONICAL_TS_SQL,
  GENESIS_HASH,
  verifyChain,
  type ChainLink,
  type PlatformAuditRow,
} from '../domain/canonical.js';
import type { PlatformTx, PlatformTxRunner, WormObjectStore } from '../ports/index.js';
import { AuditExportError, EXPORT_CHUNK_ROWS } from './exporter.js';

const RETENTION_RECORD_TYPE = 'platform_security_audit';

export interface PlatformExportDeps {
  readonly tx: PlatformTxRunner;
  readonly store: WormObjectStore;
  readonly wormMode: 'COMPLIANCE' | 'GOVERNANCE';
  readonly chunkRows?: number;
}

export interface PlatformExportResult {
  readonly exported: boolean;
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly objectKey: string | null;
  readonly skipped?: 'NOTHING_PENDING' | 'CONCURRENT';
}

const pad = (n: number): string => String(n).padStart(12, '0');
export const platformExportObjectKey = (from: number, to: number): string =>
  `WORM/platform-audit/${pad(from)}-${pad(to)}.ndjson`;
export const platformManifestObjectKey = (from: number, to: number): string =>
  `WORM/platform-audit/${pad(from)}-${pad(to)}.manifest.json`;

export interface PlatformExportManifest {
  readonly version: 1;
  readonly chain: 'platform';
  readonly from_seq: number;
  readonly to_seq: number;
  readonly rows: number;
  readonly prev_hash: string;
  readonly head_hash: string;
  /** SHA-256 of the NDJSON object (stored unencrypted). */
  readonly sha256: string;
}

const sha256 = (b: Uint8Array): Buffer => createHash('sha256').update(b).digest();

export function platformNdjsonLine(l: ChainLink<PlatformAuditRow>): string {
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
  readonly links: ChainLink<PlatformAuditRow>[];
  readonly retainUntil: Date;
}

async function snapshot(tx: PlatformTx, limit: number): Promise<Snapshot | null> {
  const head = (
    await tx.query<{ last_exported_seq: string }>(
      `SELECT last_exported_seq::text AS last_exported_seq FROM control.platform_audit_head WHERE id = 1`,
    )
  ).rows[0];
  if (!head) return null;
  const lastExported = Number(head.last_exported_seq);
  let prev = GENESIS_HASH;
  if (lastExported !== 0) {
    const h = (
      await tx.query<{ h: string }>(
        `SELECT encode(hash,'hex') AS h FROM control.platform_audit_events WHERE seq = $1`,
        [lastExported],
      )
    ).rows[0]?.h;
    if (!h)
      throw new AuditExportError('CHAIN_INTEGRITY', 'previous platform export head not found');
    prev = Buffer.from(h, 'hex');
  }
  const rows = (
    await tx.query<Record<string, unknown>>(
      `SELECT seq::text AS seq, actor_type, actor_id, action, target_tenant_id::text AS target_tenant_id,
              resource_type, resource_id, detail, correlation_id, host(source_ip) AS source_ip,
              to_char(at AT TIME ZONE 'UTC', ${CANONICAL_TS_SQL}) AS at,
              encode(prev_hash,'hex') AS prev_hash, encode(hash,'hex') AS hash
         FROM control.platform_audit_events
        WHERE seq > $1 ORDER BY seq::bigint LIMIT $2`,
      [lastExported, limit],
    )
  ).rows;
  if (rows.length === 0) return null;
  const ret = (
    await tx.query<{ until: Date | null }>(
      `SELECT (CURRENT_DATE + retention_period)::date AS until
         FROM ref.retention_policies WHERE record_type = $1`,
      [RETENTION_RECORD_TYPE],
    )
  ).rows[0];
  if (!ret?.until)
    throw new AuditExportError(
      'RETENTION_UNDEFINED',
      'no retention period for platform_security_audit',
    );
  const links = rows.map((r) => {
    const { prev_hash, hash, ...row } = r;
    return {
      row: { ...row, seq: Number(row['seq']) } as unknown as PlatformAuditRow,
      prev_hash: prev_hash as string,
      hash: hash as string,
    };
  });
  return { fromSeq: lastExported + 1, prevHash: prev, links, retainUntil: new Date(ret.until) };
}

export async function exportPlatformChunk(deps: PlatformExportDeps): Promise<PlatformExportResult> {
  const limit = deps.chunkRows ?? EXPORT_CHUNK_ROWS;
  const snap = await deps.tx((tx) => snapshot(tx, limit));
  if (!snap)
    return { exported: false, fromSeq: 0, toSeq: 0, objectKey: null, skipped: 'NOTHING_PENDING' };

  const v = verifyChain(snap.links, snap.prevHash, snap.fromSeq);
  if (!v.ok)
    throw new AuditExportError(
      'CHAIN_INTEGRITY',
      `platform chain verification failed at seq ${String(v.firstBad?.seq)}: ${String(v.firstBad?.reason)}`,
    );

  const last = snap.links[snap.links.length - 1]!;
  const toSeq = last.row.seq;
  const plain = Buffer.from(snap.links.map(platformNdjsonLine).join('\n') + '\n', 'utf8');
  const plainSha = sha256(plain);
  const retention = { mode: deps.wormMode, retainUntil: snap.retainUntil };
  const dataKey = platformExportObjectKey(snap.fromSeq, toSeq);

  const put = await deps.store.put(dataKey, plain, {
    sha256: plainSha,
    contentType: 'application/x-ndjson',
    retention,
  });
  if (put === 'EXISTS' && !sha256(await deps.store.get(dataKey)).equals(plainSha))
    throw new AuditExportError('OBJECT_CONFLICT', `WORM object differs at ${dataKey}`);

  const manifest: PlatformExportManifest = {
    version: 1,
    chain: 'platform',
    from_seq: snap.fromSeq,
    to_seq: toSeq,
    rows: snap.links.length,
    prev_hash: snap.prevHash.toString('hex'),
    head_hash: last.hash,
    sha256: plainSha.toString('hex'),
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest) + '\n', 'utf8');
  const mKey = platformManifestObjectKey(snap.fromSeq, toSeq);
  const mPut = await deps.store.put(mKey, manifestBytes, {
    sha256: sha256(manifestBytes),
    contentType: 'application/json',
    retention,
  });
  if (mPut === 'EXISTS' && !(await deps.store.get(mKey)).equals(manifestBytes))
    throw new AuditExportError('MANIFEST_CONFLICT', `WORM manifest differs at ${mKey}`);

  const recorded = await deps.tx(async (tx) => {
    const head = (
      await tx.query<{ last_exported_seq: string }>(
        `SELECT last_exported_seq::text AS last_exported_seq FROM control.platform_audit_head WHERE id = 1 FOR UPDATE`,
      )
    ).rows[0];
    if (!head || Number(head.last_exported_seq) !== snap.fromSeq - 1) return false;
    await tx.query(`UPDATE control.platform_audit_head SET last_exported_seq = $1 WHERE id = 1`, [
      toSeq,
    ]);
    return true;
  });
  return recorded
    ? { exported: true, fromSeq: snap.fromSeq, toSeq, objectKey: dataKey }
    : { exported: false, fromSeq: snap.fromSeq, toSeq, objectKey: dataKey, skipped: 'CONCURRENT' };
}

/** Exports every pending chunk (JOB-009 body). */
export async function exportPlatformAudit(
  deps: PlatformExportDeps,
): Promise<PlatformExportResult[]> {
  const out: PlatformExportResult[] = [];
  for (;;) {
    const r = await exportPlatformChunk(deps);
    if (r.skipped === 'NOTHING_PENDING') return out;
    out.push(r);
    if (!r.exported) return out;
  }
}
