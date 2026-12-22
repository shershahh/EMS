import { describe, expect, it } from 'vitest';

import {
  legacyHashTarget,
  parsePath,
  pathFor,
  PLATFORM_PATHS,
  TENANT_PATHS,
} from '../src/router.js';

describe('route table', () => {
  it('round-trips every page through its path', () => {
    for (const page of Object.keys(TENANT_PATHS))
      expect(parsePath(pathFor('t', page))).toEqual({ area: 't', page, known: true });
    for (const page of Object.keys(PLATFORM_PATHS))
      expect(parsePath(pathFor('p', page))).toEqual({ area: 'p', page, known: true });
  });
  it('has unique paths', () => {
    const all = [...Object.values(TENANT_PATHS), ...Object.values(PLATFORM_PATHS)];
    expect(new Set(all).size).toBe(all.length);
  });
  it('ignores a trailing slash and reports unknown paths (OIDC callback included)', () => {
    expect(parsePath('/admin/users/')).toEqual({ area: 't', page: 'users', known: true });
    expect(parsePath('/')).toMatchObject({ known: false });
    expect(parsePath('/login/callback')).toMatchObject({ known: false });
    expect(parsePath('/console/nope')).toMatchObject({ area: 'p', known: false });
  });
  it('maps legacy hash links', () => {
    expect(legacyHashTarget('#/t/users')).toBe('/admin/users');
    expect(legacyHashTarget('#/p/flags')).toBe('/console/flags');
    expect(legacyHashTarget('#/x/y')).toBeUndefined();
    expect(legacyHashTarget('#/t/nope')).toBeUndefined();
  });
});
