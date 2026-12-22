// Unit: pure identity domain rules — UserAccount status machine (R0 LLD §5.2.8, D-05) and SCIM helpers (CONF-R0-20).
import { ProblemError, isProblemError } from '@ems/kernel';
import { describe, expect, it } from 'vitest';

import {
  USER_STATUSES,
  assertAdminTransition,
  canTransition,
  endsAccess,
  isValidEmail,
  maskEmail,
  normalizeEmail,
  requireDisplayName,
  requireEmail,
  requireLocale,
} from '../domain/user-account.js';
import {
  SCIM_PATCH_SCHEMA,
  ScimError,
  ifMatchVersions,
  parseEqFilter,
  parsePatchOps,
  scimPaging,
  scimVersion,
  toScimError,
} from '../domain/scim.js';

const code = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    return isProblemError(e) ? e.code : `non-problem:${String(e)}`;
  }
  return undefined;
};

describe('user status machine', () => {
  it('allows exactly the §5.2.8 + D-05 transitions', () => {
    const allowed: Record<string, string[]> = {
      INVITED: ['ACTIVE', 'DEACTIVATED'],
      ACTIVE: ['SUSPENDED', 'DEACTIVATED'],
      SUSPENDED: ['ACTIVE', 'DEACTIVATED'],
      DEACTIVATED: [],
    };
    for (const from of USER_STATUSES)
      for (const to of USER_STATUSES)
        expect(canTransition(from, to), `${from}->${to}`).toBe(allowed[from]?.includes(to));
  });

  it('admin PATCH refuses INVITED -> ACTIVE and every move out of DEACTIVATED with CONFLICT_STATE', () => {
    expect(code(() => assertAdminTransition('INVITED', 'ACTIVE'))).toBe('CONFLICT_STATE');
    for (const to of USER_STATUSES)
      expect(code(() => assertAdminTransition('DEACTIVATED', to))).toBe('CONFLICT_STATE');
    expect(code(() => assertAdminTransition('ACTIVE', 'SUSPENDED'))).toBeUndefined();
    expect(code(() => assertAdminTransition('SUSPENDED', 'ACTIVE'))).toBeUndefined();
    expect(code(() => assertAdminTransition('INVITED', 'DEACTIVATED'))).toBeUndefined();
  });

  it('only SUSPENDED and DEACTIVATED end access', () => {
    expect(USER_STATUSES.filter(endsAccess)).toEqual(['SUSPENDED', 'DEACTIVATED']);
  });
});

describe('e-mail and field validation', () => {
  it('accepts normal addresses and rejects malformed / oversize ones', () => {
    for (const ok of ['a@b.co', 'first.last+tag@sub.example.com', "o'neil@example.org"])
      expect(isValidEmail(ok), ok).toBe(true);
    for (const bad of [
      '',
      'a',
      'a@b',
      '@b.com',
      'a@@b.com',
      'a b@c.com',
      '.a@b.com',
      'a..b@c.com',
      `${'x'.repeat(250)}@b.com`,
      42,
      null,
    ])
      expect(isValidEmail(bad), String(bad)).toBe(false);
  });

  it('normalises with NFKC + trim + lower-case (blind-index input)', () => {
    expect(normalizeEmail('  Alice@Example.COM ')).toBe('alice@example.com');
    expect(normalizeEmail('ＡＢ@example.com')).toBe('ab@example.com'); // full-width
  });

  it('masks the local part and keeps the domain', () => {
    expect(maskEmail('jane@example.com')).toBe('j***@example.com');
    expect(maskEmail('nodomain')).toBe('***');
    expect(maskEmail('@x.com')).toBe('***');
  });

  it('requireX throw VALIDATION_FAILED with the field path', () => {
    expect(code(() => requireEmail('nope'))).toBe('VALIDATION_FAILED');
    expect(code(() => requireDisplayName('   '))).toBe('VALIDATION_FAILED');
    expect(code(() => requireDisplayName('x'.repeat(201)))).toBe('VALIDATION_FAILED');
    expect(requireDisplayName('  Jane  ')).toBe('Jane');
    expect(code(() => requireLocale('fr'))).toBe('VALIDATION_FAILED');
    expect(requireLocale('hi')).toBe('hi');
    try {
      requireEmail('nope');
    } catch (e) {
      expect((e as ProblemError).errors?.[0]?.path).toBe('email');
    }
  });
});

