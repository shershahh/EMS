// API-045 core (R0 LLD §5.4.5): AuditQueryService with a fake tenant tx that emulates the SQL contract
// (seq > cursor, ORDER BY seq, LIMIT n+1) over an in-memory row set. No Docker.
import type { TenantContext } from '@ems/kernel';
import { describe, expect, it, vi } from 'vitest';

import {
  AUDIT_IP_MASK,
  AuditQueryService,
  decodeSeqCursor,
  encodeSeqCursor,
  resolveRange,
  type AuditSearchQuery,
} from '../application/query-service.js';
import type { AuditFacade } from '../application/audit-facade.js';
import type { AuditTenantTx, ClientIpReader } from '../ports/index.js';

const NOW = new Date('2026-06-01T00:00:00.000Z');
const DAY = 86_400_000;
const CTX = { tenantId: '00000000-0000-7000-8000-000000000001' } as unknown as TenantContext;

interface FakeRow {
  seq: string;
  client_ip_enc: string | null;
  [k: string]: unknown;
}

function row(seq: number, ipHex: string | null = null): FakeRow {
  return {
    seq: String(seq),
    actor_type: 'USER',
    actor_id: 'actor-1',
    action: 'org.unit.update',
    resource_type: 'org_unit',
    resource_id: `ou-${String(seq)}`,
    before_hash: 'ab'.repeat(32),
    after_hash: null,
    sensitive_read: false,
    fields_read: null,
    reason: null,
    correlation_id: 'corr-1',
    source_channel: 'API',
    client_ip_enc: ipHex,
    user_agent_sha256: null,
    prev_hash: '00'.repeat(32),
    hash: 'cd'.repeat(32),
    at: '2026-05-30T10:00:00.000000Z',
  };
}

function harness(rows: FakeRow[], opts: { ipReader?: ClientIpReader } = {}) {
  const calls: unknown[][] = [];
  const recordSensitiveRead = vi.fn().mockResolvedValue('audit-id');
  const tenantTx = (async (_ctx: TenantContext, fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      $queryRaw: (_s: TemplateStringsArray, ...values: unknown[]) => {
        calls.push(values);
        // values: [tsFormat, tenantId, from, to, after, rt, rt, ri, ri, ai, ai, limit+1]
        const after = values[4] as number;
        const take = values[values.length - 1] as number;
        return Promise.resolve(rows.filter((r) => Number(r.seq) > after).slice(0, take));
      },
    })) as unknown as AuditTenantTx;
  const svc = new AuditQueryService({
    tenantTx,
    audit: { recordSensitiveRead } as unknown as AuditFacade,
    ...(opts.ipReader ? { ipReader: opts.ipReader } : {}),
    now: () => NOW,
  });
  return { svc, calls, recordSensitiveRead };
}

const many = (n: number): FakeRow[] => Array.from({ length: n }, (_, i) => row(i + 1));

async function failsValidation(p: Promise<unknown>): Promise<void> {
  await expect(p).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
}

describe('resolveRange (API-045 range rules)', () => {
  it('defaults to=now and from=to-92d', () => {
    const r = resolveRange({}, NOW);
    expect(r.to.toISOString()).toBe(NOW.toISOString());
    expect(r.from.getTime()).toBe(NOW.getTime() - 92 * DAY);
  });

  it('defaults from relative to an explicit to', () => {
    const to = '2026-03-01T00:00:00.000Z';
    const r = resolveRange({ to }, NOW);
    expect(r.from.getTime()).toBe(new Date(to).getTime() - 92 * DAY);
  });

  it('accepts exactly 92 days and rejects 92 days + 1 ms', () => {
    const to = NOW.toISOString();
    expect(() =>
      resolveRange({ from: new Date(NOW.getTime() - 92 * DAY).toISOString(), to }, NOW),
    ).not.toThrow();
    expect(() =>
      resolveRange({ from: new Date(NOW.getTime() - 92 * DAY - 1).toISOString(), to }, NOW),
    ).toThrowError(expect.objectContaining({ code: 'VALIDATION_FAILED' }) as Error);
  });

  it('rejects from >= to and bad instants', () => {
    const t = '2026-05-01T00:00:00.000Z';
    expect(() => resolveRange({ from: t, to: t }, NOW)).toThrowError(
      expect.objectContaining({ code: 'VALIDATION_FAILED' }) as Error,
    );
    expect(() => resolveRange({ from: '2026-05-02T00:00:00Z', to: t }, NOW)).toThrowError(
      expect.objectContaining({ code: 'VALIDATION_FAILED' }) as Error,
    );
    expect(() => resolveRange({ from: 'not-a-date' }, NOW)).toThrowError(
      expect.objectContaining({ code: 'VALIDATION_FAILED' }) as Error,
    );
    expect(() => resolveRange({ to: 'yesterday' }, NOW)).toThrowError(
      expect.objectContaining({ code: 'VALIDATION_FAILED' }) as Error,
    );
  });
});

