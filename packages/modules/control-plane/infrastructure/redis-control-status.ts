// redis-control kill-switch adapter (R0 LLD §5.4.7 "Kill-switch protocol", §10; [BP] §2.3, §5.3):
//   key     t:{tenantId}:status  = `{status}:{status_version}`  (no TTL; written on change)
//   channel ctl:tenant-status    message `{tenantId}:{status}:{status_version}`
// Publisher: SET then PUBLISH, called post-commit by the status writer and republished by the
// control relay (at-least-once). Subscriber: one dedicated connection (Redis subscribe mode); every
// api/worker instance evicts its local entry on a message.
//
// Client options are the caller's: TenantGuard needs a fail-fast client (no offline queue, bounded
// retries per request), otherwise a redis-control outage turns into request latency instead of the
// §14.3 fallback to the database.
import { assertNoOpenTenantTx } from '@ems/kernel';
import type { Redis } from 'ioredis';

import {
  formatStatusValue,
  isTenantStatus,
  parseStatusValue,
  type TenantStatus,
  type TenantStatusSnapshot,
} from '../domain/capability-policy.js';
import type {
  TenantStatusCache,
  TenantStatusPublisher,
  TenantStatusSubscriber,
} from '../ports/index.js';

export const STATUS_CHANNEL = 'ctl:tenant-status';
// KEYS[1] status key; ARGV: new value, new version, channel, message. Versions are compared as
// digit strings (length, then lexicographic) so bigint values beyond 2^53 stay exact.
const MONOTONIC_PUBLISH_LUA = `
local cur = redis.call("GET", KEYS[1])
if cur then
  local v = string.match(cur, ":(%d+)$")
  if v then
    local n = ARGV[2]
    if #v > #n or (#v == #n and v > n) then return 0 end
  end
end
redis.call("SET", KEYS[1], ARGV[1])
redis.call("PUBLISH", ARGV[3], ARGV[4])
return 1
`;

export const statusKey = (tenantId: string): string => `t:${tenantId}:status`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function assertTenantId(tenantId: string): void {
  if (!UUID.test(tenantId)) throw new TypeError('tenantId must be a lowercase UUID');
}

export class RedisControlStatusStore implements TenantStatusCache, TenantStatusPublisher {
  constructor(private readonly redis: Redis) {}

  async get(tenantId: string): Promise<TenantStatusSnapshot | null> {
    assertTenantId(tenantId);
    assertNoOpenTenantTx('redis');
    const value = await this.redis.get(statusKey(tenantId));
    return value === null ? null : (parseStatusValue(value) ?? null);
  }

  async publish(tenantId: string, snapshot: TenantStatusSnapshot): Promise<void> {
    assertTenantId(tenantId);
    assertNoOpenTenantTx('redis');
    const value = formatStatusValue(snapshot);
    // Monotonic: the control relay replays old outbox rows (at-least-once), so a lower status_version
    // must never overwrite a newer value. Equal versions are re-SET and re-PUBLISHed (idempotent).
    await this.redis.eval(
      MONOTONIC_PUBLISH_LUA,
      1,
      statusKey(tenantId),
      value,
      snapshot.statusVersion.toString(),
      STATUS_CHANNEL,
      `${tenantId}:${value}`,
    );
  }
}

/** Parses a `ctl:tenant-status` message; `undefined` for anything malformed (ignored). */
export function parseStatusMessage(
  message: string,
): { tenantId: string; status: TenantStatus; statusVersion: bigint } | undefined {
  const m = /^([0-9a-f-]{36}):([A-Z_]+):([1-9][0-9]{0,18})$/.exec(message);
  if (!m || !UUID.test(m[1]!) || !isTenantStatus(m[2])) return undefined;
  return { tenantId: m[1]!, status: m[2], statusVersion: BigInt(m[3]!) };
}

export class RedisControlStatusSubscriber implements TenantStatusSubscriber {
  /** `redis` must be a connection used for nothing else (it enters subscribe mode). */
  constructor(private readonly redis: Redis) {}

  async subscribe(
    onChange: (tenantId: string, status: TenantStatus) => void,
  ): Promise<() => Promise<void>> {
    assertNoOpenTenantTx('redis');
    const listener = (channel: string, message: string) => {
      if (channel !== STATUS_CHANNEL) return;
      const parsed = parseStatusMessage(message);
      if (parsed) onChange(parsed.tenantId, parsed.status);
    };
    this.redis.on('message', listener);
    await this.redis.subscribe(STATUS_CHANNEL);
    return async () => {
      this.redis.off('message', listener);
      await this.redis.unsubscribe(STATUS_CHANNEL);
    };
  }
}
