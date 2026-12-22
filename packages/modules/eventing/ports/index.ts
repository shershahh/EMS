// Ports of the eventing module (R0 LLD §5.4.6 LLD-R0-DOM-006, §9.2).
import type { TenantContext } from '@ems/kernel';

/** Raw-SQL surface of the caller's TenantTx (Prisma interactive transaction client, §5.4.1). */
export interface EventingTx {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<number>;
  afterCommit(hook: () => void | Promise<void>): void;
}

/** The kernel TenantTx function, as the relay and the inbox see it (they open their own transactions). */
export type EventingTenantTx = <T>(
  ctx: TenantContext,
  fn: (tx: EventingTx) => Promise<T>,
) => Promise<T>;

/** `ZADD q:outbox:dirty <now_ms> <tenantId>` on redis-queue, best effort (LLD-R0-ADR-004). */
export interface WorkSignal {
  mark(tenantId: string): Promise<void>;
}

export interface QueueAddOptions {
  readonly jobId: string;
  readonly attempts: number;
  /** Optional delay in milliseconds (delayed job). */
  readonly delayMs?: number;
}

/** A dead letter as the store sees it. `payload` is for replay only and must never reach an API response. */
export interface DlqRecord {
  /** Id of the original (failed) job. */
  readonly jobId: string;
  readonly jobName: string;
  readonly tenantId: string | null;
  readonly permanent: boolean;
  readonly createdAtMs: number;
  /** Idempotency-Keys of replays already issued (length = replay count). */
  readonly replays: readonly string[];
  readonly payload: Readonly<Record<string, unknown>> | null;
}

/** Read/bookkeeping access to `{queue}.dlq` (adapter: BullMQ, eventing infrastructure only). */
export interface DlqStore {
  list(queue: string, offset: number, limit: number): Promise<readonly DlqRecord[]>;
  find(queue: string, jobId: string): Promise<DlqRecord | null>;
  appendReplay(queue: string, jobId: string, idempotencyKey: string): Promise<void>;
}

/** The only door to BullMQ for job publication (an ESLint rule forbids `queue.add` elsewhere, §9.2). */
export interface QueuePublisher {
  add(queue: string, jobName: string, data: unknown, opts: QueueAddOptions): Promise<void>;
}
