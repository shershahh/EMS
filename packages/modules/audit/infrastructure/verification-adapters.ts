// API-046 adapters: Redis result store (`audit:verify:{tenantId}:{id}`, TTL 24 h) and the EnqueueService-backed
// job scheduler (signed, tenant-bound envelope, R0 LLD §9.1/§9.2).
import type { EnqueueService } from '@ems/kernel';

import type {
  VerificationEnqueuer,
  VerificationRecord,
  VerificationRedis,
  VerificationStore,
} from '../ports/verification.js';

export const VERIFICATION_TTL_SECONDS = 24 * 60 * 60;
export const AUDIT_VERIFY_JOB = 'audit.verify.tenant';
export const AUDIT_VERIFY_QUEUE = 'platform';

export const verificationKey = (tenantId: string, id: string): string =>
  `audit:verify:${tenantId}:${id}`;

export class RedisVerificationStore implements VerificationStore {
  constructor(private readonly redis: VerificationRedis) {}

  async put(tenantId: string, id: string, record: VerificationRecord): Promise<void> {
    await this.redis.set(
      verificationKey(tenantId, id),
      JSON.stringify(record),
      'EX',
      VERIFICATION_TTL_SECONDS,
    );
  }

  async get(tenantId: string, id: string): Promise<VerificationRecord | null> {
    const raw = await this.redis.get(verificationKey(tenantId, id));
    return raw === null ? null : (JSON.parse(raw) as VerificationRecord);
  }
}

export class EnqueueVerificationJob implements VerificationEnqueuer {
  constructor(private readonly enqueueService: Pick<EnqueueService, 'enqueue'>) {}

  enqueue(tenantId: string, id: string, requestedBy: string): Promise<void> {
    return this.enqueueService.enqueue({
      queue: AUDIT_VERIFY_QUEUE,
      jobName: AUDIT_VERIFY_JOB,
      tenantId,
      jobId: `verify__${tenantId}__${id}`,
      payload: { tenantId, verificationId: id },
      actorId: requestedBy,
      attempts: 3,
    });
  }
}
