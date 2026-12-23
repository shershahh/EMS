// API-001 POST /api/v1/auth/session, API-002 POST /api/v1/auth/refresh, API-003 POST /api/v1/auth/logout,
// API-004 GET /api/v1/me (R0 LLD §7.1, §5.4.2 "Login").
import { randomBytes } from 'node:crypto';

import { Body, Controller, Get, Headers, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { ProblemError } from '@ems/kernel';
import { bearerToken, type RequestPrincipal } from '@ems/identity';

import type { IdentityApiDeps } from './identity-deps.js';
import {
  CSRF_COOKIE,
  RT_COOKIE,
  assertCsrf,
  clearSessionCookies,
  readCookie,
  requestMeta,
  setSessionCookies,
} from './http-helpers.js';

export const IDENTITY_DEPS = Symbol('IDENTITY_DEPS');

@Controller('api/v1')
export class AuthController {
  constructor(@Inject(IDENTITY_DEPS) private readonly d: IdentityApiDeps) {}

  /** MeDto = identity part + tenant / permissions / entitlements. */
  private async meDto(p: RequestPrincipal) {
    const [me, extras] = await Promise.all([this.d.sessions.me(p), this.d.meExtras(p)]);
    return {
      user: me.user,
      person: me.person,
      tenant: extras.tenant,
      permissions: extras.permissions,
      entitlements: extras.entitlements,
    };
  }

  @Post('auth/session')
  @HttpCode(200)
  async createSession(
    @Body() body: Record<string, unknown> | undefined,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const corr = this.d.newCorrelationId();
    const r = await this.d.sessions.createSession(
      {
        code: body?.['code'],
        codeVerifier: body?.['codeVerifier'],
        redirectUri: body?.['redirectUri'],
      },
      requestMeta(req),
      corr,
    );
    const csrf = randomBytes(32).toString('base64url');
    void reply.header('set-cookie', setSessionCookies(r.refreshToken, csrf));
    void reply.header('cache-control', 'no-store');
    const principal = await this.d.sessions.resolvePrincipal(r.accessToken, corr);
    return {
      accessToken: r.accessToken,
      expiresIn: r.expiresIn,
      user: await this.meDto(principal),
    };
  }

  @Post('auth/refresh')
  @HttpCode(200)
  async refresh(
    @Headers() h: Record<string, unknown>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const rt = readCookie(h['cookie'], RT_COOKIE);
    if (rt === undefined) throw new ProblemError('AUTH_TOKEN_MISSING');
    assertCsrf(h);
    const r = await this.d.sessions.refresh(rt, this.d.newCorrelationId());
    if (r.refreshToken !== null)
      void reply.header(
        'set-cookie',
        setSessionCookies(r.refreshToken, readCookie(h['cookie'], CSRF_COOKIE) ?? ''),
      );
    void reply.header('cache-control', 'no-store');
    return { accessToken: r.accessToken, expiresIn: r.expiresIn };
  }

  @Post('auth/logout')
  @HttpCode(204)
  async logout(
    @Headers() h: Record<string, unknown>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.d.sessions.logout(readCookie(h['cookie'], RT_COOKIE));
    void reply.header('set-cookie', clearSessionCookies());
  }

  @Get('me')
  async me(@Headers() h: Record<string, unknown>, @Res({ passthrough: true }) reply: FastifyReply) {
    const p = await this.d.sessions.resolvePrincipal(
      bearerToken(h['authorization']),
      this.d.newCorrelationId(),
    );
    await this.d.guard(p, 'R');
    void reply.header('cache-control', 'no-store');
    return this.meDto(p);
  }
}
