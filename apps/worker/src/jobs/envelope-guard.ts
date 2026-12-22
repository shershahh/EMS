// Every consumer verifies the signed envelope before touching the job (R0 LLD §9.2, TEST-017).
import { verifyEnvelope, type EnvelopeKeyring } from '@ems/kernel';

import type { JobLike } from './ports.js';

/**
 * Verifies `{ payload, envelope }` job data against `jobName` and returns the signed tenant id. Throws
 * `EnvelopeInvalidError` (permanent failure → DLQ) on any defect, including a payload that names another
 * tenant than the envelope.
 */
export function verifiedTenant(
  keyring: EnvelopeKeyring,
  jobName: string,
  job: JobLike,
  now: () => number = Date.now,
): string {
  const data = (job.data ?? {}) as { payload?: { tenantId?: unknown }; envelope?: unknown };
  const claimed = typeof data.payload?.tenantId === 'string' ? data.payload.tenantId : '';
  const env = verifyEnvelope(keyring, {
    envelope: data.envelope,
    payload: data.payload,
    tenantId: claimed,
    jobName,
    nowSeconds: Math.floor(now() / 1000),
  });
  return env.tenantId;
}
