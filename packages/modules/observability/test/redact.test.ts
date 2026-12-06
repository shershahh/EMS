// Unit tests for the masking patterns: every LLD pattern is caught, and the identifiers logs must
// keep (UUIDs, W3C trace/span ids, ISO timestamps, small numbers) are not.
import { describe, expect, it } from 'vitest';

import { REDACTED, isSensitiveKey, redactString, redactValue } from '../src/index.js';
import { PII_SAMPLES } from './pii-corpus.js';

describe('redactString', () => {
  it.each(Object.entries(PII_SAMPLES))('masks %s', (_name, value) => {
    const out = redactString(`before ${value} after`);
    expect(out).not.toContain(value);
    expect(out).toMatch(/^before \[REDACTED:[a-z]+\] after$/);
  });

  it('reports the pattern name', () => {
    expect(redactString(PII_SAMPLES.pan)).toBe('[REDACTED:pan]');
    expect(redactString(PII_SAMPLES.ifsc)).toBe('[REDACTED:ifsc]');
    expect(redactString(PII_SAMPLES.aadhaarSpaced)).toBe('[REDACTED:aadhaar]');
    expect(redactString(PII_SAMPLES.jwt)).toBe('[REDACTED:jwt]');
    expect(redactString(PII_SAMPLES.email)).toBe('[REDACTED:email]');
  });

  it.each([
    ['UUID v4', '550e8400-e29b-41d4-a716-446655440000'],
    ['UUID with all-digit tail', '0190f3c2-7d1e-7a00-8000-123456789012'],
    ['trace id', '4bf92f3577b34da6a3ce929d0e0e4736'],
    ['all-digit-led trace id', '98765432101234567890abcdefabcdef'],
    ['span id', '00f067aa0ba902b7'],
    ['ISO timestamp', '2026-12-06T10:11:12.345Z'],
    ['status and duration', 'status=503 took 12.345ms on port 4318'],
    ['error code', 'EMS_TENANT_RESTRICTED'],
  ])('keeps %s', (_name, value) => {
    expect(redactString(value)).toBe(value);
  });

  it('is idempotent', () => {
    const once = redactString(Object.values(PII_SAMPLES).join(' '));
    expect(redactString(once)).toBe(once);
  });
});

describe('redactValue', () => {
  it('replaces sensitive keys case-insensitively and recurses', () => {
    const out = redactValue({
      Password: 'x',
      nested: { Authorization: 'Bearer y', ok: 'fine' },
      list: [{ api_key: 'z' }],
    });
    expect(out).toEqual({
      Password: REDACTED,
      nested: { Authorization: REDACTED, ok: 'fine' },
      list: [{ api_key: REDACTED }],
    });
  });

  it('flattens errors and cuts cycles', () => {
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic['self'] = cyclic;
    expect(redactValue(cyclic)).toEqual({ a: 1, self: '[Circular]' });
    const out = redactValue(new TypeError(`bad ${PII_SAMPLES.email}`)) as Record<string, unknown>;
    expect(out['type']).toBe('TypeError');
    expect(out['message']).toBe('bad [REDACTED:email]');
  });

  it('does not treat ordinary keys as sensitive', () => {
    expect(isSensitiveKey('request_id')).toBe(false);
    expect(isSensitiveKey('tokenizer')).toBe(false);
    expect(isSensitiveKey('refresh_token')).toBe(true);
  });
});
