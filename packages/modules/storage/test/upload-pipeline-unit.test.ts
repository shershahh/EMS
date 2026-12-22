// Unit tests (no Docker, no network): S10 upload pipeline pure rules and ports (R0 LLD §5.2.4 SO-01..SO-06,
// §11.3). Covers: SO-01 request validation (validateInitiate), duck-typed provider NOT_FOUND, EVT-019
// classification mapping, MagicByteSniffer (§11.3 MIME validation, fail closed), FieldCryptoObjectCipher
// (context purpose `object`), and AccessService (API-050/051) authorization / state gating / range logic
// against a scripted TenantTx. The SQL itself is exercised on real PostgreSQL in upload-pipeline.int.test.ts.
import { Readable } from 'node:stream';

import { describe, expect, it, vi } from 'vitest';

import {
  AccessService,
  FieldCryptoObjectCipher,
  MagicByteSniffer,
  PRIVATE_DOWNLOAD_HEADERS,
  UploadError,
  UPLOAD_TTL_SEC,
  DOWNLOAD_TTL_SEC,
  EXPIRE_GRACE_SEC,
  eventClassification,
  isProviderNotFound,
  validateInitiate,
  type FieldCrypto,
  type IStorageProvider,
  type ObjectAccessAuthorizer,
  type ObjectCipher,
  type PurposePolicy,
  type StorageAudit,
  type StorageContext,
  type StorageTx,
} from '../public/index.js';

const T = '0193e0a0-0000-7000-8000-000000000001';
const U = '0193e0a0-0000-7000-8000-0000000000a1';
const OBJ = '0193e0a0-0000-7000-8000-0000000000b1';
const SHA = 'a'.repeat(64);

const policy: PurposePolicy = {
  code: 'org.entity_document',
  ownerModule: 'org',
  dataClass: 'B',
  maxBytes: 1000,
  allowedTypes: ['application/pdf', 'image/png'],
  requiredPermission: 'org.entity.write',
};
const req = (over: Record<string, unknown> = {}) => ({
  purpose: 'org.entity_document',
  fileName: 'gst.pdf',
  contentType: 'application/pdf',
  size: 100,
  sha256: SHA,
  ...over,
});
const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof UploadError ? `${e.code}` : `OTHER:${String(e)}`;
  }
  return 'OK';
};

describe('constants (R0 LLD §11.3 Signed URLs, §5.2.4 SO-05)', () => {
  it('upload TTL <= 300 s, download TTL <= 5 min, expiry grace 1 h', () => {
    expect(UPLOAD_TTL_SEC).toBeLessThanOrEqual(300);
    expect(DOWNLOAD_TTL_SEC).toBeLessThanOrEqual(300);
    expect(EXPIRE_GRACE_SEC).toBe(3600);
  });
  it('private downloads are never cacheable and always attachments (SEC-008)', () => {
    expect(PRIVATE_DOWNLOAD_HEADERS['Cache-Control']).toBe('private, no-store');
    expect(PRIVATE_DOWNLOAD_HEADERS['Content-Disposition']).toBe('attachment');
    expect(Object.isFrozen(PRIVATE_DOWNLOAD_HEADERS)).toBe(true);
  });
});

