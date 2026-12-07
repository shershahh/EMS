// LLD-R0-TEST-024 — RFC 9457 envelope; no SQL / stack / secret leakage (schemathesis-style fuzz),
// target "0 leaks". Runs the REAL api composition (createApp) with seeded adversarial requests:
// methods, paths (traversal, NUL, SQL, markup, unicode, overlong), query strings, headers and bodies.
// Every error response must be the frozen §7.4 envelope with a catalog code whose status matches.
// Scope today: the routes R0 has implemented (API-054 /healthz, /readyz) plus every unmatched path;
// the same assertions extend to each catalog route as it lands. /readyz's 503 is API-054's contracted
// readiness report, not an error envelope, and is excluded by design.
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ERROR_CATALOG, PROBLEM_TYPE_BASE, ProblemError, isErrorCode } from '@ems/kernel';

import { toCatalogError } from '../src/http/problem-filter.js';
import { createHarness } from './support/harness.js';

const ENVELOPE_KEYS = new Set([
  'type',
  'title',
  'status',
  'code',
  'detail',
  'instance',
  'correlationId',
  'errors',
]);
const LEAKS: ReadonlyArray<[string, RegExp]> = [
  ['stack frame', /\bat [\w.<>$]+ \(|\(\S+:\d+:\d+\)|node:internal/],
  ['source path', /node_modules|[\\/]src[\\/]|\.[cm]?[jt]s\b/],
  [
    'sql',
    /\b(SELECT|INSERT|UPDATE|DELETE)\b.+\b(FROM|INTO|SET|WHERE)\b|SQLSTATE|\bpg_|relation "/i,
  ],
  [
    'driver/runtime',
    /ECONN|ETIMEDOUT|TypeError|ReferenceError|SyntaxError|Unexpected token|FST_|ERR_/,
  ],
  ['secret', /password|secret|bearer\s|authorization|api[_-]?key|BEGIN [A-Z ]*PRIVATE KEY/i],
];

// Small deterministic PRNG (mulberry32) so a failure is reproducible from the seed.
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const SEED = 20261207;
const CASES = 600;
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
const PATHS = [
  '/healthz',
  '/readyz',
  '/api/v1/users',
  '/api/v1/users/01J9Z8M4V8M1T8Q2J6XGQK2C7B',
  '/api/v1/../../etc/passwd',
  '/%2e%2e/%2e%2e/etc/passwd',
  '/api/v1/users/%00',
  "/api/v1/users/' OR 1=1--",
  '/api/v1/users/1;DROP TABLE app.users',
  '/<script>alert(1)</script>',
  '/api/v1/%F0%9F%92%A5',
  '/api/v1/' + 'a'.repeat(4_000),
  '/healthz/',
  '//healthz',
  '/HEALTHZ',
  '/api/v2/whatever',
  '/.env',
  '/api/v1/users?cursor=-1&limit=999999',
];
const QUERIES = [
  '',
  '?a=1',
  "?q=' UNION SELECT password FROM users--",
  '?x=%00%ff',
  '?__proto__[x]=1',
  '?limit=1e309',
];
const BODIES: ReadonlyArray<string | undefined> = [
  undefined,
  '{',
  '{"a":',
  'null',
  '[]',
  '{"__proto__":{"admin":true}}',
  '{"constructor":{"prototype":{"x":1}}}',
  '['.repeat(5_000) + ']'.repeat(5_000),
  '{"a":"' + 'x'.repeat(200_000) + '"}',
  'not json at all',
  '\u0000\u0001\u0002',
];
const CONTENT_TYPES = [
  'application/json',
  'text/plain',
  'application/x-www-form-urlencoded',
  'application/xml',
  'multipart/form-data; boundary=x',
  'garbage/;;;',
];
const CORRELATION = [
  undefined,
  'abc-123',
  '<script>',
  "' OR 1=1",
  'x'.repeat(500),
  'line\r\nInjected: 1',
];

describe('LLD-R0-TEST-024 error-envelope fuzz on the real api', () => {
  const harness = createHarness();
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await harness.build([{ name: 'postgres', check: async () => {} }]);
  });
  afterAll(() => app.close());

  it(`${CASES} seeded adversarial requests (seed ${SEED}): every error is a clean catalog envelope`, async () => {
    const r = rng(SEED);
    const failures: string[] = [];
    let errors = 0;
    for (let i = 0; i < CASES; i++) {
      const method = pick(r, METHODS);
      const path = pick(r, PATHS) + pick(r, QUERIES);
      const body = method === 'GET' || method === 'HEAD' ? undefined : pick(r, BODIES);
      const correlation = pick(r, CORRELATION);
      const headers: Record<string, string> = { 'content-type': pick(r, CONTENT_TYPES) };
      if (correlation !== undefined && !/[\r\n]/.test(correlation))
        headers['x-correlation-id'] = correlation;
      const res = await app.inject({
        method,
        url: path,
        headers,
        ...(body === undefined ? {} : { payload: body }),
      });
      const tag = `#${i} ${method} ${path.slice(0, 80)} -> ${res.statusCode}`;
      if (res.statusCode < 400) continue;
      if (path.startsWith('/readyz') && res.statusCode === 503) continue; // API-054 report
      errors++;
      if (method === 'HEAD') {
        if (!/^application\/problem\+json/.test(String(res.headers['content-type'])))
          failures.push(`${tag}: HEAD content-type ${String(res.headers['content-type'])}`);
        continue;
      }
      if (!/^application\/problem\+json(;|$)/.test(String(res.headers['content-type']))) {
        failures.push(`${tag}: content-type ${String(res.headers['content-type'])}`);
        continue;
      }
      let doc: Record<string, unknown>;
      try {
        doc = JSON.parse(res.body) as Record<string, unknown>;
      } catch {
        failures.push(`${tag}: body is not JSON`);
        continue;
      }
      const extra = Object.keys(doc).filter((k) => !ENVELOPE_KEYS.has(k));
      if (extra.length > 0) failures.push(`${tag}: extra keys ${extra.join(',')}`);
      const code = String(doc.code);
      if (!isErrorCode(code)) failures.push(`${tag}: unknown code ${code}`);
      else {
        if (ERROR_CATALOG[code].status !== res.statusCode || doc.status !== res.statusCode)
          failures.push(`${tag}: status mismatch for ${code}`);
        if (doc.type !== PROBLEM_TYPE_BASE + code.toLowerCase().replaceAll('_', '-'))
          failures.push(`${tag}: type ${String(doc.type)}`);
      }
      if (typeof doc.instance !== 'string' || doc.instance.includes('?'))
        failures.push(`${tag}: instance carries a query string`);
      if (typeof doc.correlationId !== 'string' || doc.correlationId === '')
        failures.push(`${tag}: missing correlationId`);
      // `instance` echoes the client's own path by definition (RFC 9457); everything else is scanned.
      const scanned = JSON.stringify({ ...doc, instance: undefined });
      for (const [what, re] of LEAKS)
        if (re.test(scanned)) failures.push(`${tag}: ${what} leak: ${scanned.slice(0, 200)}`);
      if (/<script>|UNION SELECT|DROP TABLE|__proto__/.test(scanned))
        failures.push(`${tag}: input reflected outside instance`);
    }
    expect(failures).toEqual([]);
    expect(errors).toBeGreaterThan(CASES / 2); // the fuzz really exercised error paths
  }, 120_000);

  it('the access log of the fuzz run holds no raw query string or reflected payload', () => {
    const lines = harness.lines.join('\n');
    expect(lines).not.toMatch(/UNION SELECT|<script>|DROP TABLE|\?q=/);
  });
});

