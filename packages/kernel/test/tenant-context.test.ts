// S01-C3 unit: TenantContext value object (R0 LLD §5.4.1).
import { describe, expect, it } from 'vitest';

import {
  InvalidTenantContextError,
  assertTenantContext,
  tenantContext,
  toTenantId,
} from '../tenant-context/index.js';
import { uuidv7 } from '../uuidv7/index.js';

const valid = () => ({
  tenantId: uuidv7(),
  actor: { type: 'USER' as const, id: uuidv7() },
  source: 'JWT' as const,
  correlationId: 'corr',
  requestId: 'req',
});

describe('TenantContext', () => {
  it('builds a frozen context from valid input', () => {
    const ctx = tenantContext(valid());
    expect(Object.isFrozen(ctx)).toBe(true);
    expect(Object.isFrozen(ctx.actor)).toBe(true);
  });

  it.each([
    ['non-v7 tenant', { tenantId: '0193a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5b' }],
    ['injection in tenant', { tenantId: "x'; SELECT 1; --" }],
    ['empty tenant', { tenantId: '' }],
    ['bad actor type', { actor: { type: 'ROOT', id: 'x' } }],
    ['empty actor id', { actor: { type: 'USER', id: '' } }],
    ['bad source', { source: 'HEADER' }],
    ['missing correlation', { correlationId: '' }],
    ['missing request id', { requestId: undefined }],
  ])('rejects %s', (_name, patch) => {
    expect(() => assertTenantContext({ ...valid(), ...patch })).toThrow(InvalidTenantContextError);
  });

  it('rejects non-objects', () => {
    for (const v of [null, undefined, 'tenant', 1])
      expect(() => assertTenantContext(v)).toThrow(InvalidTenantContextError);
  });

  it('toTenantId accepts only UUIDv7', () => {
    const id = uuidv7();
    expect(toTenantId(id)).toBe(id);
    expect(() => toTenantId(id.toUpperCase())).toThrow(InvalidTenantContextError);
  });
});
