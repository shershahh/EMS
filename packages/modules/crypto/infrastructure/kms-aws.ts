// AWS KMS adapter (R0 LLD §11.5 integration row "AWS KMS | KmsPort / adapters/kms-aws": IAM role per
// deployable; SDK retry standard mode, 3; ESDK cache; ThrottlingException metric). ADR-010: AWS KMS.
// Local and integration runs point `endpoint` at LocalStack KMS (§14.5 `local`, §15.1 tooling).
//
// Metrics (§14.1 key names): `kms_requests_total{op,result}` once per logical request (after SDK
// retries) and `kms_throttled_total` per request that ended throttled.
// [DERIVED] label values: op = KMS API name (e.g. GenerateDataKey); result = ok | throttled | error.
import { KMS } from '@aws-sdk/client-kms';
import { metrics, type Meter } from '@opentelemetry/api';

import type { ClassCKeyResolver } from '../ports/index.js';

export const KMS_REQUESTS_TOTAL = 'kms_requests_total';
export const KMS_THROTTLED_TOTAL = 'kms_throttled_total';

/** [DERIVED] §11.5 "standard mode, 3" read as the SDK's `maxAttempts` (total attempts). */
export const KMS_MAX_ATTEMPTS = 3;

const THROTTLE_NAMES = new Set(['ThrottlingException', 'LimitExceededException']);
/** Errors after which a retry later can succeed: KMS throttled or down (§14.3 row "KMS throttled/down"). */
const TRANSIENT_NAMES = new Set([
  ...THROTTLE_NAMES,
  'KMSInternalException',
  'DependencyTimeoutException',
  'TimeoutError',
  'RequestTimeout',
]);
const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
]);

interface AwsLikeError {
  name?: string;
  code?: string;
  $metadata?: { httpStatusCode?: number };
  $retryable?: unknown;
}

export function isKmsThrottle(e: unknown): boolean {
  return (
    typeof e === 'object' && e !== null && THROTTLE_NAMES.has(String((e as AwsLikeError).name))
  );
}

/** True when KMS could not be reached or answered with a transient failure. */
export function isKmsUnavailable(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const err = e as AwsLikeError;
  if (TRANSIENT_NAMES.has(String(err.name))) return true;
  if (err.code !== undefined && NETWORK_CODES.has(err.code)) return true;
  const status = err.$metadata?.httpStatusCode;
  return typeof status === 'number' && status >= 500;
}

export interface KmsClientOptions {
  /** Runtime region (§5.4.9.1: runtime uses the `ap-south-1` primary only). */
  readonly region: string;
  /** LocalStack / test endpoint; unset in AWS (default endpoint resolution). */
  readonly endpoint?: string;
  /** Static credentials for LocalStack only; in AWS the IAM role of the deployable is used. */
  readonly credentials?: { accessKeyId: string; secretAccessKey: string };
  readonly meter?: Meter;
  /** Optional in-process request tally (JOB-019 telemetry source); additive, no effect when unset. */
  readonly tally?: KmsRequestTally;
}

/** Process-local KMS request tally; JOB-019 flushes the delta into the monthly counters. */
export class KmsRequestTally {
  private total = 0;
  private throttled = 0;

  record(result: 'ok' | 'throttled' | 'error'): void {
    this.total += 1;
    if (result === 'throttled') this.throttled += 1;
  }

  /** Returns the counts since the previous call and resets them. */
  drain(): { requests: number; throttled: number } {
    const out = { requests: this.total, throttled: this.throttled };
    this.total = 0;
    this.throttled = 0;
    return out;
  }
}

/**
 * Returns the ESDK `clientProvider`: one KMS client per region, cached (the ESDK passes the region
 * parsed from each key ARN). Every client carries the metrics middleware.
 */
export function kmsClientProvider(options: KmsClientOptions): (region: string) => KMS {
  const meter = options.meter ?? metrics.getMeter('ems.crypto');
  const requests = meter.createCounter(KMS_REQUESTS_TOTAL, {
    description: 'KMS requests by API and result',
  });
  const throttled = meter.createCounter(KMS_THROTTLED_TOTAL, {
    description: 'KMS requests that ended throttled',
  });
  const clients = new Map<string, KMS>();
  return (region: string): KMS => {
    const r = region || options.region;
    let client = clients.get(r);
    if (client) return client;
    client = new KMS({
      region: r,
      maxAttempts: KMS_MAX_ATTEMPTS,
      retryMode: 'standard',
      ...(options.endpoint === undefined ? {} : { endpoint: options.endpoint }),
      ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
    });
    client.middlewareStack.add(
      (next, context) => async (args) => {
        const op = String(context.commandName ?? 'unknown').replace(/Command$/, '');
        try {
          const out = await next(args);
          requests.add(1, { op, result: 'ok' });
          options.tally?.record('ok');
          return out;
        } catch (e) {
          const isThrottle = isKmsThrottle(e);
          requests.add(1, { op, result: isThrottle ? 'throttled' : 'error' });
          options.tally?.record(isThrottle ? 'throttled' : 'error');
          if (isThrottle) throttled.add(1);
          throw e;
        }
      },
      { step: 'initialize', name: 'emsKmsMetrics', priority: 'high' },
    );
    clients.set(r, client);
    return client;
  };
}

/** `alias/ems/{env}/platform/class-c` (§5.4.9 KMS lifecycle table, CONF-R0-09). */
export function classCAlias(env: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(env)) throw new TypeError('env must be a lowercase slug');
  return `alias/ems/${env}/platform/class-c`;
}

/** Resolves the Class C alias to its key ARN with `DescribeKey`; the result is cached ≤ `ttlMs`. */
export class KmsClassCKeyResolver implements ClassCKeyResolver {
  private cached: { arn: string; expiresAt: number } | undefined;

  constructor(
    private readonly kms: Pick<KMS, 'describeKey'>,
    private readonly env: string,
    private readonly ttlMs = 300_000,
    private readonly now: () => number = Date.now,
  ) {}

  async arn(): Promise<string> {
    const t = this.now();
    if (this.cached && this.cached.expiresAt > t) return this.cached.arn;
    const out = await this.kms.describeKey({ KeyId: classCAlias(this.env) });
    const arn = out.KeyMetadata?.Arn;
    if (!arn) throw new Error('Class C key alias did not resolve to a key ARN');
    this.cached = { arn, expiresAt: t + this.ttlMs };
    return arn;
  }
}
