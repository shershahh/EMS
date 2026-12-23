// BullMQ adapters — R0 LLD §9.2: publication (`QueuePublisher`, the only door to `queue.add`), the
// consumer-side worker factory (retry policy [BP] §1.2: 8 attempts, exponential 5 s ×2 ±20 %), and the
// dead-letter hand-off to `{queue}.dlq` with an alert hook.
//
// Failure classes: an invalid envelope (or any `UnrecoverableError`) is permanent — no retry, straight
// to the DLQ (TEST-017 "permanent fail → DLQ + alert"); everything else retries until `attempts` is
// exhausted, then goes to the DLQ (TEST-065).
import { EnvelopeInvalidError } from '@ems/kernel';
import { Queue, UnrecoverableError, Worker, type ConnectionOptions, type Job } from 'bullmq';

import { MAX_ATTEMPTS, backoffDelayMs, dlqFor } from '../domain/policy.js';
import type { QueueAddOptions, QueuePublisher } from '../ports/index.js';

const COMPLETED_RETENTION_SECONDS = 24 * 60 * 60; // matches the envelope expiry: dedupe window for jobIds

export class BullMqPublisher implements QueuePublisher {
  private readonly queues = new Map<string, Queue>();
  constructor(private readonly connection: ConnectionOptions) {}

  private queue(name: string): Queue {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: this.connection });
      this.queues.set(name, q);
    }
    return q;
  }

  async add(queue: string, jobName: string, data: unknown, opts: QueueAddOptions): Promise<void> {
    await this.queue(queue).add(jobName, data, {
      jobId: opts.jobId,
      attempts: opts.attempts,
      ...(opts.delayMs !== undefined ? { delay: opts.delayMs } : {}),
      backoff: { type: 'custom' },
      removeOnComplete: { age: COMPLETED_RETENTION_SECONDS },
      removeOnFail: false,
    });
  }

  async close(): Promise<void> {
    await Promise.all([...this.queues.values()].map((q) => q.close()));
    this.queues.clear();
  }
}

/** A job failure that retrying cannot fix (for example an unknown job name): straight to the DLQ. */
export class PermanentJobError extends Error {
  readonly permanent = true as const;
  constructor(message: string) {
    super(message);
    this.name = 'PermanentJobError';
  }
}

export interface DeadLetter {
  readonly queue: string;
  readonly jobId: string | undefined;
  readonly jobName: string;
  readonly attemptsMade: number;
  readonly permanent: boolean;
  readonly reason: string;
}

export interface EventWorkerOptions {
  readonly queue: string;
  readonly connection: ConnectionOptions;
  readonly processor: (job: Job) => Promise<void>;
  readonly concurrency?: number;
  /** Called once per dead letter, after it was written to `{queue}.dlq` (alert hook, JOB-005 feeds on the DLQ). */
  readonly onDeadLetter?: (d: DeadLetter) => void;
  /** Test seam: replaces the production backoff schedule. */
  readonly backoff?: (attemptsMade: number) => number;
}

export interface EventWorker {
  readonly worker: Worker;
  close(): Promise<void>;
}

export function createEventWorker(opts: EventWorkerOptions): EventWorker {
  const dlq = new Queue(dlqFor(opts.queue), { connection: opts.connection });
  const worker = new Worker(
    opts.queue,
    async (job) => {
      try {
        await opts.processor(job);
      } catch (e) {
        // Envelope failures never succeed on retry: fail permanently.
        if (e instanceof EnvelopeInvalidError)
          throw new UnrecoverableError(`${e.code}: ${e.reason}`);
        if ((e as { permanent?: unknown } | null)?.permanent === true)
          throw new UnrecoverableError(String((e as Error).message));
        throw e;
      }
    },
    {
      connection: opts.connection,
      concurrency: opts.concurrency ?? 1,
      settings: { backoffStrategy: opts.backoff ?? ((n: number) => backoffDelayMs(n)) },
    },
  );

  worker.on('failed', (job, err) => {
    if (!job) return;
    const permanent = err instanceof UnrecoverableError;
    const exhausted = job.attemptsMade >= (job.opts.attempts ?? MAX_ATTEMPTS);
    if (!permanent && !exhausted) return; // BullMQ will retry with the backoff strategy
    const letter: DeadLetter = {
      queue: opts.queue,
      jobId: job.id,
      jobName: job.name,
      attemptsMade: job.attemptsMade,
      permanent,
      reason: String(err.message).slice(0, 500),
    };
    void dlq
      .add(
        'dlq.entry',
        { ...letter, data: job.data as unknown },
        { jobId: `dlq__${opts.queue}__${job.id ?? 'unknown'}` },
      )
      .then(() => opts.onDeadLetter?.(letter))
      .catch((e: unknown) => process.emitWarning(`DLQ write failed: ${String(e)}`));
  });

  return {
    worker,
    close: async () => {
      await worker.close();
      await dlq.close();
    },
  };
}

/** Read-only DLQ depth probe for the DLQ monitor (JOB-005, R0 LLD §9.2): payloads are never read. */
export class BullMqDlqInspector {
  private readonly queues: Queue[];
  constructor(
    connection: ConnectionOptions,
    private readonly queueNames: readonly string[],
  ) {
    this.queues = queueNames.map((q) => new Queue(dlqFor(q), { connection }));
  }

  async depths(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const [i, q] of this.queues.entries()) {
      const c = await q.getJobCounts('waiting', 'delayed', 'failed', 'active');
      out[dlqFor(this.queueNames[i] ?? '')] = Object.values(c).reduce((a, b) => a + b, 0);
    }
    return out;
  }

  async close(): Promise<void> {
    await Promise.all(this.queues.map((q) => q.close()));
  }
}