describe('SCIM paging (CONF-R0-20)', () => {
  it('clamps startIndex >= 1, count 0..200, default 50', () => {
    expect(scimPaging({})).toEqual({ startIndex: 1, count: 50 });
    expect(scimPaging({ startIndex: '-5', count: '-1' })).toEqual({ startIndex: 1, count: 0 });
    expect(scimPaging({ startIndex: '0', count: '9999' })).toEqual({ startIndex: 1, count: 200 });
    expect(scimPaging({ startIndex: '11', count: '25' })).toEqual({ startIndex: 11, count: 25 });
  });
  it('rejects non-integers with 400 invalidValue', () => {
    for (const bad of [{ startIndex: 'x' }, { count: '1.5' }, { count: '1e3' }]) {
      try {
        scimPaging(bad);
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(ScimError);
        expect((e as ScimError).status).toBe(400);
        expect((e as ScimError).scimType).toBe('invalidValue');
      }
    }
  });
});

describe('SCIM filter', () => {
  it('parses attr eq "value" case-insensitively and unescapes', () => {
    expect(parseEqFilter(undefined, 'userName')).toBeNull();
    expect(parseEqFilter('  ', 'userName')).toBeNull();
    expect(parseEqFilter('userName eq "a@b.co"', 'userName')).toBe('a@b.co');
    expect(parseEqFilter('USERNAME EQ "a@b.co"', 'userName')).toBe('a@b.co');
    expect(parseEqFilter('displayName eq "Say \\"hi\\""', 'displayName')).toBe('Say "hi"');
  });
  it.each([
    'userName co "a"',
    'userName eq a',
    'userName eq "a" and active eq true',
    'displayName eq "x"',
    'userName eq "a" or userName eq "b"',
  ])('rejects unsupported filter %s with invalidFilter', (f) => {
    try {
      parseEqFilter(f, 'userName');
      expect.unreachable();
    } catch (e) {
      expect((e as ScimError).scimType).toBe('invalidFilter');
    }
  });
});

describe('SCIM PatchOp parsing', () => {
  const body = (ops: unknown[]) => ({ schemas: [SCIM_PATCH_SCHEMA], Operations: ops });
  it('normalises op case and keeps path / value', () => {
    expect(parsePatchOps(body([{ op: 'Replace', path: 'active', value: false }]))).toEqual([
      { op: 'replace', path: 'active', value: false },
    ]);
  });
  it.each([
    ['not an object', 'x'],
    ['missing schema', { Operations: [{ op: 'add', path: 'a', value: 1 }] }],
    ['empty ops', body([])],
    ['bad op', body([{ op: 'move', path: 'a' }])],
    ['remove without path', body([{ op: 'remove' }])],
    ['non-string path', body([{ op: 'add', path: 3, value: 1 }])],
    ['too many ops', body(Array.from({ length: 101 }, () => ({ op: 'add', path: 'a', value: 1 })))],
  ])('rejects %s', (_n, b) => {
    expect(() => parsePatchOps(b)).toThrow(ScimError);
  });
});

describe('SCIM If-Match / versions / error mapping', () => {
  it('parses weak and strong entity tags, null when absent, 400 invalidVers when unparsable', () => {
    expect(ifMatchVersions(undefined)).toBeNull();
    expect(ifMatchVersions('W/"3", "4"')).toEqual([3, 4]);
    expect(() => ifMatchVersions('*')).toThrow(ScimError);
    expect(() => ifMatchVersions('abc')).toThrow(ScimError);
    expect(scimVersion(7)).toBe('W/"7"');
  });

  it('maps problem codes to SCIM statuses and never leaks unknown errors', () => {
    const m = (c: ConstructorParameters<typeof ProblemError>[0]) => {
      const s = toScimError(new ProblemError(c));
      return [s.status, s.scimType] as const;
    };
    expect(m('NOT_FOUND_RESOURCE')).toEqual([404, undefined]);
    expect(m('CONFLICT_DUPLICATE')).toEqual([409, 'uniqueness']);
    expect(m('CONFLICT_VERSION_MISMATCH')).toEqual([412, 'invalidVers']);
    expect(m('DOMAIN_LAST_ADMIN')).toEqual([409, 'mutability']);
    expect(m('VALIDATION_FAILED')).toEqual([400, 'invalidValue']);
    expect(m('AUTH_TOKEN_INVALID')).toEqual([401, undefined]);
    expect(m('AUTHZ_FORBIDDEN')).toEqual([403, undefined]);
    expect(m('INTEGRATION_PROVIDER_UNAVAILABLE')).toEqual([503, undefined]);
    const generic = toScimError(new Error('secret db detail'));
    expect(generic.status).toBe(500);
    expect(generic.detail).toBe('Internal error');
    expect(generic.body().status).toBe('500');
  });
});
