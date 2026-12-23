// BullMQ adapter of DlqStore: reads dead letters written by `createEventWorker` into `{queue}.dlq`
// (entry data = DeadLetter + original job data `{payload, envelope}`) and keeps replay bookkeeping on the
// DLQ job itself. R0 LLD §9.2, API-067/068.
import { Queue, type ConnectionOptions, type Job } from 'bullmq';

import { dlqFor } from '../domain/policy.js';
import type { DlqRecord, DlqStore } from '../ports/index.js';

const STATES = ['waiting', 'delayed', 'failed', 'active', 'completed'] as const;

interface DlqEntryData {
  jobId?: unknown;
  jobName?: unknown;
  permanent?: unknown;
  replays?: unknown;
  data?: { payload?: unknown; envelope?: { tenantId?: unknown } } | null;
}

function toRecord(job: Job): DlqRecord | null {
  const e = job.data as DlqEntryData | null;
  if (!e || typeof e.jobId !== 'string' || typeof e.jobName !== 'string') return null;
  const tenantId = e.data?.envelope?.tenantId;
  const payload = e.data?.payload;
  return {
    jobId: e.jobId,
    jobName: e.jobName,
    tenantId: typeof tenantId === 'string' ? tenantId : null,
    permanent: e.permanent === true,
    createdAtMs: job.timestamp,
    replays: Array.isArray(e.replays)
      ? e.replays.filter((x): x is string => typeof x === 'string')
      : [],
    payload:
      payload !== null && typeof payload === 'object'
        ? (payload as Readonly<Record<string, unknown>>)
        : null,
  };
}

export class BullMqDlqStore implements DlqStore {
  private readonly queues = new Map<string, Queue>();
  constructor(private readonly connection: ConnectionOptions) {}

  private queue(name: string): Queue {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(dlqFor(name), { connection: this.connection });
      this.queues.set(name, q);
    }
    return q;
  }

  async list(queue: string, offset: number, limit: number): Promise<readonly DlqRecord[]> {
    // Oldest first, so offsets stay stable while new dead letters arrive.
    const jobs = await this.queue(queue).getJobs([...STATES], offset, offset + limit - 1, true);
    return jobs.flatMap((j) => {
      const r = toRecord(j);
      return r ? [r] : [];
    });
  }

  async find(queue: string, jobId: string): Promise<DlqRecord | null> {
    const job = await this.queue(queue).getJob(`dlq__${queue}__${jobId}`);
    return job ? toRecord(job) : null;
  }

  async appendReplay(queue: string, jobId: string, idempotencyKey: string): Promise<void> {
    const job = await this.queue(queue).getJob(`dlq__${queue}__${jobId}`);
    if (!job) return;
    const e = job.data as DlqEntryData;
    const prev = Array.isArray(e.replays) ? (e.replays as unknown[]) : [];
    await job.updateData({ ...e, replays: [...prev, idempotencyKey] });
  }

  /** Dead letters currently held for `queue` (every state; metric `dlq.size{queue}`, LLD API-067). */
  async size(queue: string): Promise<number> {
    const c = await this.queue(queue).getJobCounts(...STATES);
    return STATES.reduce((n, st) => n + (c[st] ?? 0), 0);
  }

  async close(): Promise<void> {
    await Promise.all([...this.queues.values()].map((q) => q.close()));
    this.queues.clear();
  }
}
