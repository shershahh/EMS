// EnqueueService — R0 LLD §9.2 "Minting is restricted to EnqueueService and the relay": the single
// producer of signed, tenant-bound job envelopes for scheduler-originated jobs. The queue transport is a
// port (`EnqueuePort`, implemented by the eventing BullMQ publisher); the kernel never imports BullMQ.
import { mintEnvelope, type EnvelopeKeyring } from '../envelope/index.js';

export interface EnqueuePort {
  add(
    queue: string,
    jobName: string,
    data: unknown,
    opts: { readonly jobId: string; readonly attempts: number; readonly delayMs?: number },
  ): Promise<void>;
}

export interface EnqueueRequest {
  readonly queue: string;
  readonly jobName: string;
  readonly tenantId: string;
  /** BullMQ job id = de-duplication key (':' is not allowed by BullMQ; use '__'). */
  readonly jobId: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly actorId: string;
  readonly attempts?: number;
  /** Delay before the job becomes runnable (BullMQ delayed job); omitted = immediate. */
  readonly delayMs?: number;
}

export interface EnqueueServiceDeps {
  readonly port: EnqueuePort;
  readonly keyring: EnvelopeKeyring;
  readonly now?: () => number;
}

export class EnqueueService {
  constructor(private readonly deps: EnqueueServiceDeps) {}

  /** Job data is `{ payload, envelope }`; the envelope's payload hash covers `payload`. */
  async enqueue(r: EnqueueRequest): Promise<void> {
    if (r.jobId.includes(':')) throw new TypeError('jobId must not contain ":" (BullMQ)');
    const now = this.deps.now ?? Date.now;
    const envelope = mintEnvelope(this.deps.keyring, {
      tenantId: r.tenantId,
      actorId: r.actorId,
      actorType: 'SYSTEM',
      jobName: r.jobName,
      payload: r.payload,
      nowSeconds: Math.floor(now() / 1000),
    });
    await this.deps.port.add(
      r.queue,
      r.jobName,
      { payload: r.payload, envelope },
      {
        jobId: r.jobId,
        attempts: r.attempts ?? 8,
        ...(r.delayMs !== undefined && r.delayMs > 0 ? { delayMs: r.delayMs } : {}),
      },
    );
  }
}
