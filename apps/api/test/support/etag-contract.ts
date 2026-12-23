// LLD-R0-TEST-023 harness: the ETag / If-Match / 412 / 428 contract for one catalog route.
// "Generated from catalog" (R0 LLD §16): every route registered with `config: { etag: 'IM' }` or
// `'R'` is enumerated by `collectEtagRoutes` and run through these checks. R0 implements no catalog
// route with an ETag column yet (first ones land from S02), so today the harness runs only against a
// test fixture: TEST-023 is MECHANISM-VERIFIED, not passed, until real IM/R routes exist.
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { expect } from 'vitest';

export type EtagMode = 'R' | 'IM';
export interface EtagRoute {
  readonly method: string;
  readonly url: string;
  readonly mode: EtagMode;
}

/** Register before routes: records every route that declares its §7.1 ETag column. */
export function collectEtagRoutes(fastify: FastifyInstance): EtagRoute[] {
  const routes: EtagRoute[] = [];
  fastify.addHook('onRoute', (opts) => {
    const mode = (opts.config as { etag?: EtagMode } | undefined)?.etag;
    if (mode === undefined) return;
    for (const method of [opts.method].flat()) routes.push({ method, url: opts.url, mode });
  });
  return routes;
}

const WEAK_ETAG = /^W\/"(0|[1-9]\d*)"$/;

function expectProblem(res: LightMyRequestResponse, status: number, code: string): void {
  expect(res.statusCode).toBe(status);
  expect(res.headers['content-type']).toMatch(/^application\/problem\+json(;|$)/);
  expect(res.json()).toMatchObject({ status, code });
}

/** `R`: a read returns `ETag: W/"<version>"`. */
export async function checkReturnsEtag(app: FastifyInstance, url: string): Promise<string> {
  const res = await app.inject({ method: 'GET', url });
  expect(res.statusCode).toBe(200);
  const etag = String(res.headers['etag']);
  expect(etag).toMatch(WEAK_ETAG);
  return etag;
}

/**
 * `IM`: no / unusable If-Match → 428; stale tag → 412 and no change; current tag → 2xx with the next
 * ETag; replaying the now-stale tag → 412 (lost-update protection).
 */
export async function checkIfMatch(
  app: FastifyInstance,
  route: { method: 'PUT' | 'PATCH' | 'POST' | 'DELETE'; url: string; payload?: unknown },
  currentEtag: string,
): Promise<void> {
  const send = (ifMatch?: string) =>
    app.inject({
      method: route.method,
      url: route.url,
      ...(route.payload === undefined ? {} : { payload: route.payload as object }),
      headers: ifMatch === undefined ? {} : { 'if-match': ifMatch },
    });
  const version = Number(WEAK_ETAG.exec(currentEtag)?.[1]);

  for (const missing of [undefined, '', '*', 'garbage', 'W/"-1"', 'W/"abc"'])
    expectProblem(await send(missing), 428, 'VALIDATION_PRECONDITION_REQUIRED');
  expectProblem(await send(`W/"${version + 1}"`), 412, 'CONFLICT_VERSION_MISMATCH');

  const ok = await send(currentEtag);
  expect(ok.statusCode).toBeGreaterThanOrEqual(200);
  expect(ok.statusCode).toBeLessThan(300);
  if (route.method !== 'DELETE') expect(String(ok.headers['etag'])).toBe(`W/"${version + 1}"`);

  expectProblem(await send(currentEtag), 412, 'CONFLICT_VERSION_MISMATCH');
}
