// JOB-017 control.killswitch.probe — R0 LLD §14.1 "Synthetic probe", TEST-044 mechanism.
// Flips a dedicated probe tenant ACTIVE <-> RESTRICTED on redis-control through the production publisher
// (SET t:{id}:status + PUBLISH ctl:tenant-status) and measures publish -> first delivery to an independent
// subscriber connection. The probe tenant has no `control.tenants` row and is never a real tenant: nothing
// in the database is touched. [DERIVED, D-candidate] The probe measures the redis-control propagation leg
// (the part of the §2.3 kill-switch SLO that the instances do not control); the database commit leg is
// covered by the lifecycle tests. Fail-closed: a timeout is reported as a failed sample.
import type { TenantStatus } from '../domain/capability-policy.js';
import type { TenantStatusPublisher, TenantStatusSubscriber } from '../ports/index.js';

/** Metric name chosen for the propagation latency (the LLD names the SLO but not the metric key). */
export const KILLSWITCH_PROPAGATION_METRIC = 'killswitch.propagation.ms';
/** [BP] §2.3 rule 6 / LLD §14.1: p99 <= 5 s. */
export const KILLSWITCH_SLO_MS = 5_000;

export interface KillSwitchProbeSample {
  readonly ok: boolean;
  /** Publish -> first delivery in ms; equals the timeout when `ok` is false. */
  readonly latencyMs: number;
  readonly status: TenantStatus;
  readonly statusVersion: bigint;
}

export interface KillSwitchProbeDeps {
  readonly publisher: TenantStatusPublisher;
  /** Must be backed by a connection used for nothing else (subscribe mode). */
  readonly subscriber: TenantStatusSubscriber;
  /** Lowercase UUID of the dedicated probe tenant (no `control.tenants` row). */
  readonly probeTenantId: string;
  readonly record: (sample: KillSwitchProbeSample) => void;
  /** Monotonic milliseconds (default `performance.now`). */
  readonly nowMs?: () => number;
  /** Wall clock used for the monotonic status version (default `Date.now`). */
  readonly wallMs?: () => number;
  readonly timeoutMs?: number;
}

export class KillSwitchProbe {
  private unsubscribe: (() => Promise<void>) | undefined;
  private starting: Promise<void> | undefined;
  private waiter: { status: TenantStatus; resolve: () => void } | undefined;
  private next: TenantStatus = 'RESTRICTED';
  private lastVersion = 0n;

  constructor(private readonly d: KillSwitchProbeDeps) {}

  private async ensureSubscribed(): Promise<void> {
    this.starting ??= this.d.subscriber
      .subscribe((tenantId, status) => {
        const w = this.waiter;
        if (w && tenantId === this.d.probeTenantId && status === w.status) w.resolve();
      })
      .then((stop) => {
        this.unsubscribe = stop;
      })
      .catch((e: unknown) => {
        this.starting = undefined;
        throw e;
      });
    await this.starting;
  }

  /** One probe cycle (scheduler every 10 s). Never throws for a timeout; publish/subscribe errors propagate. */
  async tick(): Promise<KillSwitchProbeSample> {
    await this.ensureSubscribed();
    const nowMs = this.d.nowMs ?? (() => performance.now());
    const timeoutMs = this.d.timeoutMs ?? KILLSWITCH_SLO_MS;
    const status = this.next;
    // Versions only grow (the publisher is monotonic); wall-clock ms keeps them growing across restarts.
    const version = BigInt((this.d.wallMs ?? Date.now)());
    const statusVersion = version > this.lastVersion ? version : this.lastVersion + 1n;
    this.lastVersion = statusVersion;

    let timer: NodeJS.Timeout | undefined;
    const delivered = new Promise<boolean>((resolve) => {
      this.waiter = { status, resolve: () => resolve(true) };
      timer = setTimeout(() => resolve(false), timeoutMs);
      timer.unref();
    });
    const t0 = nowMs();
    try {
      await this.d.publisher.publish(this.d.probeTenantId, { status, statusVersion });
      const ok = await delivered;
      const sample: KillSwitchProbeSample = {
        ok,
        latencyMs: ok ? Math.max(0, nowMs() - t0) : timeoutMs,
        status,
        statusVersion,
      };
      this.next = status === 'RESTRICTED' ? 'ACTIVE' : 'RESTRICTED';
      this.d.record(sample);
      return sample;
    } finally {
      clearTimeout(timer);
      this.waiter = undefined;
    }
  }

  async close(): Promise<void> {
    const stop = this.unsubscribe;
    this.unsubscribe = undefined;
    this.starting = undefined;
    await stop?.();
  }
}
