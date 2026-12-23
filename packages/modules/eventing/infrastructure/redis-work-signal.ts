// Tenant work signal — R0 LLD §9.2 / LLD-R0-ADR-004: `ZADD q:outbox:dirty <now_ms> <tenantId>` on
// redis-queue after commit (best effort), popped by the relay scheduler (JOB-002, `ZPOPMIN` up to 500).
// A lost signal is repaired by the 30 s sweep over non-PURGED tenants (`q:relay:last` hash).
import type { Redis } from 'ioredis';

import type { WorkSignal } from '../ports/index.js';

export const OUTBOX_DIRTY_KEY = 'q:outbox:dirty';
export const RELAY_LAST_KEY = 'q:relay:last';
export const POP_LIMIT = 500;
export const SWEEP_INTERVAL_MS = 30_000;

export class RedisWorkSignal implements WorkSignal {
  constructor(
    private readonly redis: Pick<Redis, 'zadd'>,
    private readonly now: () => number = Date.now,
    private readonly key: string = OUTBOX_DIRTY_KEY,
  ) {}
  async mark(tenantId: string): Promise<void> {
    await this.redis.zadd(this.key, this.now(), tenantId);
  }
}

/** Tenants whose relay is due: signalled tenants (popped) plus, on a sweep, any with a stale last run. */
export async function dueRelayTenants(
  redis: Pick<Redis, 'zpopmin' | 'hgetall' | 'hset'>,
  allActiveTenantIds: readonly string[],
  nowMs: number,
  opts: { sweep: boolean },
): Promise<string[]> {
  const popped = await redis.zpopmin(OUTBOX_DIRTY_KEY, POP_LIMIT);
  const due = new Set<string>();
  for (let i = 0; i < popped.length; i += 2) {
    const id = popped[i];
    if (id !== undefined) due.add(id);
  }
  if (opts.sweep) {
    const last = await redis.hgetall(RELAY_LAST_KEY);
    for (const t of allActiveTenantIds) {
      const at = Number(last[t] ?? 0);
      if (nowMs - at >= SWEEP_INTERVAL_MS) due.add(t);
    }
  }
  return [...due];
}

export async function recordRelayRun(
  redis: Pick<Redis, 'hset'>,
  tenantId: string,
  nowMs: number,
): Promise<void> {
  await redis.hset(RELAY_LAST_KEY, tenantId, String(nowMs));
}
