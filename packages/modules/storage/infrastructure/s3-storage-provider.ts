// S3-compatible IStorageProvider adapter (R0 LLD §5.4.10; [BP] §3.4.2). One adapter serves CF-R2,
// S3 ap-south-1 and MinIO; the differences are configuration, pinned as in [BP] §3.4.2:
//   forcePathStyle per provider, region "auto" for CF-R2, explicit endpoint,
//   requestChecksumCalculation / responseChecksumValidation = "WHEN_REQUIRED".
// Rules carried here: all objects private, no ACLs ([BP] §3.4.4 rule 1); presigned URLs TTL ≤ 300 s
// with content type, length and SHA-256 pinned (R0 LLD §11.3); write-once keys ([BP] §3.4.3).
// [DERIVED, CONF-IMPL-R0-07] write-once on single PUT uses a conditional write (`If-None-Match: *`);
// streamed bodies use multipart upload (lib-storage, 8 MiB parts) after a HEAD existence check.
import { Readable } from 'node:stream';

import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import { parseLogicalKey, type BucketRole, type ResolvedKey } from '../domain/keys.js';
import type {
  ByteRange,
  IStorageProvider,
  ObjectMeta,
  Page,
  PresignGetOptions,
  PresignPutOptions,
  ProviderCapabilities,
  PutOptions,
  PutResult,
  StorageCredentials,
  StorageProviderRecord,
  Url,
} from '../ports/index.js';

/** R0 LLD §11.3 "Signed URLs": presigned PUT/GET TTL ≤ 300 s. */
export const MAX_PRESIGN_TTL_SEC = 300;
export const MULTIPART_PART_SIZE = 8 * 1024 * 1024;

export type StorageErrorReason =
  'NOT_FOUND' | 'ALREADY_EXISTS' | 'NO_BUCKET' | 'INVALID_ARGUMENT' | 'PROVIDER_ERROR';

export class StorageError extends Error {
  constructor(
    readonly reason: StorageErrorReason,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'StorageError';
  }
}

export interface S3StorageProviderConfig {
  id: string;
  kind: StorageProviderRecord['kind'];
  endpoint: string;
  region: string;
  forcePathStyle: boolean;
  bucketMap: Record<string, string>;
  credentials: StorageCredentials;
  /** Last probe result from `control.storage_providers.capabilities`; missing flags are false. */
  capabilities?: Partial<ProviderCapabilities>;
}

const NO_CAPS: ProviderCapabilities = {
  objectLock: false,
  versioning: false,
  lifecycle: false,
  multipart: false,
  presign: false,
  eventNotifications: false,
};

function hex(b: Uint8Array): string {
  return Buffer.from(b).toString('hex');
}

function sha256Of(b: Uint8Array, name = 'sha256'): Uint8Array {
  if (!(b instanceof Uint8Array) || b.length !== 32)
    throw new StorageError('INVALID_ARGUMENT', `${name} must be 32 bytes`);
  return b;
}

function positiveLength(n: number): number {
  if (!Number.isSafeInteger(n) || n <= 0)
    throw new StorageError('INVALID_ARGUMENT', 'content length must be a positive integer');
  return n;
}

function ttl(sec: number): number {
  if (!Number.isInteger(sec) || sec <= 0 || sec > MAX_PRESIGN_TTL_SEC)
    throw new StorageError('INVALID_ARGUMENT', `ttlSec must be 1..${MAX_PRESIGN_TTL_SEC}`);
  return sec;
}

