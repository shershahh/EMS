// API-045 GET /api/v1/audit/events (R0 LLD §7.1): permission audit.event.read enforced by AuditNestGuard,
// read_ip decided via the authz facade, query parameters passed through, page shape {items,nextCursor}.
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProblemError } from '@ems/kernel';

import {
  AUDIT_CONTROLLERS,
  AUDIT_DEPS,
  AuditNestGuard,
  type AuditApiDeps,
} from '../src/audit/index.js';
import { buildControllerApp } from './support/controller-app.js';

const CTX = { tenantId: '00000000-0000-7000-8000-000000000001', userId: 'u1' };
const PAGE = { items: [{ seq: 1 }], nextCursor: 'Mg' };

const search = vi.fn();
const check = vi.fn();
const canActivate = vi.fn();
const contextOf = vi.fn();

const deps = {
  query: { search },
  authz: { check },
  guard: { canActivate },
  principal: { contextOf },
} as unknown as AuditApiDeps;

let app: NestFastifyApplication;
const get = (qs = '', headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url: `/api/v1/audit/events${qs}`, headers });

beforeAll(async () => {
  app = await buildControllerApp(
    [...AUDIT_CONTROLLERS],
    [{ provide: AUDIT_DEPS, useValue: deps }, AuditNestGuard],
  );
});
afterAll(async () => {
  await app.close();
});
beforeEach(() => {
  search.mockReset().mockResolvedValue(PAGE);
  check.mockReset().mockResolvedValue({ allowed: false });
  canActivate.mockReset().mockReturnValue(true);
  contextOf.mockReset().mockReturnValue(CTX);
});

describe('GET /api/v1/audit/events (API-045)', () => {
  it('is guarded by the module AuthorizationGuard (denied => 403, no query, no audit)', async () => {
    canActivate.mockRejectedValue(new ProblemError('AUTHZ_FORBIDDEN'));
    const r = await get();
    expect(r.statusCode).toBe(403);
    expect(r.json()).toMatchObject({ code: 'AUTHZ_FORBIDDEN' });
    expect(search).not.toHaveBeenCalled();
  });

  it('step-up required from the guard surfaces as 401 AUTH_STEP_UP_REQUIRED', async () => {
    canActivate.mockRejectedValue(new ProblemError('AUTH_STEP_UP_REQUIRED'));
    const r = await get();
    expect(r.statusCode).toBe(401);
    expect(r.json()).toMatchObject({ code: 'AUTH_STEP_UP_REQUIRED' });
    expect(search).not.toHaveBeenCalled();
  });

  it('declares permission audit.event.read on the handler (metadata the guard reads)', async () => {
    const { AuditController, AUDIT_READ_PERMISSION } =
      await import('../src/audit/audit.controller.js');
    expect(AUDIT_READ_PERMISSION).toBe('audit.event.read');
    expect(Reflect.ownKeys(AuditController.prototype)).toContain('search');
    expect(canActivate).not.toHaveBeenCalled();
    await get();
    // The guard receives the execution context of the search handler.
    const execCtx = canActivate.mock.calls[0]![0] as { getHandler(): { name: string } };
    expect(execCtx.getHandler().name).toBe('search');
  });

  it('401 AUTH_TOKEN_MISSING when no principal context is attached (fail closed)', async () => {
    contextOf.mockReturnValue(undefined);
    const r = await get();
    expect(r.statusCode).toBe(401);
    expect(r.json()).toMatchObject({ code: 'AUTH_TOKEN_MISSING' });
    expect(search).not.toHaveBeenCalled();
  });

  it('returns the page shape {items,nextCursor}', async () => {
    const r = await get();
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual(PAGE);
  });

  it('passes every query parameter through and parses limit as a number', async () => {
    await get(
      '?resourceType=org_unit&resourceId=ou-1&actorId=a-1&from=2026-05-01T00:00:00Z&to=2026-05-20T00:00:00Z&cursor=Mg&limit=25',
      { 'user-agent': 'vitest-agent' },
    );
    expect(search).toHaveBeenCalledTimes(1);
    const [ctx, q, opts] = search.mock.calls[0]!;
    expect(ctx).toBe(CTX);
    expect(q).toEqual({
      resourceType: 'org_unit',
      resourceId: 'ou-1',
      actorId: 'a-1',
      from: '2026-05-01T00:00:00Z',
      to: '2026-05-20T00:00:00Z',
      cursor: 'Mg',
      limit: 25,
    });
    expect(opts).toMatchObject({ includeIp: false, userAgent: 'vitest-agent' });
    expect(typeof (opts as { clientIp: unknown }).clientIp).toBe('string');
  });

  it('omits absent parameters', async () => {
    await get();
    expect(search.mock.calls[0]![1]).toEqual({});
  });

  it('truncates a very long user-agent to 512 chars', async () => {
    await get('', { 'user-agent': 'u'.repeat(900) });
    expect((search.mock.calls[0]![2] as { userAgent: string }).userAgent).toHaveLength(512);
  });

  it.each(['abc', '0', '-3', '1.5'])('limit=%s -> 422 VALIDATION_FAILED, no query', async (l) => {
    const r = await get(`?limit=${l}`);
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(search).not.toHaveBeenCalled();
  });

  it('decides includeIp from audit.event.read_ip at tenant scope', async () => {
    await get();
    expect(check).toHaveBeenCalledWith(CTX, 'audit.event.read_ip', { scopeAttributes: {} });
    expect(search.mock.calls[0]![2]).toMatchObject({ includeIp: false });

    search.mockClear();
    check.mockResolvedValue({ allowed: true });
    await get();
    expect(search.mock.calls[0]![2]).toMatchObject({ includeIp: true });
  });

  it('service validation errors surface as 422 problems', async () => {
    search.mockRejectedValue(new ProblemError('VALIDATION_FAILED'));
    const r = await get('?from=bad');
    expect(r.statusCode).toBe(422);
  });
});