describe('framework error mapping onto the frozen catalog', () => {
  it('maps HTTP-level framework errors without adding codes', () => {
    const cases: Array<[unknown, string | undefined]> = [
      [
        Object.assign(new Error('Body is not valid JSON but with secret'), { statusCode: 400 }),
        'VALIDATION_FAILED',
      ],
      [
        Object.assign(new Error('Request body is too large'), { statusCode: 413 }),
        'VALIDATION_FAILED',
      ],
      [
        Object.assign(new Error('Unsupported Media Type: x'), { statusCode: 415 }),
        'VALIDATION_FAILED',
      ],
      [{ getStatus: () => 404, message: 'Cannot GET /x' }, 'NOT_FOUND_RESOURCE'],
      [Object.assign(new Error('x'), { statusCode: 405 }), 'NOT_FOUND_RESOURCE'],
    ];
    for (const [thrown, code] of cases) {
      const mapped = toCatalogError(thrown);
      expect(mapped).toBeInstanceOf(ProblemError);
      expect((mapped as ProblemError).code).toBe(code);
      expect((mapped as ProblemError).detail).not.toMatch(/secret|JSON|Cannot GET/);
    }
    const internal = new Error('connect ECONNREFUSED 10.0.0.5:5432');
    expect(toCatalogError(internal)).toBe(internal); // → SYSTEM_INTERNAL with the fixed detail
    const passthrough = new ProblemError('CONFLICT_STATE');
    expect(toCatalogError(passthrough)).toBe(passthrough);
  });
});
