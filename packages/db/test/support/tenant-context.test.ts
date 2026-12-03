// Unit test (no Docker): the harness rejects a malformed tenant id before touching the pool.
import { describe, expect, it } from 'vitest';

import { assertTenantId, withTenantContext } from './tenant-context.js';

import type pg from 'pg';

describe('tenant-context harness input guard', () => {
  it('accepts a canonical UUID', () => {
    expect(() => assertTenantId('0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b')).not.toThrow();
  });

  it.each([
    '',
    'not-a-uuid',
    "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'; RESET ROLE; --",
    '0193a1b2c3d47e5f8a9b0c1d2e3f4a5b',
    ' 0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
  ])('rejects %j', (value) => {
    expect(() => assertTenantId(value)).toThrow(TypeError);
  });

  it('never borrows a connection for a rejected tenant id', async () => {
    let borrowed = false;
    const pool = {
      connect: () => {
        borrowed = true;
        throw new Error('pool must not be used');
      },
    } as unknown as pg.Pool;

    await expect(withTenantContext(pool, 'not-a-uuid', () => Promise.resolve(1))).rejects.toThrow(
      TypeError,
    );
    expect(borrowed).toBe(false);
  });
});
