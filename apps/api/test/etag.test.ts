// LLD-R0-TEST-023 — MECHANISM-VERIFIED (not passed): ETag/If-Match/412/428 helpers and the
// catalog-driven harness, run against a TEST FIXTURE resource (not a product route). The real
// TEST-023 runs the same harness over every catalog route marked R/IM once those routes exist (S02+).
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ProblemError, problemHeaders, toProblem } from '@ems/kernel';

import {
  assertVersion,
  formatEtag,
  parseIfMatch,
  requireIfMatch,
  setEtag,
} from '../src/http/concurrency/etag.js';
import { checkIfMatch, checkReturnsEtag, collectEtagRoutes } from './support/etag-contract.js';

describe('etag helpers', () => {
  it('formats the weak version tag W/"{version}" for int4 versions only', () => {
    expect(formatEtag(0)).toBe('W/"0"');
    expect(formatEtag(7)).toBe('W/"7"');
    for (const bad of [-1, 1.5, Number.NaN, 2_147_483_648])
      expect(() => formatEtag(bad)).toThrow(RangeError);
  });

  it('parses weak, strong and listed tags; ignores members without a version', () => {
    expect(parseIfMatch('W/"7"')).toEqual([7]);
    expect(parseIfMatch('"7"')).toEqual([7]);
    expect(parseIfMatch(' W/"3" , W/"5" ')).toEqual([3, 5]);
    expect(parseIfMatch(['W/"1"', 'W/"2"'])).toEqual([1, 2]);
    for (const none of [undefined, '', '*', 'W/7', 'W/"07"', 'W/"-1"', 'W/"1e3"', '"x"'])
      expect(parseIfMatch(none)).toEqual([]);
    expect(parseIfMatch('W/"2147483648"')).toEqual([]);
    expect(parseIfMatch(`W/"1",${'x'.repeat(2_000)}`)).toEqual([]);
  });

  it('428 when the precondition is absent or carries no version (incl. "*")', () => {
    for (const h of [{}, { 'if-match': '*' }, { 'if-match': 'nope' }, { 'if-match': 42 }]) {
      let err: unknown;
      try {
        requireIfMatch(h);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(ProblemError);
      expect(err).toMatchObject({ code: 'VALIDATION_PRECONDITION_REQUIRED', status: 428 });
    }
  });

  it('412 when no listed version is current; any listed version matching passes (RFC 9110)', () => {
    expect(requireIfMatch({ 'if-match': 'W/"3", W/"5"' })).toEqual([3, 5]);
    expect(() => assertVersion([3, 5], 3)).not.toThrow();
    expect(() => assertVersion([3, 5], 4)).toThrow(
      expect.objectContaining({ code: 'CONFLICT_VERSION_MISMATCH', status: 412 }) as Error,
    );
  });
});

describe('LLD-R0-TEST-023 harness on a test fixture (mechanism only)', () => {
  let app: FastifyInstance;
  let routes: ReturnType<typeof collectEtagRoutes>;
  // Fixture state: one versioned record, CAS-updated the way §8 prescribes.
  const record = { version: 4, name: 'a' };

  beforeAll(async () => {
    app = Fastify({ logger: false });
    routes = collectEtagRoutes(app);
    app.setErrorHandler((error, request, reply) => {
      const doc = toProblem(error, { instance: request.url, correlationId: 'test' });
      void reply.code(doc.status).headers(problemHeaders(error)).send(JSON.stringify(doc));
    });
    app.get('/fixture', { config: { etag: 'R' } }, async (_req, reply) => {
      setEtag(reply, record.version);
      return record;
    });
    app.patch('/fixture', { config: { etag: 'IM' } }, async (req, reply) => {
      const expected = requireIfMatch(req.headers);
      assertVersion(expected, record.version); // = the CAS UPDATE returning 0 rows
      record.version += 1;
      record.name = (req.body as { name?: string } | undefined)?.name ?? record.name;
      setEtag(reply, record.version);
      return record;
    });
    await app.ready();
  });
  afterAll(() => app.close());

  it('enumerates routes by their §7.1 ETag column', () => {
    expect(routes).toEqual([
      { method: 'GET', url: '/fixture', mode: 'R' },
      { method: 'HEAD', url: '/fixture', mode: 'R' },
      { method: 'PATCH', url: '/fixture', mode: 'IM' },
    ]);
  });

  it('R returns the ETag; IM enforces 428 / 412 / success / lost-update 412', async () => {
    const etag = await checkReturnsEtag(app, '/fixture');
    await checkIfMatch(app, { method: 'PATCH', url: '/fixture', payload: { name: 'b' } }, etag);
    expect(record).toEqual({ version: 5, name: 'b' });
  });
});
