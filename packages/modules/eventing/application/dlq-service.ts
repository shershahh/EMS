// DLQ inspection and replay — R0 LLD §7.1 API-067 (list, metadata only) and API-068 (replay), TEST-066:
// payloads are never returned, the envelope is re-minted for the job's tenant by EnqueueService, at most
// 3 replays per dead letter, jobs older than 25 days need `force` (P3-PATCH-02 / F-04), replays are
// de-duplicated per Idempotency-Key. Platform audit and operator authorization are the API layer's job.
import { ProblemError, type EnqueueRequest } from '@ems/kernel';

import type { DlqRecord, DlqStore } from '../ports/index.js';

export const MAX_DLQ_REPLAYS = 3;
/** F-04: replay needs `force` beyond 25 days (inbox retention is 30 days). */
export const DLQ_FORCE_AFTER_MS = 25 * 86_400_000;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/** `DlqItemDto` — metadata only. */
export interface DlqItemDto {
  readonly queue: string;
  readonly jobId: string;
  readonly jobName: string;
  readonly tenantId: string | null;
  readonly errorClass: 'PERMANENT' | 'RETRIES_EXHAUSTED';
  readonly ageSeconds: number;
  readonly replayCount: number;
}

export interface DlqPage {
  readonly items: readonly DlqItemDto[];
  readonly nextCursor: string | null;
}

export interface DlqReplayRequest {
  readonly queue: string;
  readonly jobId: string;
  /** `Idempotency-Key`: a repeated key never counts as a new replay. */
  readonly idempotencyKey: string;
  readonly operatorId: string;
  readonly force?: boolean;
}

export interface DlqReplayResult {
  readonly queue: string;
  readonly jobId: string;
  readonly tenantId: string;
  readonly replayJobId: string;
  readonly replayCount: number;
  /** True when the Idempotency-Key had already been applied (nothing was enqueued). */
  readonly duplicate: boolean;
}

export interface DlqServiceDeps {
  readonly store: DlqStore;
  readonly enqueue: { enqueue(r: EnqueueRequest): Promise<void> };
  /** Source queues (without the `.dlq` suffix); anything else is NOT_FOUND. */
  readonly queues: readonly string[];
  readonly now?: () => number;
}

const toDto = (queue: string, r: DlqRecord, now: number): DlqItemDto => ({
  queue,
  jobId: r.jobId,
  jobName: r.jobName,
  tenantId: r.tenantId,
  errorClass: r.permanent ? 'PERMANENT' : 'RETRIES_EXHAUSTED',
  ageSeconds: Math.max(0, Math.floor((now - r.createdAtMs) / 1000)),
  replayCount: r.replays.length,
});

export class DlqService {
  constructor(private readonly d: DlqServiceDeps) {}

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  private assertQueue(queue: string): void {
    if (!this.d.queues.includes(queue)) throw new ProblemError('NOT_FOUND_RESOURCE');
  }

  /** API-067. `queue` omitted = all queues, in `queues` order. */
  async list(q: { queue?: string; cursor?: string; limit?: number }): Promise<DlqPage> {
    const queues = q.queue === undefined ? this.d.queues : [q.queue];
    if (q.queue !== undefined) this.assertQueue(q.queue);
    const limit = Math.min(Math.max(Math.trunc(q.limit ?? DEFAULT_LIMIT), 1), MAX_LIMIT);
    // Cursor = `{queueIndex}.{offset}` base64url; opaque to clients.
    let qi = 0;
    let offset = 0;
    if (q.cursor !== undefined) {
      const m = /^(\d{1,3})\.(\d{1,9})$/.exec(Buffer.from(q.cursor, 'base64url').toString('utf8'));
      if (!m) throw new ProblemError('VALIDATION_FAILED', { detail: 'invalid cursor' });
      qi = Number(m[1]);
      offset = Number(m[2]);
    }
    const now = this.now();
    const items: DlqItemDto[] = [];
    while (qi < queues.length && items.length < limit) {
      const queue = queues[qi]!;
      const rows = await this.d.store.list(queue, offset, limit - items.length + 1);
      const take = rows.slice(0, limit - items.length);
      for (const r of take) items.push(toDto(queue, r, now));
      if (rows.length > take.length) {
        return { items, nextCursor: encode(qi, offset + take.length) };
      }
      qi += 1;
      offset = 0;
    }
    return { items, nextCursor: qi < queues.length ? encode(qi, 0) : null };
  }

  /** API-068. */
  async replay(r: DlqReplayRequest): Promise<DlqReplayResult> {
    this.assertQueue(r.queue);
    const rec = await this.d.store.find(r.queue, r.jobId);
    if (!rec) throw new ProblemError('NOT_FOUND_RESOURCE');
    const dup = rec.replays.findIndex((x) => x === r.idempotencyKey);
    if (dup >= 0) {
      return {
        queue: r.queue,
        jobId: r.jobId,
        tenantId: rec.tenantId ?? '',
        replayJobId: replayJobId(r.jobId, dup + 1),
        replayCount: rec.replays.length,
        duplicate: true,
      };
    }
    if (this.now() - rec.createdAtMs > DLQ_FORCE_AFTER_MS && r.force !== true)
      throw new ProblemError('VALIDATION_FAILED', {
        detail: 'jobs older than 25 days require force=true',
      });
    if (rec.replays.length >= MAX_DLQ_REPLAYS)
      throw new ProblemError('CONFLICT_STATE', { detail: 'replay limit reached' });
    if (!rec.tenantId || rec.payload === null)
      throw new ProblemError('CONFLICT_STATE', { detail: 'dead letter is not replayable' });

    const n = rec.replays.length + 1;
    const id = replayJobId(r.jobId, n);
    // Deterministic id: a retry after a failed bookkeeping write is de-duplicated by BullMQ.
    await this.d.enqueue.enqueue({
      queue: r.queue,
      jobName: rec.jobName,
      tenantId: rec.tenantId,
      jobId: id,
      payload: rec.payload,
      actorId: r.operatorId,
    });
    await this.d.store.appendReplay(r.queue, r.jobId, r.idempotencyKey);
    return {
      queue: r.queue,
      jobId: r.jobId,
      tenantId: rec.tenantId,
      replayJobId: id,
      replayCount: n,
      duplicate: false,
    };
  }
}

const encode = (qi: number, offset: number): string =>
  Buffer.from(`${qi}.${offset}`, 'utf8').toString('base64url');

export const replayJobId = (jobId: string, n: number): string => `${jobId}__replay${n}`;
