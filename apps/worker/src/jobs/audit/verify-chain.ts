// `audit.verify.tenant` — API-046 worker body (R0 LLD §5.4.5: verification of up to 1 000 000 rows runs in the
// worker). Envelope-verified, tenant-bound; reads the chain in keyset batches (<= 5000) through the tenant
// TenantTx and writes progress/result to the verification store. Emits `audit.verify.rows` via `onRows`.
import {
  AUDIT_VERIFY_JOB,
  runChainVerification,
  type AuditTenantTx,
  type VerificationStore,
} from '@ems/audit';

import { verifiedTenant } from '../envelope-guard.js';
import type { JobCommon, JobLike } from '../ports.js';

export { AUDIT_VERIFY_JOB };

export function auditVerifyHandler(
  d: JobCommon & {
    readonly tenantTx: AuditTenantTx;
    readonly store: VerificationStore;
    readonly onRows?: (rows: number, tenantId: string) => void;
  },
): (job: JobLike) => Promise<void> {
  return async (job) => {
    const tenantId = verifiedTenant(d.keyring, AUDIT_VERIFY_JOB, job, d.now);
    const id = (job.data as { payload?: { verificationId?: unknown } }).payload?.verificationId;
    if (typeof id !== 'string') throw new TypeError('verificationId missing');
    await runChainVerification(
      {
        tenantTx: d.tenantTx,
        store: d.store,
        ...(d.onRows ? { onRows: d.onRows } : {}),
      },
      tenantId,
      id,
    );
  };
}
