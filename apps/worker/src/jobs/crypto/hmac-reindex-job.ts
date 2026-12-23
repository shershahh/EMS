// JOB-018 `crypto.hmac.reindex` — R0 LLD §9.2 (platform queue, trigger: operator, "60 s per 1 000 rows", safe to
// retry via the version column) and §5.4.9 / TEST-053 ("HMAC key rotation + reindex keeps lookups working").
//
// After an operator rotates HMAC-A (a new ACTIVE `control.tenant_keys` row, the predecessor DECRYPT_ONLY), blind
// indexes written under the old version are no longer found by lookups that use the ACTIVE key. This job brings
// every `app.person_pii.value_bidx` (e-mail, phone) of ONE tenant to the ACTIVE version:
//   1. read up to `batchSize` stale rows (`bidx_key_version < active`) in a TenantTx;
//   2. decrypt the value OUTSIDE the transaction (KMS I/O), recompute the index under the ACTIVE key;
//   3. write back in a short TenantTx with compare-and-set on `value_enc` + `bidx_key_version` (a concurrent
//      writer already used the ACTIVE key, so a lost CAS is simply not stale any more);
//   4. `app.user_accounts.login_email_bidx` is copied from the person's already-reindexed e-mail row (pure SQL,
//      no decryption), so the login lookup and the person row can never disagree.
// [DERIVED, recorded as D-61] The LLD gives only the job row and TEST-053; batch size 1 000 comes from that row,
// no version bump or audit row is written (the plaintext identity did not change), and a batch that makes no
// progress fails the job so BullMQ retries it instead of spinning.
import { systemCryptoContext, type TenantSecretKeys } from '@ems/crypto';
import type { EventingTenantTx } from '@ems/eventing';
import type { EnqueueService } from '@ems/kernel';

import { verifiedTenant } from '../envelope-guard.js';
import type { JobCommon, JobLike } from '../ports.js';

export const HMAC_REINDEX_JOB = 'crypto.hmac.reindex';
export const HMAC_REINDEX_BATCH = 1_000;
const PURPOSE_PII_VALUE = 'person_pii.value_enc';

export interface HmacReindexDeps extends JobCommon {
  readonly tenantTx: EventingTenantTx;
  readonly crypto: {
    decryptField(
      ctx: ReturnType<typeof systemCryptoContext>,
      cls: 'A',
      purpose: string,
      ciphertext: Buffer,
    ): Promise<Buffer>;
  };
  readonly secrets: Pick<TenantSecretKeys, 'activeVersion'>;
  readonly blind: {
    index(
      tenantId: string,
      field: string,
      normalized: string,
    ): Promise<{ readonly bidx: Buffer; readonly keyVersion: number }>;
  };
  readonly batchSize?: number;
  readonly onResult?: (r: HmacReindexResult) => void;
}

export interface HmacReindexResult {
  readonly tenantId: string;
  readonly activeVersion: number;
  readonly personRowsReindexed: number;
  readonly loginRowsReindexed: number;
  /** `user_accounts` rows still on an older version (no person/e-mail row to copy from): operator follow-up. */
  readonly loginRowsUnresolved: number;
}

interface StaleRow {
  person_id: string;
  field_key: string;
  value_enc: Buffer;
}

export async function reindexTenantHmacA(
  d: Omit<HmacReindexDeps, 'keyring'>,
  tenantId: string,
): Promise<HmacReindexResult> {
  const ctx = systemCryptoContext(tenantId, 'hmac-reindex');
  const batch = d.batchSize ?? HMAC_REINDEX_BATCH;
  const active = await d.secrets.activeVersion(tenantId, 'HMAC_A');
  let personRows = 0;

  for (;;) {
    const rows = await d.tenantTx(
      ctx,
      async (tx) =>
        await tx.$queryRaw<StaleRow[]>`
        SELECT person_id::text AS person_id, field_key, value_enc
          FROM app.person_pii
         WHERE tenant_id = ${tenantId}::uuid AND value_bidx IS NOT NULL AND bidx_key_version < ${active}::smallint
         ORDER BY person_id, field_key
         LIMIT ${batch}`,
    );
    if (rows.length === 0) break;

    const next: { row: StaleRow; bidx: Buffer }[] = [];
    for (const row of rows) {
      const plain = (
        await d.crypto.decryptField(ctx, 'A', PURPOSE_PII_VALUE, Buffer.from(row.value_enc))
      ).toString('utf8');
      const idx = await d.blind.index(tenantId, row.field_key, plain);
      // A rotation that lands mid-run would mix versions; fail so the retry starts from the new ACTIVE key.
      if (idx.keyVersion !== active)
        throw new Error('HMAC-A was rotated while reindexing; the job will be retried');
      next.push({ row, bidx: idx.bidx });
    }

    const updated = await d.tenantTx(ctx, async (tx) => {
      let n = 0;
      for (const { row, bidx } of next)
        n += await tx.$executeRaw`
          UPDATE app.person_pii SET value_bidx = ${bidx}, bidx_key_version = ${active}::smallint
           WHERE tenant_id = ${tenantId}::uuid AND person_id = ${row.person_id}::uuid AND field_key = ${row.field_key}
             AND value_enc = ${row.value_enc} AND bidx_key_version < ${active}::smallint`;
      return n;
    });
    personRows += updated;
    // A batch where every compare-and-set lost (concurrent writers) or nothing changed would be re-read forever;
    // fail instead so BullMQ retries it (the rows are then no longer stale or the cause is visible).
    if (updated === 0)
      throw new Error('HMAC-A reindex made no progress on a batch; the job will be retried');
  }

  const loginRows = await d.tenantTx(
    ctx,
    async (tx) =>
      await tx.$executeRaw`
      UPDATE app.user_accounts ua SET login_email_bidx = pp.value_bidx, bidx_key_version = pp.bidx_key_version
        FROM app.person_pii pp
       WHERE ua.tenant_id = ${tenantId}::uuid AND pp.tenant_id = ua.tenant_id AND pp.person_id = ua.person_id
         AND pp.field_key = 'email' AND pp.bidx_key_version = ${active}::smallint
         AND ua.bidx_key_version < ${active}::smallint`,
  );
  const unresolved = await d.tenantTx(
    ctx,
    async (tx) =>
      await tx.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM app.user_accounts
         WHERE tenant_id = ${tenantId}::uuid AND bidx_key_version < ${active}::smallint`,
  );
  return {
    tenantId,
    activeVersion: active,
    personRowsReindexed: personRows,
    loginRowsReindexed: loginRows,
    loginRowsUnresolved: unresolved[0]?.n ?? 0,
  };
}

export function hmacReindexHandler(d: HmacReindexDeps): (job: JobLike) => Promise<void> {
  return async (job) => {
    const tenantId = verifiedTenant(d.keyring, HMAC_REINDEX_JOB, job, d.now);
    d.onResult?.(await reindexTenantHmacA(d, tenantId));
  };
}

/** Operator trigger (no API in the R0 catalog): one job per tenant and UTC minute, signed by `EnqueueService`. */
export function enqueueHmacReindex(
  enqueue: EnqueueService,
  tenantId: string,
  now: () => number = Date.now,
): Promise<void> {
  const bucket = new Date(now()).toISOString().slice(0, 16).replace(/[-:T]/g, '');
  return enqueue.enqueue({
    queue: 'platform',
    jobName: HMAC_REINDEX_JOB,
    tenantId,
    jobId: `hmacreindex__${tenantId}__${bucket}`,
    payload: { tenantId },
    actorId: 'system:hmac-reindex',
    attempts: 4,
  });
}
