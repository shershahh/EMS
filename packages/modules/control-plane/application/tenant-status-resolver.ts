// TenantGuard status resolution (R0 LLD §5.4.7, §10 row 1–2, §14.3 "redis-control down"; [BP] §2.3):
//   local cache (≤ 2 s) → redis-control `t:{id}:status` → `control.tenants` via platform_ro.
//   - The kill-switch subscriber evicts a tenant's local entry; local TTL 2 s bounds staleness if a
//     message is lost.
//   - Single-flight per tenant id (§10 "single-flight per tid").
//   - Status undeterminable (redis-control and the database both fail): writes fail closed with
//     503 TENANT_STATUS_UNAVAILABLE; reads may use the last status this process saw if it is ≤ 30 s
//     old ([BP] §2.3 rule 4). An entry the kill-switch evicted is never served stale.
//   - A redis-control miss or a malformed value falls through to the database. Nothing is written
//     back to Redis here: the key is "written on change" (§10) by the publisher.
import { ProblemError } from '@ems/kernel';

import type { Access, TenantStatusSnapshot } from '../domain/capability-policy.js';
import type {
  TenantStatusCache,
  TenantStatusSource,
  TenantStatusSubscriber,
} from '../ports/index.js';

/** Kill-switch subscriber side: every instance evicts its local entry on `ctl:tenant-status`. */
export function bindKillSwitch(
  subscriber: TenantStatusSubscriber,
  resolver: TenantStatusResolver,
): Promise<() => Promise<void>> {
  return subscriber.subscribe((tenantId) => resolver.evict(tenantId));
}

export const LOCAL_STATUS_TTL_MS = 2_000; // [BP] §2.3 rule 2, R0 LLD §10
export const STALE_READ_MAX_MS = 30_000; // [BP] §2.3 rule 4, R0 LLD §10
/** [DERIVED] bound for the process LRU (§10 "process LRU"); an operational knob, not a rule. */
export const DEFAULT_LOCAL_MAX_ENTRIES = 10_000;

export type StatusOrigin = 'local' | 'redis' | 'database' | 'stale-local';

export interface ResolvedStatus {
  /** `null` = the tenant id does not exist in `control.tenants`. */
  readonly snapshot: TenantStatusSnapshot | null;
  readonly origin: StatusOrigin;
}

export interface TenantStatusResolverOptions {
  readonly cache: TenantStatusCache;
  readonly source: TenantStatusSource;
  readonly clock?: () => number;
  readonly maxEntries?: number;
}

interface Entry {
  readonly snapshot: TenantStatusSnapshot;
  readonly fetchedAt: number;
}

class StatusUndeterminable extends Error {
  override readonly name = 'StatusUndeterminable';
}

export class TenantStatusResolver {
  private readonly cache: TenantStatusCache;
  private readonly source: TenantStatusSource;
  private readonly clock: () => number;
  private readonly maxEntries: number;
  private readonly entries = new Map<string, Entry>();
  private readonly inflight = new Map<string, Promise<ResolvedStatus>>();
  private readonly epochs = new Map<string, number>();

  constructor(opts: TenantStatusResolverOptions) {
    this.cache = opts.cache;
    this.source = opts.source;
    this.clock = opts.clock ?? Date.now;
    this.maxEntries = opts.maxEntries ?? DEFAULT_LOCAL_MAX_ENTRIES;
  }

  /** Kill-switch subscriber hook: drop the local entry (fresh and stale) and any in-flight lookup. */
  evict(tenantId: string): void {
    this.entries.delete(tenantId);
    this.inflight.delete(tenantId);
    this.epochs.set(tenantId, (this.epochs.get(tenantId) ?? 0) + 1);
  }

  /** Drops every local entry (e.g. after the subscriber reconnects and may have missed messages). */
  evictAll(): void {
    for (const id of [...this.entries.keys(), ...this.inflight.keys()]) this.evict(id);
  }

  async resolve(tenantId: string, access: Access): Promise<ResolvedStatus> {
    const now = this.clock();
    const entry = this.entries.get(tenantId);
    if (entry && now - entry.fetchedAt < LOCAL_STATUS_TTL_MS)
      return { snapshot: entry.snapshot, origin: 'local' };
    try {
      return await this.lookup(tenantId);
    } catch (err) {
      if (!(err instanceof StatusUndeterminable)) throw err;
      const last = this.entries.get(tenantId);
      if (access === 'read' && last && this.clock() - last.fetchedAt <= STALE_READ_MAX_MS)
        return { snapshot: last.snapshot, origin: 'stale-local' };
      throw new ProblemError('TENANT_STATUS_UNAVAILABLE', {
        detail: 'Account status temporarily unavailable',
        cause: err,
      });
    }
  }

  private lookup(tenantId: string): Promise<ResolvedStatus> {
    const pending = this.inflight.get(tenantId);
    if (pending) return pending;
    const epoch = this.epochs.get(tenantId) ?? 0;
    const p = this.fetch(tenantId).then(
      (resolved) => {
        if (this.inflight.get(tenantId) === p) this.inflight.delete(tenantId);
        // Do not cache a value fetched before a kill-switch eviction for this tenant.
        if (resolved.snapshot && (this.epochs.get(tenantId) ?? 0) === epoch)
          this.remember(tenantId, resolved.snapshot);
        return resolved;
      },
      (err: unknown) => {
        if (this.inflight.get(tenantId) === p) this.inflight.delete(tenantId);
        throw err;
      },
    );
    this.inflight.set(tenantId, p);
    return p;
  }

  private async fetch(tenantId: string): Promise<ResolvedStatus> {
    let cacheError: unknown;
    try {
      const cached = await this.cache.get(tenantId);
      if (cached) return { snapshot: cached, origin: 'redis' };
    } catch (err) {
      cacheError = err; // redis-control down: "with DB reachable, TenantGuard reads DB" (§14.3)
    }
    try {
      return { snapshot: await this.source.get(tenantId), origin: 'database' };
    } catch (dbError) {
      throw new StatusUndeterminable('tenant status undeterminable', {
        cause: cacheError === undefined ? dbError : new AggregateError([cacheError, dbError]),
      });
    }
  }

  private remember(tenantId: string, snapshot: TenantStatusSnapshot): void {
    this.entries.delete(tenantId); // re-insert = most recently used
    this.entries.set(tenantId, { snapshot, fetchedAt: this.clock() });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}