describe('cursor codec', () => {
  it('round-trips and treats empty as absent', () => {
    expect(decodeSeqCursor(encodeSeqCursor(42))).toBe(42);
    expect(decodeSeqCursor(undefined)).toBeUndefined();
    expect(decodeSeqCursor('')).toBeUndefined();
  });

  it.each([
    '!!!',
    Buffer.from('abc').toString('base64url'),
    Buffer.from('0').toString('base64url'),
    Buffer.from('-5').toString('base64url'),
    Buffer.from('1.5').toString('base64url'),
  ])('rejects malformed cursor %s', (c) => {
    expect(() => decodeSeqCursor(c)).toThrowError(
      expect.objectContaining({ code: 'VALIDATION_FAILED' }) as Error,
    );
  });
});

describe('AuditQueryService.search', () => {
  const opts = { includeIp: false };

  it('422 for span > 92 days, from>=to, bad instant, bad cursor', async () => {
    const { svc } = harness(many(3));
    await failsValidation(
      svc.search(CTX, { from: '2026-01-01T00:00:00Z', to: '2026-06-01T00:00:00Z' }, opts),
    );
    await failsValidation(
      svc.search(CTX, { from: '2026-05-02T00:00:00Z', to: '2026-05-01T00:00:00Z' }, opts),
    );
    await failsValidation(svc.search(CTX, { from: 'garbage' }, opts));
    await failsValidation(svc.search(CTX, { cursor: '@@@' }, opts));
  });

  it('does NOT record the sensitive read when validation fails', async () => {
    const { svc, recordSensitiveRead } = harness(many(3));
    await failsValidation(svc.search(CTX, { from: 'garbage' }, opts));
    await failsValidation(svc.search(CTX, { cursor: 'AAA!' }, opts));
    expect(recordSensitiveRead).not.toHaveBeenCalled();
  });

  it('pages by seq ascending with a keyset cursor; nextCursor is null on the last page', async () => {
    const { svc } = harness(many(5));
    const p1 = await svc.search(CTX, { limit: 2 }, opts);
    expect(p1.items.map((i) => i.seq)).toEqual([1, 2]);
    expect(p1.nextCursor).toBe(encodeSeqCursor(2));

    const p2 = await svc.search(CTX, { limit: 2, cursor: p1.nextCursor! }, opts);
    expect(p2.items.map((i) => i.seq)).toEqual([3, 4]);
    expect(p2.nextCursor).toBe(encodeSeqCursor(4));

    const p3 = await svc.search(CTX, { limit: 2, cursor: p2.nextCursor! }, opts);
    expect(p3.items.map((i) => i.seq)).toEqual([5]);
    expect(p3.nextCursor).toBeNull();
  });

  it('nextCursor is null when the result exactly fills the page', async () => {
    const { svc } = harness(many(2));
    const p = await svc.search(CTX, { limit: 2 }, opts);
    expect(p.items).toHaveLength(2);
    expect(p.nextCursor).toBeNull();
  });

  it('limit defaults to 50 and is capped at 200 (and floored at 1)', async () => {
    const { svc } = harness(many(300));
    expect((await svc.search(CTX, {}, opts)).items).toHaveLength(50);
    expect((await svc.search(CTX, { limit: 5000 }, opts)).items).toHaveLength(200);
    expect((await svc.search(CTX, { limit: 0 }, opts)).items).toHaveLength(1);
  });

  it('passes the tenant, range and filters to the query (RLS ctx is the caller tenant)', async () => {
    const { svc, calls } = harness(many(1));
    await svc.search(
      CTX,
      { resourceType: 'org_unit', resourceId: 'ou-1', actorId: 'actor-1' },
      opts,
    );
    const v = calls[0]!;
    expect(v[1]).toBe(CTX.tenantId);
    expect((v[2] as Date).getTime()).toBe(NOW.getTime() - 92 * DAY);
    expect((v[3] as Date).getTime()).toBe(NOW.getTime());
    expect(v.slice(5, 11)).toEqual(['org_unit', 'org_unit', 'ou-1', 'ou-1', 'actor-1', 'actor-1']);
  });

  it('absent filters are passed as null', async () => {
    const { svc, calls } = harness(many(1));
    await svc.search(CTX, {} as AuditSearchQuery, opts);
    expect(calls[0]!.slice(5, 11)).toEqual([null, null, null, null, null, null]);
  });

  it('maps rows to the DTO with hex hashes', async () => {
    const { svc } = harness([row(7)]);
    const [it1] = (await svc.search(CTX, {}, opts)).items;
    expect(it1).toMatchObject({
      seq: 7,
      actor: { type: 'USER', id: 'actor-1' },
      resource: { type: 'org_unit', id: 'ou-7' },
      beforeHash: 'ab'.repeat(32),
      afterHash: null,
      prevHash: '00'.repeat(32),
      hash: 'cd'.repeat(32),
      clientIp: null,
    });
    expect(it1!.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  describe('client IP', () => {
    const ipHex = Buffer.from('enc-bytes').toString('hex');

    it("masks as '***' without read_ip and null when the row has no IP; never calls the reader", async () => {
      const decrypt = vi.fn();
      const { svc } = harness([row(1, ipHex), row(2, null)], { ipReader: { decrypt } });
      const { items } = await svc.search(CTX, {}, { includeIp: false });
      expect(items.map((i) => i.clientIp)).toEqual([AUDIT_IP_MASK, null]);
      expect(AUDIT_IP_MASK).toBe('***');
      expect(decrypt).not.toHaveBeenCalled();
    });

    it('decrypts through the ClientIpReader with read_ip (tenant + ciphertext bytes)', async () => {
      const decrypt = vi.fn().mockResolvedValue(Buffer.from('203.0.113.9'));
      const { svc } = harness([row(1, ipHex), row(2, null)], { ipReader: { decrypt } });
      const { items } = await svc.search(CTX, {}, { includeIp: true });
      expect(items.map((i) => i.clientIp)).toEqual(['203.0.113.9', null]);
      expect(decrypt).toHaveBeenCalledTimes(1);
      expect(decrypt).toHaveBeenCalledWith(CTX.tenantId, Buffer.from('enc-bytes'));
    });

    it('a read_ip holder without a reader gets null (not the mask, not ciphertext)', async () => {
      const { svc } = harness([row(1, ipHex)]);
      const { items } = await svc.search(CTX, {}, { includeIp: true });
      expect(items[0]!.clientIp).toBeNull();
    });
  });

  describe('sensitive-read audit', () => {
    it("records fieldsRead ['audit_events'] without read_ip", async () => {
      const { svc, recordSensitiveRead } = harness(many(1));
      await svc.search(CTX, {}, { includeIp: false });
      expect(recordSensitiveRead).toHaveBeenCalledTimes(1);
      expect(recordSensitiveRead).toHaveBeenCalledWith(
        CTX,
        expect.objectContaining({
          action: 'audit.event.read',
          resourceType: 'audit_event',
          fieldsRead: ['audit_events'],
          sourceChannel: 'API',
        }),
      );
    });

    it("adds 'client_ip' to fieldsRead when unmasked and forwards ip/user-agent", async () => {
      const { svc, recordSensitiveRead } = harness(many(1));
      await svc.search(CTX, {}, { includeIp: true, clientIp: '198.51.100.2', userAgent: 'ua/1' });
      expect(recordSensitiveRead).toHaveBeenCalledWith(
        CTX,
        expect.objectContaining({
          fieldsRead: ['audit_events', 'client_ip'],
          clientIp: '198.51.100.2',
          userAgent: 'ua/1',
        }),
      );
    });

    it('omits clientIp/userAgent keys when not supplied', async () => {
      const { svc, recordSensitiveRead } = harness(many(1));
      await svc.search(CTX, {}, { includeIp: false });
      const entry = recordSensitiveRead.mock.calls[0]![1] as Record<string, unknown>;
      expect('clientIp' in entry).toBe(false);
      expect('userAgent' in entry).toBe(false);
    });

    it('a failed audit write fails the read (fail closed: no data without the audit row)', async () => {
      const { svc, recordSensitiveRead } = harness(many(1));
      recordSensitiveRead.mockRejectedValueOnce(new Error('audit down'));
      await expect(svc.search(CTX, {}, { includeIp: false })).rejects.toThrow('audit down');
    });
  });
});
