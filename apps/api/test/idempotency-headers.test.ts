import { describe, expect, it } from 'vitest';

import { captureResponseHeaders } from '../src/http/idempotency/capture-headers.js';

describe('captureResponseHeaders (LLD §8.3 replay with the same headers)', () => {
  it('keeps ETag, Location and Content-Type, lower-cased', () => {
    expect(
      captureResponseHeaders({
        ETag: '"v3"',
        Location: '/api/v1/org/units/1',
        'Content-Type': 'application/json; charset=utf-8',
      }),
    ).toEqual({
      etag: '"v3"',
      location: '/api/v1/org/units/1',
      'content-type': 'application/json; charset=utf-8',
    });
  });

  it('drops credentials, per-transmission headers and undefined values', () => {
    expect(
      captureResponseHeaders({
        'set-cookie': ['a=1'],
        'content-length': 12,
        'transfer-encoding': 'chunked',
        connection: 'keep-alive',
        date: 'x',
        etag: undefined,
        'x-keep': 'y',
      }),
    ).toEqual({ 'x-keep': 'y' });
  });

  it('stringifies numbers and joins arrays', () => {
    expect(captureResponseHeaders({ 'x-n': 5, 'x-a': ['1', '2'] })).toEqual({
      'x-n': '5',
      'x-a': '1, 2',
    });
  });
});
