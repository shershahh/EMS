// API-046 — R0 LLD §5.4.5 / API table LLD-R0-API-046: POST /api/v1/audit/verifications {fromSeq,toSeq} -> 202 {id};
// GET .../{id} -> VerificationResult. Class BULK; permission `audit.event.verify` (checked by the controller guard).
// The verification itself runs in the worker (`runChainVerification`), never in the API process (LLD §5.4.5).
// [DERIVED] job state is held in a `VerificationStore` (Redis, 24 h) because the LLD names no table.
import { ProblemError, tenantContext, uuidv7, type TenantContext } from '@ems/kernel';

import {
  CANONICAL_TS_SQL,
  GENESIS_HASH,
  verifyChain,
  type ChainLink,
  type TenantAuditRow,
} from '../domain/canonical.js';
import type { AuditTenantTx } from '../ports/index.js';
import type {
  VerificationEnqueuer,
  VerificationRecord,
  VerificationStatus,
  VerificationStore,
} from '../ports/verification.js';
import type { AuditFacade } from './audit-facade.js';

export const VERIFY_MAX_SPAN = 1_000_000;
export const VERIFY_BATCH_ROWS = 5000;
export const VERIFY_ACTION = 'audit.event.verify';
export const VERIFY_ROWS_METRIC = 'audit.verify.rows';
export const VERIFIER_ACTOR_ID = 'system:audit-verifier';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface VerificationResult {
  readonly id: string;
  readonly status: VerificationStatus;
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly rowsChecked: number;
  readonly firstBadSeq?: number;
  readonly headHash?: string;
  readonly error?: string;
  readonly createdAt: string;
}

const bad = (path: string, message: string): ProblemError =>
  new ProblemError('VALIDATION_FAILED', { errors: [{ path, code: 'invalid', message }] });

function seqOf(name: string, v: unknown): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1)
    throw bad(name, `${name} must be a positive integer`);
  return v;
}

export interface VerificationServiceDeps {
  readonly store: VerificationStore;
  readonly enqueuer: VerificationEnqueuer;
  readonly audit: AuditFacade;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

export class VerificationService {
  constructor(private readonly d: VerificationServiceDeps) {}

  async request(
    ctx: TenantContext,
    body: { fromSeq?: unknown; toSeq?: unknown },
    opts: { readonly clientIp?: string; readonly userAgent?: string } = {},
  ): Promise<{ id: string }> {
    const fromSeq = seqOf('fromSeq', body.fromSeq);
    const toSeq = seqOf('toSeq', body.toSeq);
    if (toSeq < fromSeq) throw bad('toSeq', 'toSeq must be >= fromSeq');
    if (toSeq - fromSeq > VERIFY_MAX_SPAN)
      throw bad('toSeq', `toSeq - fromSeq must not exceed ${String(VERIFY_MAX_SPAN)}`);

    const id = (this.d.newId ?? uuidv7)();
    const record: VerificationRecord = {
      status: 'PENDING',
      fromSeq,
      toSeq,
      rowsChecked: 0,
      requestedBy: ctx.actor.id,
      createdAt: (this.d.now ?? (() => new Date()))().toISOString(),
    };
    await this.d.store.put(ctx.tenantId, id, record);
    try {
      await this.d.enqueuer.enqueue(ctx.tenantId, id, ctx.actor.id);
    } catch (e) {
      await this.d.store.put(ctx.tenantId, id, {
        ...record,
        status: 'FAILED',
        error: 'ENQUEUE_FAILED',
      });
      throw e;
    }
    // Sensitive operation: audited like API-045 (own TenantTx, field names only).
    await this.d.audit.recordSensitiveRead(ctx, {
      action: VERIFY_ACTION,
      resourceType: 'audit_verification',
      resourceId: id,
      fieldsRead: ['audit_events'],
      sourceChannel: 'API',
      ...(opts.clientIp !== undefined ? { clientIp: opts.clientIp } : {}),
      ...(opts.userAgent !== undefined ? { userAgent: opts.userAgent } : {}),
    });
    return { id };
  }