describe('SO-01 validateInitiate', () => {
  it('accepts a valid request and normalises type, checksum and owner ref', () => {
    const v = validateInitiate(
      policy,
      req({
        contentType: ' Application/PDF ',
        sha256: 'A'.repeat(64),
        ownerRefType: 'legal_entity',
        ownerRefId: '0193E0A0-0000-7000-8000-0000000000C1',
      }),
    );
    expect(v).toEqual({
      purpose: 'org.entity_document',
      contentType: 'application/pdf',
      size: 100,
      sha256Hex: SHA,
      ownerRefType: 'legal_entity',
      ownerRefId: '0193e0a0-0000-7000-8000-0000000000c1',
    });
  });
  it('size boundary: exactly max_bytes passes, max+1 fails, 0 / negative / fractional / NaN fail', () => {
    expect(code(() => validateInitiate(policy, req({ size: 1000 })))).toBe('OK');
    for (const size of [1001, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])
      expect(code(() => validateInitiate(policy, req({ size })))).toBe('VALIDATION_FAILED');
  });
  it('rejects a content type outside the purpose allowlist (also a smuggled parameter)', () => {
    for (const contentType of ['text/html', 'application/x-msdownload', 'application/pdf; x=1', ''])
      expect(code(() => validateInitiate(policy, req({ contentType })))).toBe('VALIDATION_FAILED');
  });
  it('rejects a malformed SHA-256 (length, non-hex)', () => {
    for (const sha256 of ['', 'a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64)])
      expect(code(() => validateInitiate(policy, req({ sha256 })))).toBe('VALIDATION_FAILED');
  });
  it('rejects bad file names: empty, > 255, path separators, control characters', () => {
    for (const fileName of [
      '',
      'a'.repeat(256),
      '../x.pdf',
      'a/b.pdf',
      'a\\b.pdf',
      'a\u0000.pdf',
      'a\n.pdf',
      'a\u007f.pdf',
    ])
      expect(code(() => validateInitiate(policy, req({ fileName })))).toBe('VALIDATION_FAILED');
    expect(code(() => validateInitiate(policy, req({ fileName: 'a'.repeat(255) })))).toBe('OK');
  });
  it('owner ref: both or neither, and the id must be a UUID', () => {
    expect(code(() => validateInitiate(policy, req({ ownerRefType: 'x' })))).toBe(
      'VALIDATION_FAILED',
    );
    expect(code(() => validateInitiate(policy, req({ ownerRefId: OBJ })))).toBe(
      'VALIDATION_FAILED',
    );
    expect(
      code(() => validateInitiate(policy, req({ ownerRefType: 'x', ownerRefId: 'nope' }))),
    ).toBe('VALIDATION_FAILED');
  });
});

describe('provider error / event helpers', () => {
  it('isProviderNotFound matches only StorageError reason NOT_FOUND', () => {
    expect(isProviderNotFound({ name: 'StorageError', reason: 'NOT_FOUND' })).toBe(true);
    expect(isProviderNotFound({ name: 'StorageError', reason: 'TIMEOUT' })).toBe(false);
    expect(isProviderNotFound({ name: 'Error', reason: 'NOT_FOUND' })).toBe(false);
    expect(isProviderNotFound(null)).toBe(false);
    expect(isProviderNotFound('NOT_FOUND')).toBe(false);
    expect(isProviderNotFound(undefined)).toBe(false);
  });
  it('EVT-019 classification: PUBLIC -> lowercase public, A/B unchanged', () => {
    expect(eventClassification('PUBLIC')).toBe('public');
    expect(eventClassification('A')).toBe('A');
    expect(eventClassification('B')).toBe('B');
  });
});

describe('MagicByteSniffer (R0 LLD §11.3 MIME validation; fail closed)', () => {
  const s = new MagicByteSniffer();
  const bytes = (...b: number[]) => Uint8Array.from(b);
  const ascii = (t: string) => Uint8Array.from(Buffer.from(t, 'latin1'));
  const OLE = bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0);

  it('matches the real signatures of each supported type', () => {
    expect(s.matches('application/pdf', ascii('%PDF-1.7\n...'))).toBe(true);
    expect(s.matches('image/png', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1))).toBe(
      true,
    );
    expect(s.matches('image/jpeg', bytes(0xff, 0xd8, 0xff, 0xe0))).toBe(true);
    expect(s.matches('image/gif', ascii('GIF87a....'))).toBe(true);
    expect(s.matches('image/gif', ascii('GIF89a....'))).toBe(true);
    expect(s.matches('image/webp', ascii('RIFF\u0001\u0002\u0003\u0004WEBPVP8 '))).toBe(true);
    expect(s.matches('application/zip', bytes(0x50, 0x4b, 0x03, 0x04, 0))).toBe(true);
    expect(s.matches('application/zip', bytes(0x50, 0x4b, 0x05, 0x06))).toBe(true);
    for (const t of [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.oasis.opendocument.text',
      'application/vnd.oasis.opendocument.spreadsheet',
    ])
      expect(s.matches(t, bytes(0x50, 0x4b, 0x03, 0x04))).toBe(true);
    expect(s.matches('application/msword', OLE)).toBe(true);
    expect(s.matches('application/vnd.ms-excel', OLE)).toBe(true);
  });
  it('rejects a mismatching signature (type confusion / polyglot declarations)', () => {
    const pdf = ascii('%PDF-1.4');
    const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    expect(s.matches('image/png', pdf)).toBe(false);
    expect(s.matches('application/pdf', png)).toBe(false);
    expect(s.matches('image/jpeg', png)).toBe(false);
    expect(s.matches('image/webp', ascii('RIFF....WAVEfmt '))).toBe(false);
    expect(s.matches('application/zip', ascii('PK'))).toBe(false); // truncated signature
    expect(s.matches('application/pdf', new Uint8Array(0))).toBe(false);
    expect(s.matches('application/pdf', ascii('%PDF'))).toBe(false); // no `-`
  });
  it('declared type is case/space insensitive', () => {
    expect(s.matches(' IMAGE/PNG ', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe(
      true,
    );
  });
  it('a declared type with no rule never matches, even for harmless bytes (fail closed)', () => {
    for (const t of [
      'text/html',
      'image/svg+xml',
      'application/x-msdownload',
      'application/octet-stream',
      '',
    ])
      expect(s.matches(t, ascii('hello'))).toBe(false);
  });
  it('text/plain and text/csv: valid UTF-8 without NUL only', () => {
    expect(s.matches('text/plain', Uint8Array.from(Buffer.from('नमस्ते, hello\n')))).toBe(true);
    expect(s.matches('text/csv', ascii('a,b\n1,2\n'))).toBe(true);
    expect(s.matches('text/plain', bytes(0x68, 0x00, 0x69))).toBe(false); // NUL
    expect(s.matches('text/csv', bytes(0xff, 0xfe, 0x41, 0x42, 0x43, 0x44, 0x45, 0x46))).toBe(
      false,
    );
    expect(s.matches('text/plain', Uint8Array.from(Buffer.from('abÿcdefgh', 'latin1')))).toBe(
      false,
    );
    expect(s.matches('text/plain', ascii('%PDF-1.4'.concat('\u0000')))).toBe(false);
  });
  it('text head cut in the middle of a multi-byte character is tolerated (4096-byte sniff window)', () => {
    const full = Buffer.from('aé', 'utf8'); // 61 c3 a9
    expect(s.matches('text/plain', Uint8Array.from(full.subarray(0, 2)))).toBe(true);
    const four = Buffer.from('a😀', 'utf8'); // 4-byte char
    expect(s.matches('text/plain', Uint8Array.from(four.subarray(0, 4)))).toBe(true);
  });
});

describe('FieldCryptoObjectCipher (R0 LLD §5.4.9 / §11.3: context purpose `object`)', () => {
  const ctx: StorageContext = { tenantId: T, actor: { type: 'USER', id: U }, correlationId: 'c' };
  it('encrypts and decrypts through the crypto facade with purpose `object` and the object class', async () => {
    const calls: unknown[][] = [];
    const crypto: FieldCrypto<StorageContext> = {
      encryptField: async (...a) => (calls.push(['enc', ...a]), Buffer.from('CT')),
      decryptField: async (...a) => (calls.push(['dec', ...a]), Buffer.from('PT')),
    };
    const c = new FieldCryptoObjectCipher(crypto);
    expect((await c.encrypt(ctx, 'A', Buffer.from('x'))).toString()).toBe('CT');
    expect((await c.decrypt(ctx, 'B', Buffer.from('y'))).toString()).toBe('PT');
    expect(calls[0]).toEqual(['enc', ctx, 'A', 'object', Buffer.from('x')]);
    expect(calls[1]).toEqual(['dec', ctx, 'B', 'object', Buffer.from('y')]);
  });
  it('propagates crypto failures (no swallow: the scan job retries, fail closed)', async () => {
    const boom = new Error('kms unavailable');
    const c = new FieldCryptoObjectCipher<StorageContext>({
      encryptField: async () => Promise.reject(boom),
      decryptField: async () => Promise.reject(boom),
    });
    await expect(c.encrypt(ctx, 'A', Buffer.from('x'))).rejects.toBe(boom);
    await expect(c.decrypt(ctx, 'B', Buffer.from('x'))).rejects.toBe(boom);
  });
});

// ---- AccessService against a scripted TenantTx --------------------------------------------------------
const sqlOf = (q: TemplateStringsArray) => q.join('?');
interface ObjOver {
  [k: string]: unknown;
}
const objectJson = (over: ObjOver = {}) => ({
  id: OBJ,
  class: 'B',
  purpose: 'org.entity_document',
  provider_id: 'p',
  key: `B/${T}/2026/12/${OBJ}`,
  quarantine_key: null,
  sha256: `\\x${SHA}`,
  size: 5,
  content_type: 'application/pdf',
  status: 'PROMOTED',
  scan_status: 'VERIFIED',
  reject_reason: null,
  legal_hold: false,
  owner_ref_type: 'legal_entity',
  owner_ref_id: '0193e0a0-0000-7000-8000-0000000000c1',
  created_by: U,
  created_at: '2026-12-10T00:00:00.000000+00:00',
  uploaded_at: '2026-12-10T00:01:00+00:00',
  promoted_at: '2026-12-10T00:02:00+00:00',
  deleted_at: null,
  version: 3,
  ...over,
});
const purposeRow = {
  code: 'org.entity_document',
  owner_module: 'org',
  data_class: 'B',
  max_bytes: '10485760',
  allowed_types: ['application/pdf'],
  required_permission: 'org.entity.write',
};
function scriptedTx(obj: unknown | null, purpose: unknown | null = purposeRow): StorageTx {
  return {
    $queryRaw: async (q: TemplateStringsArray) => {
      const s = sqlOf(q);
      if (s.includes('to_jsonb(o)')) return obj ? [{ j: obj }] : [];
      if (s.includes('ref.upload_purposes')) return purpose ? [purpose] : [];
      throw new Error(`unexpected SQL in unit test: ${s}`);
    },
    $executeRaw: async () => 0,
    afterCommit: () => undefined,
  } as unknown as StorageTx;
}

function harness(opts: {
  obj?: unknown | null;
  purpose?: unknown | null;
  canRead?: ObjectAccessAuthorizer<StorageContext>['canRead'];
  stored?: Buffer;
  auditFails?: boolean;
}) {
  const order: string[] = [];
  const ctx: StorageContext = { tenantId: T, actor: { type: 'USER', id: U }, correlationId: 'c' };
  const provider = {
    id: 'p',
    presignGet: vi.fn(
      async (key: string, o: { ttlSec: number; responseDisposition: string }) => (
        order.push('presignGet'),
        {
          method: 'GET' as const,
          url: `https://s3.invalid/${key}?ttl=${o.ttlSec}`,
          headers: {},
          expiresAt: new Date(0),
        }
      ),
    ),
    getObject: vi.fn(
      async () => (
        order.push('getObject'),
        Readable.from([opts.stored ?? Buffer.from('CT:hello')])
      ),
    ),
  };
  const cipher: ObjectCipher<StorageContext> = {
    encrypt: async (_c, _k, p) => p,
    decrypt: vi.fn(async (_c, _k, ct: Buffer) => (order.push('decrypt'), ct.subarray(3))),
  };
  const audit: StorageAudit<StorageContext> = {
    record: async () => undefined,
    recordSensitiveRead: vi.fn(async () => {
      order.push('audit');
      if (opts.auditFails) throw new Error('audit unavailable');
    }),
  };
  const canRead = vi.fn(opts.canRead ?? (async () => true));
  const svc = new AccessService<StorageContext>({
    tenantTx: async (_c, fn) =>
      fn(scriptedTx(opts.obj === undefined ? objectJson() : opts.obj, opts.purpose)),
    router: {
      forTenant: async () => ({ primary: provider as unknown as IStorageProvider }) as never,
    },
    cipher,
    authorizer: { canRead },
    audit,
  });
  return { svc, ctx, provider, cipher, audit, canRead, order };
}
const rejected = async (p: Promise<unknown>): Promise<UploadError> => {
  try {
    await p;
  } catch (e) {
    return e as UploadError;
  }
  throw new Error('expected rejection');
};

describe('AccessService (API-050 / API-051)', () => {
  it('unknown / other-tenant object (RLS returns no row) -> NOT_FOUND_OBJECT; authorizer never consulted', async () => {
    const h = harness({ obj: null });
    expect((await rejected(h.svc.metadata(h.ctx, OBJ))).code).toBe('NOT_FOUND_OBJECT');
    expect((await rejected(h.svc.download(h.ctx, OBJ))).code).toBe('NOT_FOUND_OBJECT');
    expect(h.canRead).not.toHaveBeenCalled();
  });
  it('passes the authorizer the purpose permission, class, owner and creator', async () => {
    const h = harness({});
    await h.svc.metadata(h.ctx, OBJ);
    expect(h.canRead).toHaveBeenCalledWith(h.ctx, {
      objectId: OBJ,
      purpose: 'org.entity_document',
      objectClass: 'B',
      ownerRefType: 'legal_entity',
      ownerRefId: '0193e0a0-0000-7000-8000-0000000000c1',
      createdBy: U,
      requiredPermission: 'org.entity.write',
    });
  });
  it('metadata DTO never exposes provider keys ([BP] §3.4.3)', async () => {
    const dto = await harness({
      obj: objectJson({ quarantine_key: 'QUARANTINE/B/x' }),
    }).svc.metadata(harness({}).ctx, OBJ);
    expect(JSON.stringify(dto)).not.toMatch(/QUARANTINE|"key"|quarantine/i);
    expect(Object.keys(dto).sort()).toEqual(
      [
        'class',
        'contentType',
        'createdAt',
        'id',
        'promotedAt',
        'purpose',
        'rejectReason',
        'scanStatus',
        'size',
        'status',
        'uploadedAt',
      ].sort(),
    );
    expect(dto.createdAt).toBe('2026-12-10T00:00:00.000Z');
  });
  it('authorizer denial -> AUTHZ_FORBIDDEN, and no provider / cipher / audit activity', async () => {
    const h = harness({ canRead: async () => false });
    expect((await rejected(h.svc.download(h.ctx, OBJ))).code).toBe('AUTHZ_FORBIDDEN');
    expect((await rejected(h.svc.metadata(h.ctx, OBJ))).code).toBe('AUTHZ_FORBIDDEN');
    expect(h.order).toEqual([]);
  });
  it('authorizer throwing denies (fail closed)', async () => {
    const h = harness({ canRead: async () => Promise.reject(new Error('authz down')) });
    expect((await rejected(h.svc.download(h.ctx, OBJ))).code).toBe('AUTHZ_FORBIDDEN');
    expect(h.order).toEqual([]);
  });
  it('authorization precedes state gating: a forbidden caller learns nothing about QUARANTINED / REJECTED', async () => {
    for (const status of ['PENDING_UPLOAD', 'QUARANTINED', 'REJECTED', 'DELETED']) {
      const h = harness({ obj: objectJson({ status }), canRead: async () => false });
      expect((await rejected(h.svc.download(h.ctx, OBJ))).code).toBe('AUTHZ_FORBIDDEN');
    }
  });
  it('non-PROMOTED objects are not downloadable (TEST-049 / [BP] §3.4.5)', async () => {
    for (const status of ['PENDING_UPLOAD', 'QUARANTINED']) {
      const h = harness({ obj: objectJson({ status, key: null }) });
      expect((await rejected(h.svc.download(h.ctx, OBJ))).code).toBe('STORAGE_OBJECT_NOT_READY');
      expect(h.order).toEqual([]);
    }
    const rej = harness({
      obj: objectJson({ status: 'REJECTED', key: null, reject_reason: 'INFECTED' }),
    });
    const e = await rejected(rej.svc.download(rej.ctx, OBJ));
    expect(e.code).toBe('STORAGE_OBJECT_REJECTED');
    expect(e.params).toEqual({ reason: 'INFECTED' });
    for (const status of ['DELETED', 'EXPIRED']) {
      const h = harness({ obj: objectJson({ status }) });
      expect((await rejected(h.svc.download(h.ctx, OBJ))).code).toBe('NOT_FOUND_OBJECT');
    }
    const noKey = harness({ obj: objectJson({ key: null }) });
    expect((await rejected(noKey.svc.download(noKey.ctx, OBJ))).code).toBe('NOT_FOUND_OBJECT');
  });
  it('PUBLIC: 5-minute presigned GET redirect with attachment disposition; no sensitive-read audit', async () => {
    const h = harness({ obj: objectJson({ class: 'PUBLIC' }) });
    const r = await h.svc.download(h.ctx, OBJ);
    expect(r.kind).toBe('redirect');
    expect(h.provider.presignGet).toHaveBeenCalledWith(expect.any(String), {
      ttlSec: 300,
      responseDisposition: 'attachment',
    });
    expect(h.audit.recordSensitiveRead).not.toHaveBeenCalled();
  });
  it('Class A/B: the sensitive read is audited BEFORE any byte is fetched or decrypted', async () => {
    const h = harness({});
    const r = await h.svc.download(h.ctx, OBJ);
    expect(h.order).toEqual(['audit', 'getObject', 'decrypt']);
    expect(h.audit.recordSensitiveRead).toHaveBeenCalledWith(
      h.ctx,
      expect.objectContaining({
        action: 'storage.object.download',
        resourceId: OBJ,
        fieldsRead: ['content'],
      }),
    );
    if (r.kind !== 'stream') throw new Error('expected stream');
    expect(r.headers).toEqual({
      'Cache-Control': 'private, no-store',
      'Content-Disposition': 'attachment',
    });
    expect(r.length).toBe(5);
    expect(r.contentType).toBe('application/pdf');
    const chunks: Buffer[] = [];
    for await (const c of r.body) chunks.push(Buffer.from(c as Uint8Array));
    expect(Buffer.concat(chunks).toString()).toBe('hello');
  });
  it('audit failure blocks the download: no bytes read (fail closed)', async () => {
    const h = harness({ auditFails: true });
    await expect(h.svc.download(h.ctx, OBJ)).rejects.toThrow('audit unavailable');
    expect(h.provider.getObject).not.toHaveBeenCalled();
    expect(h.cipher.decrypt).not.toHaveBeenCalled();
  });
  it('ranged read: inclusive slice, end clamped to the plaintext, total reported', async () => {
    const h = harness({});
    const r = await h.svc.download(h.ctx, OBJ, { start: 1, end: 100 });
    if (r.kind !== 'stream') throw new Error('expected stream');
    expect(r.range).toEqual({ start: 1, end: 4, total: 5 });
    expect(r.length).toBe(4);
    const chunks: Buffer[] = [];
    for await (const c of r.body) chunks.push(Buffer.from(c as Uint8Array));
    expect(Buffer.concat(chunks).toString()).toBe('ello');
  });
  it('unsatisfiable ranges -> VALIDATION_FAILED (start >= total, start > end, negative start)', async () => {
    for (const range of [
      { start: 5, end: 9 },
      { start: 3, end: 2 },
      { start: -1, end: 2 },
    ]) {
      const h = harness({});
      expect((await rejected(h.svc.download(h.ctx, OBJ, range))).code).toBe('VALIDATION_FAILED');
    }
  });
  it('a stored object larger than size + 1 MiB is refused instead of buffered (memory bound)', async () => {
    const h = harness({ stored: Buffer.alloc(5 + (1 << 20) + 1) });
    expect((await rejected(h.svc.download(h.ctx, OBJ))).code).toBe('NOT_FOUND_OBJECT');
    expect(h.cipher.decrypt).not.toHaveBeenCalled();
  });
  it('a missing purpose row hands the authorizer an empty requiredPermission (authorizer must deny)', async () => {
    const h = harness({ purpose: null, canRead: async (_c, t) => t.requiredPermission !== '' });
    expect((await rejected(h.svc.metadata(h.ctx, OBJ))).code).toBe('AUTHZ_FORBIDDEN');
  });
});
