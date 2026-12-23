// JOB-019 / API-066 adapters: KMS inventory through the AWS SDK KMS client (LocalStack locally) and a Redis
// store for the snapshot. [DERIVED, D-candidate D-23] The LLD names no table for telemetry (DB-018 is the key
// inventory only), so the latest snapshot and the monthly request counters live in redis-control with a TTL.
import type { KMS, ListAliasesCommandOutput, ListKeysCommandOutput } from '@aws-sdk/client-kms';

import type {
  KmsInventoryReader,
  KmsInventorySnapshot,
  KmsTelemetryStore,
} from '../application/kms-telemetry.js';

const TENANT_ALIAS = /^alias\/ems\/([a-z0-9][a-z0-9-]{0,30})\/t\/[^/]+\/kek-([ab])$/;
const CLASS_C_ALIAS = /^alias\/ems\/([a-z0-9][a-z0-9-]{0,30})\/platform\/class-c$/;
const MAX_PAGES = 1000;

export type KmsInventoryClient = Pick<KMS, 'listKeys' | 'listAliases'>;

export class AwsKmsInventoryReader implements KmsInventoryReader {
  /** `clients`: region -> KMS client (primary and the DR replica region). */
  constructor(
    private readonly clients: ReadonlyMap<string, KmsInventoryClient>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async inventory(): Promise<KmsInventorySnapshot> {
    const byRegion: Record<string, number> = {};
    const byEnv: Record<string, number> = {};
    const byClass = { A: 0, B: 0, C: 0, other: 0 };
    let total = 0;
    for (const [region, kms] of this.clients) {
      let keys = 0;
      let marker: string | undefined;
      for (let i = 0; i < MAX_PAGES; i += 1) {
        const out: ListKeysCommandOutput = await kms.listKeys({
          ...(marker ? { Marker: marker } : {}),
          Limit: 100,
        });
        keys += out.Keys?.length ?? 0;
        if (!out.Truncated || !out.NextMarker) break;
        marker = out.NextMarker;
      }
      byRegion[region] = keys;
      total += keys;

      let aliasedKeys = 0;
      marker = undefined;
      for (let i = 0; i < MAX_PAGES; i += 1) {
        const out: ListAliasesCommandOutput = await kms.listAliases({
          ...(marker ? { Marker: marker } : {}),
          Limit: 100,
        });
        for (const a of out.Aliases ?? []) {
          const name = a.AliasName ?? '';
          const t = TENANT_ALIAS.exec(name);
          const c = CLASS_C_ALIAS.exec(name);
          if (t) {
            byClass[t[2] === 'a' ? 'A' : 'B'] += 1;
            byEnv[t[1]!] = (byEnv[t[1]!] ?? 0) + 1;
            aliasedKeys += 1;
          } else if (c) {
            byClass.C += 1;
            byEnv[c[1]!] = (byEnv[c[1]!] ?? 0) + 1;
            aliasedKeys += 1;
          }
        }
        if (!out.Truncated || !out.NextMarker) break;
        marker = out.NextMarker;
      }
      byClass.other += Math.max(0, keys - aliasedKeys);
    }
    return { collectedAt: this.now().toISOString(), total, byRegion, byClass, byEnv };
  }
}

/** Structural subset of ioredis used here. */
export interface TelemetryRedis {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  hincrby(key: string, field: string, by: number): Promise<number>;
  hgetall(key: string): Promise<Record<string, string>>;
  expire(key: string, seconds: number): Promise<number>;
}

/** [DERIVED] ~100 days: the current and the previous two months stay readable. */
export const KMS_TELEMETRY_TTL_SECONDS = 100 * 86_400;

export class RedisKmsTelemetryStore implements KmsTelemetryStore {
  constructor(
    private readonly redis: TelemetryRedis,
    private readonly ttlSeconds = KMS_TELEMETRY_TTL_SECONDS,
  ) {}

  private snapKey = (m: string): string => `crypto:kms:telemetry:snapshot:${m}`;
  private reqKey = (m: string): string => `crypto:kms:telemetry:requests:${m}`;

  async saveSnapshot(month: string, s: KmsInventorySnapshot): Promise<void> {
    await this.redis.set(this.snapKey(month), JSON.stringify(s), 'EX', this.ttlSeconds);
  }

  async loadSnapshot(month: string): Promise<KmsInventorySnapshot | null> {
    const raw = await this.redis.get(this.snapKey(month));
    return raw === null ? null : (JSON.parse(raw) as KmsInventorySnapshot);
  }

  async addRequests(month: string, d: { requests: number; throttled: number }): Promise<void> {
    const k = this.reqKey(month);
    await this.redis.hincrby(k, 'requests', Math.trunc(d.requests));
    await this.redis.hincrby(k, 'throttled', Math.trunc(d.throttled));
    await this.redis.expire(k, this.ttlSeconds);
  }

  async loadRequests(month: string): Promise<{ requests: number; throttled: number }> {
    const h = await this.redis.hgetall(this.reqKey(month));
    return { requests: Number(h['requests'] ?? 0), throttled: Number(h['throttled'] ?? 0) };
  }
}