  async get(ctx: TenantContext, id: string): Promise<VerificationResult> {
    if (!UUID.test(id)) throw new ProblemError('NOT_FOUND_RESOURCE');
    const r = await this.d.store.get(ctx.tenantId, id);
    if (!r) throw new ProblemError('NOT_FOUND_RESOURCE');
    return {
      id,
      status: r.status,
      fromSeq: r.fromSeq,
      toSeq: r.toSeq,
      rowsChecked: r.rowsChecked,
      ...(r.firstBadSeq !== undefined ? { firstBadSeq: r.firstBadSeq } : {}),
      ...(r.headHash !== undefined ? { headHash: r.headHash } : {}),
      ...(r.error !== undefined ? { error: r.error } : {}),
      createdAt: r.createdAt,
    };
  }
}

// ---------------------------------------------------------------------------------------------------------
// Worker side.

export interface VerificationRunDeps {
  readonly tenantTx: AuditTenantTx;
  readonly store: VerificationStore;
  /** Emits `audit.verify.rows` (counter increment) per batch. */
  readonly onRows?: (rows: number, tenantId: string) => void;
  readonly batchRows?: number;
  readonly newId?: () => string;
}

/** Returns the final record, or null when the id is unknown (expired) — nothing to do. */
export async function runChainVerification(
  deps: VerificationRunDeps,
  tenantId: string,
  id: string,
): Promise<VerificationRecord | null> {
  const rec = await deps.store.get(tenantId, id);
  if (!rec) return null;
  if (rec.status === 'OK' || rec.status === 'FAILED') return rec; // idempotent re-delivery
  const newId = deps.newId ?? uuidv7;
  const ctx = tenantContextFor(tenantId, newId);
  const batch = Math.min(deps.batchRows ?? VERIFY_BATCH_ROWS, VERIFY_BATCH_ROWS);
  const finish = async (r: VerificationRecord): Promise<VerificationRecord> => {
    await deps.store.put(tenantId, id, r);
    return r;
  };

  try {
    let state: VerificationRecord = { ...rec, status: 'RUNNING', rowsChecked: 0 };
    await deps.store.put(tenantId, id, state);

    let prev: Buffer = GENESIS_HASH;
    if (rec.fromSeq > 1) {
      const p = await deps.tenantTx(
        ctx,
        async (tx) =>
          (
            await tx.$queryRaw<{ h: string }[]>`
              SELECT encode(hash,'hex') AS h FROM app.audit_events
               WHERE tenant_id = ${tenantId}::uuid AND seq = ${rec.fromSeq - 1}`
          )[0]?.h,
      );
      if (p === undefined)
        return await finish({
          ...state,
          status: 'FAILED',
          error: 'PREDECESSOR_MISSING',
          firstBadSeq: rec.fromSeq,
        });
      prev = Buffer.from(p, 'hex');
    }

    let next = rec.fromSeq;
    let checked = 0;
    while (next <= rec.toSeq) {
      const limit = Math.min(batch, rec.toSeq - next + 1);
      const from = next;
      const links = await deps.tenantTx(ctx, async (tx) => {
        const rows = await tx.$queryRaw<Record<string, unknown>[]>`
          SELECT tenant_id::text AS tenant_id, seq::text AS seq, actor_type, actor_id, action, resource_type,
                 resource_id, encode(before_hash,'hex') AS before_hash, encode(after_hash,'hex') AS after_hash,
                 sensitive_read, fields_read, reason, correlation_id, source_channel,
                 encode(client_ip_enc,'hex') AS client_ip_enc,
                 encode(user_agent_sha256,'hex') AS user_agent_sha256,
                 to_char(at AT TIME ZONE 'UTC', ${CANONICAL_TS_SQL.slice(1, -1)}) AS at,
                 encode(prev_hash,'hex') AS prev_hash, encode(hash,'hex') AS hash
            FROM app.audit_events
           WHERE tenant_id = ${tenantId}::uuid AND seq >= ${from}
           ORDER BY seq::bigint LIMIT ${limit}`;
        return rows.map((r): ChainLink<TenantAuditRow> => {
          const { prev_hash, hash, ...row } = r;
          return {
            row: { ...row, seq: Number(row.seq) } as unknown as TenantAuditRow,
            prev_hash: prev_hash as string,
            hash: hash as string,
          };
        });
      });
      if (links.length === 0)
        return await finish({
          ...state,
          status: 'FAILED',
          rowsChecked: checked,
          firstBadSeq: next,
          error: 'RANGE_EXCEEDS_CHAIN',
          headHash: prev.toString('hex'),
        });
      const v = verifyChain(links, prev, next);
      checked += v.checked;
      deps.onRows?.(v.checked, tenantId);
      if (!v.ok)
        return await finish({
          ...state,
          status: 'FAILED',
          rowsChecked: checked,
          headHash: v.headHash,
          ...(v.firstBad ? { firstBadSeq: v.firstBad.seq, error: v.firstBad.reason } : {}),
        });
      prev = Buffer.from(v.headHash, 'hex');
      next += links.length;
      state = { ...state, rowsChecked: checked, headHash: v.headHash };
      await deps.store.put(tenantId, id, state);
    }
    return await finish({
      ...state,
      status: 'OK',
      rowsChecked: checked,
      headHash: prev.toString('hex'),
    });
  } catch {
    // Terminal: a verification that cannot read the chain must not stay RUNNING for the caller.
    return finish({ ...rec, status: 'FAILED', error: 'VERIFY_ERROR' });
  }
}

function tenantContextFor(tenantId: string, newId: () => string): TenantContext {
  return tenantContext({
    tenantId,
    actor: { type: 'SYSTEM', id: VERIFIER_ACTOR_ID },
    source: 'SCHEDULER',
    correlationId: `verify-${newId()}`,
    requestId: newId(),
  });
}
