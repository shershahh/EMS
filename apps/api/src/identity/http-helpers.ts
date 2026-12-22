// Small HTTP helpers shared by the identity controllers (no framework state).
import { ProblemError } from '@ems/kernel';
import type { RequestMeta } from '@ems/identity';
import type { FastifyRequest } from 'fastify';

export const RT_COOKIE = '__Host-ems_rt';
export const CSRF_COOKIE = '__Host-ems_csrf';
export const CSRF_HEADER = 'x-ems-csrf';

/**
 * [CONF-IMPL candidate] LLD §5.4.2 asks for `__Host-ems_rt; Path=/api/v1/auth`, but a `__Host-` cookie is rejected by
 * browsers unless `Path=/` (RFC 6265bis §4.1.3.2). The name is kept and the path is `/`; HttpOnly, Secure and
 * SameSite=Strict are unchanged, and the cookie is only ever read by the auth routes.
 */
export function setSessionCookies(refreshToken: string | null, csrf: string): string[] {
  const base = 'Secure; SameSite=Strict; Path=/';
  const out = [`${CSRF_COOKIE}=${csrf}; ${base}`];
  if (refreshToken !== null)
    out.push(`${RT_COOKIE}=${encodeURIComponent(refreshToken)}; HttpOnly; ${base}`);
  return out;
}
export function clearSessionCookies(): string[] {
  const base = 'Max-Age=0; Secure; SameSite=Strict; Path=/';
  return [`${RT_COOKIE}=; HttpOnly; ${base}`, `${CSRF_COOKIE}=; ${base}`];
}

export function readCookie(header: unknown, name: string): string | undefined {
  if (typeof header !== 'string') return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** Double-submit CSRF (API-002): header must equal the readable cookie, in constant length-checked comparison. */
export function assertCsrf(headers: Record<string, unknown>): void {
  const cookie = readCookie(headers['cookie'], CSRF_COOKIE);
  const header = headers[CSRF_HEADER];
  if (
    typeof cookie !== 'string' ||
    cookie.length < 16 ||
    typeof header !== 'string' ||
    header.length !== cookie.length ||
    !timingEq(header, cookie)
  )
    throw new ProblemError('AUTH_CSRF_FAILED');
}
function timingEq(a: string, b: string): boolean {
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export function requestMeta(req: FastifyRequest): RequestMeta {
  const ua = req.headers['user-agent'];
  return {
    sourceChannel: 'API',
    clientIp: req.ip,
    ...(typeof ua === 'string' && ua !== '' ? { userAgent: ua.slice(0, 512) } : {}),
  };
}
