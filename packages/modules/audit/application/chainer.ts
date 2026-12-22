// Tenant audit chainer — R0 LLD §5.4.5 (JOB-007 body, LLD-R0-ADR-007). Per tenant, one TenantTx per batch:
//   pg_advisory_xact_lock(tenant) -> lock the audit_chain_heads row -> read pending rows ordered by
//   (staged_at, id) LIMIT 500 -> seq = last_seq+1.. , hash = SHA-256(prev_hash ‖ JCS(canonical row)) ->
//   INSERT into audit_events -> DELETE the chained pending rows -> UPDATE the head.
// The advisory lock plus the head row lock make `seq` assignment serial per tenant; a second chainer
// either waits on the head lock or exits on the advisory lock (never double-assigns a seq).
// Row timestamps are formatted by PostgreSQL (microseconds, A1) and the audit_events row is inserted
// FROM audit_pending, so `at` is copied bit-exactly and the hash covers exactly what is stored.
import { tenantContext, uuidv7 } from '@ems/kernel';

import {
  CANONICAL_TS_SQL,
  GENESIS_HASH,
  chainHash,
  type TenantAuditRow,
} from '../domain/canonical.js';
import type { AuditTenantTx } from '../ports/index.js';

export const CHAIN_BATCH_SIZE = 500;
export const CHAINER_ACTOR_ID = 'system:audit-chainer';

interface PendingRow {
  id: string;
  actor_type: string;
  actor_id: string;
  action: string;
  resource_type: string;
  resource_id: string;
  before_hash: string | null;
  after_hash: string | null;
  sensitive_read: boolean;
  fields_read: string[] | null;
  reason: string | null;
  correlation_id: string;
  source_channel: string;
  client_ip_enc: string | null;
  user_agent_sha256: string | null;
  at_text: string;
}

export interface ChainBatchResult {
  readonly chained: number;
  readonly lastSeq: number;
  readonly headHash: string;
  /** false when another chainer held the tenant lock (nothing done). */
  readonly acquired: boolean;
}

/** Chains one batch of pending rows for `tenantId`. Call again until `chained` is 0 to drain. */
export async function chainTenantBatch(
  deps: { readonly tenantTx: AuditTenantTx; readonly newId?: () => string },
  tenantId: string,
): Promise<ChainBatchResult> {
  const newId = deps.newId ?? uuidv7;
  const ctx = tenantContext({
    tenantId,
    actor: { type: 'SYSTEM', id: CHAINER_ACTOR_ID },
    source: 'SCHEDULER',
    correlationId: `chain-${newId()}`,
    requestId: newId(),
  });
  return deps.tenantTx(ctx, async (tx) => {
    const lock = await tx.$queryRaw<{ ok: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${tenantId}::text || ':audit-chain', 0)) AS ok`;
    if (!lock[0]?.ok) return { chained: 0, lastSeq: 0, headHash: '', acquired: false };

    await tx.$executeRaw`
      INSERT INTO app.audit_chain_heads (tenant_id) VALUES (${tenantId}::uuid) ON CONFLICT DO NOTHING`;
    const head = (
      await tx.$queryRaw<{ last_seq: string | number; last_hash: string }[]>`
        SELECT last_seq, encode(last_hash, 'hex') AS last_hash
          FROM app.audit_chain_heads WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`
    )[0];
    if (!head) throw new Error('audit chain head missing after insert');
    let seq = Number(head.last_seq);
    let prev: Buffer = Buffer.from(head.last_hash, 'hex');

    const pending = await tx.$queryRaw<PendingRow[]>`
      SELECT id, actor_type, actor_id, action, resource_type, resource_id,
             encode(before_hash, 'hex') AS before_hash, encode(after_hash, 'hex') AS after_hash,
             sensitive_read, fields_read, reason, correlation_id, source_channel,
             encode(client_ip_enc, 'hex') AS client_ip_enc, encode(user_agent_sha256, 'hex') AS user_agent_sha256,
             to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_text
        FROM app.audit_pending
       WHERE tenant_id = ${tenantId}::uuid
       ORDER BY staged_at, id
       LIMIT ${CHAIN_BATCH_SIZE}`;
    if (pending.length === 0)
      return { chained: 0, lastSeq: seq, headHash: prev.toString('hex'), acquired: true };

    const ids: string[] = [];
    const seqs: number[] = [];
    const prevs: string[] = [];
    const hashes: string[] = [];
    for (const p of pending) {
      seq += 1;
      const row: TenantAuditRow = {
        tenant_id: tenantId,
        seq,
        actor_type: p.actor_type,
        actor_id: p.actor_id,
        action: p.action,
        resource_type: p.resource_type,
        resource_id: p.resource_id,
        before_hash: p.before_hash,
        after_hash: p.after_hash,
        sensitive_read: p.sensitive_read,
        fields_read: p.fields_read,
        reason: p.reason,
        correlation_id: p.correlation_id,
        source_channel: p.source_channel,
        client_ip_enc: p.client_ip_enc,
        user_agent_sha256: p.user_agent_sha256,
        at: p.at_text,
      };
      const hash = chainHash(prev, row);
      ids.push(p.id);
      seqs.push(seq);
      prevs.push(prev.toString('hex'));
      hashes.push(hash.toString('hex'));
      prev = hash;
    }

    await tx.$executeRaw`
      INSERT INTO app.audit_events
        (tenant_id, seq, actor_type, actor_id, action, resource_type, resource_id, before_hash, after_hash,
         sensitive_read, fields_read, reason, correlation_id, source_channel, client_ip_enc, user_agent_sha256,
         prev_hash, hash, at)
      SELECT p.tenant_id, c.seq, p.actor_type, p.actor_id, p.action, p.resource_type, p.resource_id, p.before_hash,
             p.after_hash, p.sensitive_read, p.fields_read, p.reason, p.correlation_id, p.source_channel,
             p.client_ip_enc, p.user_agent_sha256, decode(c.prev_hash, 'hex'), decode(c.hash, 'hex'), p.at
        FROM unnest(${ids}::uuid[], ${seqs}::bigint[], ${prevs}::text[], ${hashes}::text[]) AS c(id, seq, prev_hash, hash)
        JOIN app.audit_pending p ON p.tenant_id = ${tenantId}::uuid AND p.id = c.id`;
    const deleted = await tx.$executeRaw`
      DELETE FROM app.audit_pending WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${ids}::uuid[])`;
    if (deleted !== ids.length)
      throw new Error('audit chainer: pending rows changed during the batch');
    await tx.$executeRaw`
      UPDATE app.audit_chain_heads
         SET last_seq = ${seq}, last_hash = decode(${prev.toString('hex')}, 'hex'), last_chained_at = now()
       WHERE tenant_id = ${tenantId}::uuid`;
    return { chained: ids.length, lastSeq: seq, headHash: prev.toString('hex'), acquired: true };
  });
}

/** Drains the tenant's pending rows (JOB-007 loop). */
export async function drainTenantChain(
  deps: { readonly tenantTx: AuditTenantTx; readonly newId?: () => string },
  tenantId: string,
  maxBatches = 20,
): Promise<{ chained: number; batches: number }> {
  let chained = 0;
  let batches = 0;
  for (; batches < maxBatches; batches++) {
    const r = await chainTenantBatch(deps, tenantId);
    if (!r.acquired || r.chained === 0) break;
    chained += r.chained;
  }
  return { chained, batches };
}

export { CANONICAL_TS_SQL, GENESIS_HASH };
