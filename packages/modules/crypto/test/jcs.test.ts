import { describe, expect, it } from 'vitest';

import { CanonicalizationError, jcs } from '../domain/jcs.js';

describe('JCS (RFC 8785) for audit state hashing', () => {
  it('sorts keys by UTF-16 code units, no whitespace, nested', () => {
    expect(jcs({ b: 1, a: { d: [3, { y: 1, x: 2 }], c: null }, '\u20ac': 1, '\r': 2 })).toBe(
      '{"\\r":2,"a":{"c":null,"d":[3,{"x":2,"y":1}]},"b":1,"\u20ac":1}',
    );
  });
  it('is insensitive to key insertion order', () => {
    expect(jcs({ a: 1, b: 2 })).toBe(jcs({ b: 2, a: 1 }));
  });
  it('serializes numbers and strings as ECMAScript does', () => {
    expect(jcs([1e21, 0.000001, -0, 1.5, 'a"b\n'])).toBe('[1e+21,0.000001,0,1.5,"a\\"b\\n"]');
  });
  it.each([
    ['undefined', undefined],
    ['NaN', Number.NaN],
    ['bigint', 1n],
    ['Date', new Date(0)],
    ['function', () => 1],
  ])('refuses %s', (_n, v) => {
    expect(() => jcs({ v })).toThrow(CanonicalizationError);
  });
  it('refuses cycles but allows shared (non-cyclic) references', () => {
    const c: Record<string, unknown> = {};
    c.self = c;
    expect(() => jcs(c)).toThrow(CanonicalizationError);
    const s = { k: 1 };
    expect(jcs([s, s])).toBe('[{"k":1},{"k":1}]');
  });
});
