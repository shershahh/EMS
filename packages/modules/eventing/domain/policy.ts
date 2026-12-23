// Eventing policy constants and pure functions — R0 LLD §9.2.
import type { StandardDlq } from '@ems/contracts';

/** [BP] §1.2 / §9.2 retry policy: exponential, base 5 s, factor 2, ±20 % jitter, max 8 attempts. */
export const MAX_ATTEMPTS = 8;
export const BACKOFF_BASE_MS = 5_000;
export const BACKOFF_JITTER = 0.2;

/** `delay = 5000 * 2^(n-1) * (0.8 + 0.4 * rand)` for attempt n ≥ 1 (TEST-065). */
export function backoffDelayMs(attempt: number, rand: () => number = Math.random): number {
  if (!Number.isInteger(attempt) || attempt < 1)
    throw new RangeError('attempt must be an integer ≥ 1');
  return Math.round(
    BACKOFF_BASE_MS * 2 ** (attempt - 1) * (1 - BACKOFF_JITTER + 2 * BACKOFF_JITTER * rand()),
  );
}

export type QueueClass = 'platform' | 'notifications' | 'documents' | 'exports';

/**
 * Queue of each consumer job (§9.2 worker catalog "Queue" column). Consumers not listed run on
 * `platform`. [DERIVED, CONF-IMPL-R0-11]: the registry stores job names only.
 */
export function queueForJob(jobName: string): QueueClass {
  if (jobName.startsWith('notification.')) return 'notifications';
  if (jobName.startsWith('storage.scan') || jobName === 'storage.object.delete_provider')
    return 'documents';
  if (jobName.startsWith('audit.export')) return 'exports';
  return 'platform';
}

export function dlqFor(queue: string): StandardDlq | `${string}.dlq` {
  return `${queue}.dlq`;
}

/**
 * Job ids: BullMQ forbids ':' in custom ids, so the LLD's `{consumer}:{row id}` / `relay:{tenantId}`
 * keys use '__' [DERIVED, CONF-IMPL-R0-11]. Same de-duplication semantics.
 */
export const jobIdFor = (consumer: string, outboxId: string): string => `${consumer}__${outboxId}`;
export const relayJobIdFor = (tenantId: string): string => `relay__${tenantId}`;
