// Unit test (no Docker): proves Vitest runs in this workspace and guards the pinned image.
import { describe, expect, it } from 'vitest';

import { POSTGRES_IMAGE } from './postgres.js';

describe('integration PostgreSQL image', () => {
  it('is an exact PostgreSQL 16 tag (R0 LLD §15.1)', () => {
    expect(POSTGRES_IMAGE).toMatch(/^postgres:16\.\d+-alpine$/);
  });
});