function status(e: unknown): number | undefined {
  return (e as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
}

function mapError(e: unknown, key: string): StorageError {
  if (e instanceof StorageError) return e;
  const code = status(e);
  const name = (e as { name?: string })?.name;
  if (code === 404 || name === 'NotFound' || name === 'NoSuchKey')
    return new StorageError('NOT_FOUND', `object not found: ${key}`, { cause: e });
  if (code === 412 || name === 'PreconditionFailed')
    return new StorageError('ALREADY_EXISTS', `object already exists: ${key}`, { cause: e });
  const msg = e instanceof S3ServiceException ? `${e.name}` : 'provider request failed';
  return new StorageError('PROVIDER_ERROR', msg, { cause: e });
}

export class S3StorageProvider implements IStorageProvider {
  readonly id: string;
  readonly client: S3Client;
  private readonly bucketMap: Record<string, string>;
  private readonly caps: ProviderCapabilities;

  constructor(cfg: S3StorageProviderConfig) {
    this.id = cfg.id;
    this.bucketMap = { ...cfg.bucketMap };
    this.caps = { ...NO_CAPS, ...cfg.capabilities };
    this.client = new S3Client({
      endpoint: cfg.endpoint,
      region: cfg.kind === 'CF_R2' ? 'auto' : cfg.region,
      forcePathStyle: cfg.forcePathStyle,
      credentials: cfg.credentials,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  capabilities(): ProviderCapabilities {
    return { ...this.caps };
  }

  /** Bucket name for a role, or NO_BUCKET when the provider's bucket_map has no such entry. */
  bucketFor(role: BucketRole): string {
    const b = this.bucketMap[role];
    if (typeof b !== 'string' || b === '')
      throw new StorageError('NO_BUCKET', `provider ${this.id} has no ${role} bucket`);
    return b;
  }

  /** Logical key → bucket + physical key (see domain/keys.ts). */
  locate(key: string): ResolvedKey & { bucket: string } {
    let r: ResolvedKey;
    try {
      r = parseLogicalKey(key);
    } catch (e) {
      throw new StorageError('INVALID_ARGUMENT', (e as Error).message);
    }
    return { ...r, bucket: this.bucketFor(r.role) };
  }

  async putObject(key: string, body: Uint8Array | Readable, opts: PutOptions): Promise<PutResult> {
    const { bucket, physicalKey } = this.locate(key);
    const sha = sha256Of(opts.sha256);
    const length = positiveLength(opts.contentLength);
    const common = {
      Bucket: bucket,
      Key: physicalKey,
      ContentType: opts.contentType,
      Metadata: { ...opts.metadata },
    };
    try {
      if (opts.retention && !(body instanceof Uint8Array))
        throw new StorageError(
          'INVALID_ARGUMENT',
          'retention needs a single-PUT (Uint8Array) body',
        );
      if (body instanceof Uint8Array) {
        if (body.length !== length)
          throw new StorageError('INVALID_ARGUMENT', 'body length differs from contentLength');
        const out = await this.client.send(
          new PutObjectCommand({
            ...common,
            Body: body,
            ContentLength: length,
            ChecksumSHA256: Buffer.from(sha).toString('base64'),
            IfNoneMatch: '*',
            ...(opts.retention
              ? {
                  ObjectLockMode: opts.retention.mode,
                  ObjectLockRetainUntilDate: opts.retention.retainUntil,
                }
              : {}),
          }),
        );
        return { key, size: length, sha256: hex(sha), versionId: out.VersionId ?? null };
      }
      if (await this.exists(bucket, physicalKey))
        throw new StorageError('ALREADY_EXISTS', `object already exists: ${key}`);
      const upload = new Upload({
        client: this.client,
        params: { ...common, Body: body },
        partSize: MULTIPART_PART_SIZE,
        queueSize: 2,
        leavePartsOnError: false,
      });
      const out = await upload.done();
      const meta = await this.headObject(key);
      if (meta.size !== length)
        throw new StorageError('INVALID_ARGUMENT', 'stored size differs from contentLength');
      return {
        key,
        size: length,
        sha256: hex(sha),
        versionId: ('VersionId' in out ? out.VersionId : undefined) ?? null,
      };
    } catch (e) {
      throw mapError(e, key);
    }
  }

  async getObject(key: string, range?: ByteRange): Promise<Readable> {
    const { bucket, physicalKey } = this.locate(key);
    if (range && (!(range.start >= 0) || !(range.end >= range.start)))
      throw new StorageError('INVALID_ARGUMENT', 'invalid byte range');
    try {
      const out = await this.client.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: physicalKey,
          Range: range ? `bytes=${range.start}-${range.end}` : undefined,
        }),
      );
      if (!(out.Body instanceof Readable))
        throw new StorageError('PROVIDER_ERROR', 'no body stream');
      return out.Body;
    } catch (e) {
      throw mapError(e, key);
    }
  }

  async headObject(key: string): Promise<ObjectMeta> {
    const { bucket, physicalKey } = this.locate(key);
    try {
      const out = await this.client.send(
        new HeadObjectCommand({ Bucket: bucket, Key: physicalKey }),
      );
      return {
        key,
        size: out.ContentLength ?? 0,
        contentType: out.ContentType ?? null,
        lastModified: out.LastModified ?? null,
        metadata: { ...out.Metadata },
      };
    } catch (e) {
      throw mapError(e, key);
    }
  }

  async deleteObject(key: string): Promise<void> {
    const { bucket, physicalKey } = this.locate(key);
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: bucket, Key: physicalKey }));
    } catch (e) {
      throw mapError(e, key);
    }
  }

  async copyObject(srcKey: string, dstKey: string): Promise<void> {
    const src = this.locate(srcKey);
    const dst = this.locate(dstKey);
    try {
      if (await this.exists(dst.bucket, dst.physicalKey))
        throw new StorageError('ALREADY_EXISTS', `object already exists: ${dstKey}`);
      await this.client.send(
        new CopyObjectCommand({
          Bucket: dst.bucket,
          Key: dst.physicalKey,
          CopySource: `${src.bucket}/${src.physicalKey.split('/').map(encodeURIComponent).join('/')}`,
          MetadataDirective: 'COPY',
        }),
      );
    } catch (e) {
      throw mapError(e, srcKey);
    }
  }

  async presignPut(key: string, opts: PresignPutOptions): Promise<Url> {
    const { bucket, physicalKey } = this.locate(key);
    const ttlSec = ttl(opts.ttlSec);
    const [min, max] = opts.contentLengthRange;
    // A presigned PUT signs one Content-Length; a range would need a POST policy (not in the port).
    if (min !== max)
      throw new StorageError(
        'INVALID_ARGUMENT',
        'presignPut pins an exact length: min must equal max',
      );
    const length = positiveLength(max);
    const checksum = Buffer.from(sha256Of(opts.sha256)).toString('base64');
    const url = await getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: bucket,
        Key: physicalKey,
        ContentType: opts.contentType,
        ContentLength: length,
        ChecksumSHA256: checksum,
      }),
      {
        expiresIn: ttlSec,
        signableHeaders: new Set(['content-type', 'content-length', 'x-amz-checksum-sha256']),
        unhoistableHeaders: new Set(['x-amz-checksum-sha256']),
      },
    );
    return {
      method: 'PUT',
      url,
      headers: {
        'content-type': opts.contentType,
        'content-length': String(length),
        'x-amz-checksum-sha256': checksum,
      },
      expiresAt: new Date(Date.now() + ttlSec * 1000),
    };
  }

  async presignGet(key: string, opts: PresignGetOptions): Promise<Url> {
    const { bucket, physicalKey } = this.locate(key);
    const ttlSec = ttl(opts.ttlSec);
    const url = await getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: physicalKey,
        ResponseContentDisposition: opts.responseDisposition,
      }),
      { expiresIn: ttlSec },
    );
    return { method: 'GET', url, headers: {}, expiresAt: new Date(Date.now() + ttlSec * 1000) };
  }

  async listPrefix(prefix: string, cursor?: string | null): Promise<Page> {
    let r: ResolvedKey;
    try {
      r = parseLogicalKey(prefix, { prefix: true });
    } catch (e) {
      throw new StorageError('INVALID_ARGUMENT', (e as Error).message);
    }
    const bucket = this.bucketFor(r.role);
    try {
      const out = await this.client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: r.physicalKey,
          ContinuationToken: cursor ?? undefined,
          MaxKeys: 1000,
        }),
      );
      return {
        items: (out.Contents ?? []).map((o) => ({
          key: `${r.role}/${o.Key ?? ''}`,
          size: o.Size ?? 0,
          lastModified: o.LastModified ?? null,
        })),
        nextCursor: out.IsTruncated ? (out.NextContinuationToken ?? null) : null,
      };
    } catch (e) {
      throw mapError(e, prefix);
    }
  }

  private async exists(bucket: string, physicalKey: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: bucket, Key: physicalKey }));
      return true;
    } catch (e) {
      if (status(e) === 404 || (e as { name?: string })?.name === 'NotFound') return false;
      throw e;
    }
  }

  destroy(): void {
    this.client.destroy();
  }
}
