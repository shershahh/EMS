// Unit test (no Docker): the reviewed control allowlist file (LLD-R0-ADR-002).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadControlAllowlist } from '../src/gate1.js';

describe('control allowlist', () => {
  it('ships as an empty list until a control table is reviewed in', () => {
    expect(loadControlAllowlist()).toEqual([]);
  });

  it.each([
    ['not a list', '{"tables":"tenant"}'],
    ['bad name', '{"tables":["Tenant"]}'],
    ['duplicate', '{"tables":["tenant","tenant"]}'],
    ['missing key', '{}'],
  ])('rejects %s', (_label, body) => {
    const dir = mkdtempSync(join(tmpdir(), 'ems-allow-'));
    try {
      const file = join(dir, 'a.json');
      writeFileSync(file, body);
      expect(() => loadControlAllowlist(file)).toThrow(TypeError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
