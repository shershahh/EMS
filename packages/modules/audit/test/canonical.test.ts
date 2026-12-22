// Unit: A1 canonical encoding and the independent chain verifier (R0 LLD §5.4.5, §13.4).
// Expected hashes are recomputed here with node:crypto from literal JSON text, NOT through the module,
// so an encoding regression cannot pass by changing both sides.
import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  AuditEncodingError,
  GENESIS_HASH,
  canonicalAuditJson,
  chainHash,
  verifyChain,
  type ChainLink,
  type PlatformAuditRow,
  type TenantAuditRow,
} from '../public/index.js';

const T = '0193e0a0-0000-7000-8000-000000000001';
const row = (seq: number, over: Partial<TenantAuditRow> = {}): TenantAuditRow => ({
  tenant_id: T,
  seq,
  actor_type: 'USER',
  actor_id: 'u1',
  action: 'org.unit.move',
  resource_type: 'unit',
  resource_id: 'r1',
  before_hash: 'ab'.repeat(32),
  after_hash: null,
  sensitive_read: false,
  fields_read: null,
  reason: null,
  correlation_id: 'c1',
  source_channel: 'API',
  client_ip_enc: null,
  user_agent_sha256: null,
  at: '2026-12-15T07:54:12.123456Z',
  ...over,
});
const sha = (prev: Buffer, text: string) =>
  createHash('sha256').update(prev).update(text, 'utf8').digest();

describe('S04 canonical audit encoding (A1)', () => {
  it('matches the literal JCS text: sorted keys, no whitespace, null keys present, hex lowercase, µs timestamp', () => {
    const literal =
      '{"action":"org.unit.move","actor_id":"u1","actor_type":"USER","after_hash":null,' +
      `"at":"2026-12-15T07:54:12.123456Z","before_hash":"${'ab'.repeat(32)}","client_ip_enc":null,` +
      '"correlation_id":"c1","fields_read":null,"reason":null,"resource_id":"r1","resource_type":"unit",' +
      `"sensitive_read":false,"seq":1,"source_channel":"API","tenant_id":"${T}","user_agent_sha256":null}`;
    expect(canonicalAuditJson(row(1))).toBe(literal);
    expect(chainHash(GENESIS_HASH, row(1)).equals(sha(Buffer.alloc(32), literal))).toBe(true);
  });

  it('genesis is 32 zero bytes', () => {
    expect(GENESIS_HASH.equals(Buffer.alloc(32))).toBe(true);
  });

  it('rejects non-canonical timestamps (ms precision, offset), uppercase hex and bad seq', () => {
    expect(() => canonicalAuditJson(row(1, { at: '2026-12-15T07:54:12.123Z' }))).toThrow(
      AuditEncodingError,
    );
    expect(() => canonicalAuditJson(row(1, { at: '2026-12-15T07:54:12.123456+00:00' }))).toThrow(
      AuditEncodingError,
    );
    expect(() => canonicalAuditJson(row(1, { before_hash: 'AB'.repeat(32) }))).toThrow(
      AuditEncodingError,
    );
    expect(() => canonicalAuditJson(row(0))).toThrow(AuditEncodingError);
    expect(() => chainHash(Buffer.alloc(31), row(1))).toThrow(AuditEncodingError);
  });

  it('every column change changes the hash', () => {
    const base = chainHash(GENESIS_HASH, row(1)).toString('hex');
    const variants: Partial<TenantAuditRow>[] = [
      { actor_id: 'u2' },
      { action: 'org.unit.close' },
      { reason: 'x' },
      { fields_read: ['salary'] },
      { sensitive_read: true },
      { at: '2026-12-15T07:54:12.123457Z' },
      { after_hash: 'cd'.repeat(32) },
    ];
    for (const v of variants)
      expect(chainHash(GENESIS_HASH, row(1, v)).toString('hex')).not.toBe(base);
  });

  it('platform rows hash with nested detail canonicalised (key order irrelevant)', () => {
    const p = (detail: Record<string, unknown>): PlatformAuditRow => ({
      seq: 1,
      actor_type: 'SYSTEM',
      actor_id: 's',
      action: 'tenant.state.change',
      target_tenant_id: null,
      resource_type: 'tenant',
      resource_id: T,
      detail,
      correlation_id: 'c',
      source_ip: null,
      at: '2026-12-15T07:54:12.000001Z',
    });
    expect(
      chainHash(GENESIS_HASH, p({ a: 1, b: { y: 2, x: 1 } })).equals(
        chainHash(GENESIS_HASH, p({ b: { x: 1, y: 2 }, a: 1 })),
      ),
    ).toBe(true);
  });
});

describe('S04 verifyChain (independent verifier)', () => {
  const build = (n: number): ChainLink<TenantAuditRow>[] => {
    const out: ChainLink<TenantAuditRow>[] = [];
    let prev = GENESIS_HASH;
    for (let i = 1; i <= n; i++) {
      const r = row(i, { resource_id: `r${i}` });
      const h = chainHash(prev, r);
      out.push({ row: r, prev_hash: prev.toString('hex'), hash: h.toString('hex') });
      prev = h;
    }
    return out;
  };
  it('accepts an intact chain and reports the head', () => {
    const c = build(5);
    const v = verifyChain(c);
    expect(v.ok).toBe(true);
    expect(v.checked).toBe(5);
    expect(v.headHash).toBe(c[4]!.hash);
  });
  it('detects a modified row (HASH), a gap (GAP), a broken link (PREV_HASH) and a deleted first row', () => {
    const c = build(5);
    const mod = c.map((l, i) => (i === 2 ? { ...l, row: { ...l.row, actor_id: 'evil' } } : l));
    expect(verifyChain(mod).firstBad).toEqual({ seq: 3, reason: 'HASH' });
    expect(verifyChain([c[0]!, c[1]!, c[3]!, c[4]!]).firstBad).toEqual({ seq: 4, reason: 'GAP' });
    const link = c.map((l, i) => (i === 3 ? { ...l, prev_hash: 'ff'.repeat(32) } : l));
    expect(verifyChain(link).firstBad).toEqual({ seq: 4, reason: 'PREV_HASH' });
    expect(verifyChain(c.slice(1)).firstBad?.reason).toBe('GAP');
  });
  it('verifies a suffix from an exported head', () => {
    const c = build(5);
    const v = verifyChain(c.slice(2), Buffer.from(c[1]!.hash, 'hex'), 3);
    expect(v.ok).toBe(true);
  });
});
