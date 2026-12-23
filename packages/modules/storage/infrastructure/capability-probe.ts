// Provider capability probe (R0 LLD §5.4.10 "Capability probe"; [BP] §3.4.7; TEST-047).
//   For each provider, on registration and daily (JOB-021, API-065): put/get/head/delete/presign round
//   trip, multipart, and — for WORM targets — Object Lock retention set and a DeleteObject that must
//   fail. A failed probe blocks assigning the provider as an archive target.
// This file RUNS the probe and returns the result. Writing it to `control.storage_providers`
// (capabilities, probe_status, probed_at, worm_capable) is a platform write with platform audit
// (§6.5 "Storage providers … platform audit"), which waits on PA-1; JOB-021 scheduling waits on
// S03-C2b (BullMQ); API-065 waits on PJWT (OPEN-R0-02). Not done here.
//
// [DERIVED, CONF-IMPL-R0-07] mechanical choices, owner to ratify:
//   * probe keys `{role}/_probe/{runId}/…` per run (JOB-021 idempotency "probe object key per run");
//   * round trip on every non-WORM bucket in bucket_map; presign + multipart on the first of
//     QUARANTINE, PUBLIC, A, B that is mapped;
//   * lifecycle = the QUARANTINE bucket has ≥ 1 enabled lifecycle rule (§5.4.10 quarantine 7-day expiry);
//   * WORM deny-delete object: explicit COMPLIANCE retention of 1 day (smallest footprint that still
//     proves the lock; the bucket default retention may be years);
//   * eventNotifications is not probed and reported false ([BP] §3.4.5: the pipeline never relies on
//     provider event notifications).
import { randomUUID, createHash } from 'node:crypto';
import { Readable } from 'node:stream';

import {
  DeleteObjectCommand,
  GetBucketLifecycleConfigurationCommand,
  GetBucketVersioningCommand,
  GetObjectLockConfigurationCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';

import type { BucketRole } from '../domain/keys.js';
import type { ProviderCapabilities } from '../ports/index.js';
import type { S3StorageProvider } from './s3-storage-provider.js';
import { MULTIPART_PART_SIZE } from './s3-storage-provider.js';

export interface ProbeCheck {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface ProbeResult {
  providerId: string;
  runId: string;
  status: 'PASS' | 'FAIL';
  capabilities: ProviderCapabilities;
  /** true only after a PASS including the Object Lock deny-delete test (DB-016 `worm_capable`). */
  wormCapable: boolean;
  checks: ProbeCheck[];
  probedAt: Date;
}

export interface ProbeOptions {
  /** Fetch used for the presigned URL round trip (tests may inject one). */
  fetch?: typeof globalThis.fetch;
  now?: () => Date;
  runId?: string;
}

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest();

async function readAll(r: Readable): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const c of r) parts.push(Buffer.from(c as Uint8Array));
  return Buffer.concat(parts);
}

function errText(e: unknown): string {
  const x = e as { name?: string; reason?: string; message?: string };
  return x.reason ?? x.name ?? x.message ?? 'error';
}

