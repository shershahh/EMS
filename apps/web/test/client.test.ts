// Unit: the API client's header rules (LLD §7.1) through a stubbed fetch. Regression tests for the defects found
// while driving the console against the real stack: POSTs without Idempotency-Key answered 428, SSO re-save
// without If-Match answered 428/412.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ApiError,
  audit,
  identityAdmin,
  notificationAdmin,
  request,
  setToken,
} from '../src/api/client.js';

type Call = { url: string; init: RequestInit };
let calls: Call[];
let replies: Response[];

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const header = (c: Call, name: string): string | undefined =>
  (c.init.headers as Record<string, string>)[name];

beforeEach(() => {
  calls = [];
  replies = [];
  vi.stubGlobal('document', { cookie: '' });
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(replies.shift() ?? json({}));
    }),
  );
  setToken('tenant', 'tok');
});
afterEach(() => {
  setToken('tenant', null);
  vi.unstubAllGlobals();
});

describe('Idempotency-Key', () => {
  it('is sent on every command POST', async () => {
    await notificationAdmin.putChannel({ channel: 'EMAIL', enabled: true });
    await audit.verify({ fromSeq: 1, toSeq: 2 });
    await request('/api/v1/notifications/templates/preview', { method: 'POST', body: {} });
    const posts = calls.filter((c) => c.init.method === 'POST');
    expect(posts).toHaveLength(2);
    for (const c of posts) expect(header(c, 'idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('is not sent on the cookie-authenticated /auth routes or on GET', async () => {
    await request('/api/v1/auth/logout', { method: 'POST', body: {} });
    await request('/api/v1/me');
    for (const c of calls) expect(header(c, 'idempotency-key')).toBeUndefined();
  });

  it('is opt-in for PUT/PATCH/DELETE', async () => {
    await request('/api/v1/x', { method: 'PUT', body: {} });
    await request('/api/v1/x', { method: 'PUT', body: {}, idempotent: true });
    expect(header(calls[0]!, 'idempotency-key')).toBeUndefined();
    expect(header(calls[1]!, 'idempotency-key')).toBeDefined();
  });
});

describe('If-Match and auth', () => {
  it('sends the SSO version as a quoted If-Match only when known', async () => {
    const cfg = { enforceSso: false, mfaRequired: false };
    await identityAdmin.putSso(cfg);
    await identityAdmin.putSso(cfg, 3);
    expect(header(calls[0]!, 'if-match')).toBeUndefined();
    expect(header(calls[1]!, 'if-match')).toBe('"3"');
  });

  it('attaches the bearer token and the JSON content type', async () => {
    await request('/api/v1/x', { method: 'POST', body: { a: 1 } });
    expect(header(calls[0]!, 'authorization')).toBe('Bearer tok');
    expect(header(calls[0]!, 'content-type')).toBe('application/json');
  });
});

describe('errors and responses', () => {
  it('maps Problem+JSON to ApiError', async () => {
    replies.push(json({ code: 'VALIDATION_FAILED', detail: 'bad', errors: [] }, 422));
    await expect(request('/api/v1/x', { method: 'POST', body: {} })).rejects.toMatchObject({
      status: 422,
      problem: { code: 'VALIDATION_FAILED' },
    });
    replies.push(json({}, 500));
    await expect(request('/api/v1/x')).rejects.toBeInstanceOf(ApiError);
  });

  it('returns the ETag and handles 204', async () => {
    replies.push(new Response(null, { status: 204, headers: { etag: '"7"' } }));
    const r = await request<undefined>('/api/v1/x', { method: 'DELETE' });
    expect(r).toMatchObject({ status: 204, etag: '"7"', data: undefined });
  });

  it('refreshes once on a tenant 401 and retries with the new token', async () => {
    replies.push(json({ code: 'AUTH_TOKEN_INVALID' }, 401));
    replies.push(json({ accessToken: 'fresh' }));
    replies.push(json({ ok: true }));
    const r = await request<{ ok: boolean }>('/api/v1/x');
    expect(r.data.ok).toBe(true);
    expect(calls.map((c) => c.url)).toEqual(['/api/v1/x', '/api/v1/auth/refresh', '/api/v1/x']);
    expect(header(calls[2]!, 'authorization')).toBe('Bearer fresh');
  });
});
