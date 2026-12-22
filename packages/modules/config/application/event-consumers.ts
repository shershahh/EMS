// Config event consumers (R0 LLD §9.2, §10):
//   EVT-003 config.entitlements.changed -> rebuild `t:{tid}:ent` (consumer `config.entitlements.rebuild`)
//   EVT-013 config.value.changed        -> bump `t:{tid}:cfgver` (consumer `config.cache.invalidate`)
// Both go through `InboxFacade.consume` (envelope verification + exactly-once mark). Redis is external
// I/O, so the effect never runs inside the inbox TenantTx: it runs after `consume` returns, whether the
// event was PROCESSED or a DUPLICATE (a retried job whose first effect failed must still apply it).
// Both effects are idempotent, so the redundant run on a duplicate delivery is harmless. A failing effect
// rejects the job: BullMQ retries with the standard policy and finally dead-letters to `platform.dlq`.
import type { ConfigTx } from '../ports/index.js';

export const ENTITLEMENTS_REBUILD_CONSUMER = 'config.entitlements.rebuild';
export const CONFIG_CACHE_INVALIDATE_CONSUMER = 'config.cache.invalidate';

export interface ConfigConsumedEvent {
  readonly id: string;
  readonly tenantId: string;
  readonly eventType: string;
  readonly eventVersion: number;
  readonly payload: unknown;
}

export interface ConfigConsumerJob {
  readonly data: { readonly event?: ConfigConsumedEvent; readonly envelope?: unknown };
}

/** Structural view of `InboxFacade` (eventing). */
export interface ConfigInbox {
  consume(
    consumerName: string,
    job: ConfigConsumerJob,
    handler: (tx: ConfigTx, event: ConfigConsumedEvent) => Promise<void>,
  ): Promise<'PROCESSED' | 'DUPLICATE'>;
}

const noop = (): Promise<void> => Promise.resolve();

/** JOB handler for `config.entitlements.rebuild`. */
export function createEntitlementsChangedConsumer(deps: {
  readonly inbox: ConfigInbox;
  readonly entitlements: { rebuild(tenantId: string): Promise<unknown> };
}): (job: ConfigConsumerJob) => Promise<void> {
  return async (job) => {
    let tenantId: string | undefined;
    await deps.inbox.consume(ENTITLEMENTS_REBUILD_CONSUMER, job, (_tx, event) => {
      tenantId = event.tenantId;
      return noop();
    });
    // The envelope was verified by `consume` (it throws otherwise); on DUPLICATE the handler did not run.
    tenantId ??= job.data.event?.tenantId;
    if (tenantId !== undefined) await deps.entitlements.rebuild(tenantId);
  };
}

/** JOB handler for `config.cache.invalidate`. */
export function createConfigValueChangedConsumer(deps: {
  readonly inbox: ConfigInbox;
  readonly config: {
    invalidate(tenantId: string, namespace?: string, options?: { strict?: boolean }): Promise<void>;
  };
}): (job: ConfigConsumerJob) => Promise<void> {
  return async (job) => {
    let namespace: string | undefined;
    let tenantId: string | undefined;
    await deps.inbox.consume(CONFIG_CACHE_INVALIDATE_CONSUMER, job, (_tx, event) => {
      tenantId = event.tenantId;
      const p = event.payload as { namespace?: unknown };
      if (typeof p.namespace === 'string') namespace = p.namespace;
      return noop();
    });
    tenantId ??= job.data.event?.tenantId;
    if (tenantId === undefined) return;
    if (namespace === undefined) {
      const p = job.data.event?.payload as { namespace?: unknown } | undefined;
      if (typeof p?.namespace === 'string') namespace = p.namespace;
    }
    await deps.config.invalidate(tenantId, namespace, { strict: true });
  };
}