export async function runCapabilityProbe(
  provider: S3StorageProvider,
  bucketMap: Record<string, string>,
  opts: ProbeOptions = {},
): Promise<ProbeResult> {
  const fetchFn = opts.fetch ?? globalThis.fetch;
  const now = opts.now ?? (() => new Date());
  const runId = opts.runId ?? randomUUID();
  const checks: ProbeCheck[] = [];
  const check = async (name: string, fn: () => Promise<string | void>): Promise<boolean> => {
    try {
      const detail = await fn();
      checks.push(detail ? { name, ok: true, detail } : { name, ok: true });
      return true;
    } catch (e) {
      checks.push({ name, ok: false, detail: errText(e) });
      return false;
    }
  };
  const mapped = (r: BucketRole) => typeof bucketMap[r] === 'string' && bucketMap[r] !== '';
  const probeKey = (r: BucketRole, leaf: string) => `${r}/_probe/${runId}/${leaf}`;
  const payload = Buffer.from(`ems capability probe ${runId}`);

  // 1. put / head / get / delete round trip on every non-WORM bucket.
  let roundTrip = true;
  for (const role of (['A', 'B', 'PUBLIC', 'QUARANTINE'] as const).filter(mapped)) {
    roundTrip =
      (await check(`roundtrip:${role}`, async () => {
        const key = probeKey(role, 'roundtrip');
        await provider.putObject(key, payload, {
          sha256: sha(payload),
          contentType: 'application/octet-stream',
          contentLength: payload.length,
          metadata: { probe: runId },
        });
        const meta = await provider.headObject(key);
        if (meta.size !== payload.length) throw new Error('head size mismatch');
        const got = await readAll(await provider.getObject(key));
        if (!got.equals(payload)) throw new Error('get body mismatch');
        await provider.deleteObject(key);
        try {
          await provider.headObject(key);
          throw new Error('object still present after delete');
        } catch (e) {
          if ((e as { reason?: string }).reason !== 'NOT_FOUND') throw e;
        }
      })) && roundTrip;
  }

  // 2. presigned PUT + GET and 3. multipart, on one working bucket.
  const work = (['QUARANTINE', 'PUBLIC', 'A', 'B'] as const).find(mapped);
  let presign = false;
  let multipart = false;
  if (work) {
    presign = await check(`presign:${work}`, async () => {
      const key = probeKey(work, 'presign');
      const put = await provider.presignPut(key, {
        ttlSec: 60,
        contentLengthRange: [payload.length, payload.length],
        contentType: 'application/octet-stream',
        sha256: sha(payload),
      });
      // fetch sets Content-Length itself (forbidden request header); the signature still pins it.
      const sendHeaders = Object.fromEntries(
        Object.entries(put.headers).filter(([h]) => h !== 'content-length'),
      );
      const res = await fetchFn(put.url, { method: 'PUT', headers: sendHeaders, body: payload });
      if (!res.ok) throw new Error(`presigned PUT HTTP ${res.status}`);
      const get = await provider.presignGet(key, { ttlSec: 60, responseDisposition: 'attachment' });
      const res2 = await fetchFn(get.url);
      if (!res2.ok) throw new Error(`presigned GET HTTP ${res2.status}`);
      if (!Buffer.from(await res2.arrayBuffer()).equals(payload))
        throw new Error('presigned GET body');
      await provider.deleteObject(key);
    });
    multipart = await check(`multipart:${work}`, async () => {
      const key = probeKey(work, 'multipart');
      const size = MULTIPART_PART_SIZE + 1024; // two parts
      const body = Buffer.alloc(size, 7);
      await provider.putObject(key, Readable.from([body]), {
        sha256: sha(body),
        contentType: 'application/octet-stream',
        contentLength: size,
        metadata: { probe: runId },
      });
      if ((await provider.headObject(key)).size !== size)
        throw new Error('multipart size mismatch');
      await provider.deleteObject(key);
    });
  } else {
    checks.push({ name: 'presign', ok: false, detail: 'no non-WORM bucket mapped' });
    checks.push({ name: 'multipart', ok: false, detail: 'no non-WORM bucket mapped' });
  }

  // 4. lifecycle on the quarantine bucket.
  let lifecycle = false;
  if (mapped('QUARANTINE'))
    lifecycle = await check('lifecycle:QUARANTINE', async () => {
      const out = await provider.client.send(
        new GetBucketLifecycleConfigurationCommand({ Bucket: bucketMap.QUARANTINE }),
      );
      if (!(out.Rules ?? []).some((r) => r.Status === 'Enabled'))
        throw new Error('no enabled lifecycle rule');
    });

  // 5. WORM: versioning, Object Lock enabled, retention set, deny-delete of the locked version.
  let versioning = false;
  let objectLock = false;
  let wormDenyDelete = false;
  if (mapped('WORM')) {
    const bucket = bucketMap.WORM!;
    versioning = await check('versioning:WORM', async () => {
      const out = await provider.client.send(new GetBucketVersioningCommand({ Bucket: bucket }));
      if (out.Status !== 'Enabled') throw new Error(`versioning ${out.Status ?? 'off'}`);
    });
    objectLock = await check('objectLock:WORM', async () => {
      const out = await provider.client.send(
        new GetObjectLockConfigurationCommand({ Bucket: bucket }),
      );
      if (out.ObjectLockConfiguration?.ObjectLockEnabled !== 'Enabled')
        throw new Error('object lock not enabled');
    });
    if (objectLock)
      wormDenyDelete = await check('wormDenyDelete:WORM', async () => {
        const physical = `_probe/${runId}/worm`;
        const put = await provider.client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: physical,
            Body: payload,
            ContentLength: payload.length,
            ChecksumSHA256: sha(payload).toString('base64'),
            ObjectLockMode: 'COMPLIANCE',
            ObjectLockRetainUntilDate: new Date(now().getTime() + 24 * 3600 * 1000),
          }),
        );
        if (!put.VersionId) throw new Error('no version id on WORM put');
        try {
          await provider.client.send(
            new DeleteObjectCommand({ Bucket: bucket, Key: physical, VersionId: put.VersionId }),
          );
        } catch {
          return 'delete of the locked version refused';
        }
        throw new Error('delete of a locked version succeeded');
      });
  }

  const capabilities: ProviderCapabilities = {
    objectLock: objectLock && wormDenyDelete,
    versioning,
    lifecycle,
    multipart,
    presign,
    eventNotifications: false,
  };
  const pass = checks.every((c) => c.ok) && roundTrip;
  return {
    providerId: provider.id,
    runId,
    status: pass ? 'PASS' : 'FAIL',
    capabilities,
    wormCapable: pass && mapped('WORM') && versioning && objectLock && wormDenyDelete,
    checks,
    probedAt: now(),
  };
}
