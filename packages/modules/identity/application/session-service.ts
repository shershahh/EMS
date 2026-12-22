// Sessions — R0 LLD §5.4.2 "Login" and API-001 (code exchange), API-002 (refresh), API-003 (logout), API-004 (/me),
// plus the tenant-user request-principal contract consumed by the tenant request pipeline (§7 / §13: JWT verify →
// TenantContext → TenantGuard → AuthorizationGuard …). Refresh tokens live at the IdP; EMS holds no session table:
// the IdP `sid` claim identifies a session and revocation is IdP-side (`revokeRefreshToken`, JOB-020).
import { ProblemError, tenantContext, uuidv7, type TenantContext } from '@ems/kernel';

import { validationFailed } from '../domain/user-account.js';
import type { TenantTokenVerifier, TokenSet } from '../ports/index.js';
import { emitUserEvent, nowOf, reportBackground, type IdentityDeps } from './deps.js';
import { linkSubject, selectUsers, touchLogin } from './user-repo.js';
import type { RequestMeta, UserAdminService, UserDto } from './user-admin-service.js';

/** The authenticated tenant user for one request (the "request-principal contract"). */
export interface RequestPrincipal {
  readonly ctx: TenantContext;
  readonly userId: string;
  readonly personId: string | null;
  readonly subject: string;
  readonly orgId: string;
  readonly sessionId: string;
  readonly amr: readonly string[];
  /** Seconds since epoch of the last interactive authentication (step-up evaluation input). */
  readonly authTime: number;
}

export interface SessionServiceOptions {
  readonly verifier: TenantTokenVerifier;
  readonly users: UserAdminService;
  /** Exact-match allowlist of OIDC redirect URIs (API-001 validation). */
  readonly redirectUriAllowlist: readonly string[];
  /**
   * Tenant status gate for sign-in (LLD §10 capability policy, class AUTH): throws `TENANT_LOCKED` etc.
   * Absent = no gate (tests); the composition root passes the control-plane TenantGuard.
   */
  readonly assertTenantAllowsLogin?: (tenantId: string) => Promise<void>;
}

export interface SessionResult {
  readonly accessToken: string;
  readonly expiresIn: number;
  /** Goes to the `__Host-ems_rt` cookie, never into the body. */
  readonly refreshToken: string | null;
  readonly user: UserDto;
  readonly tenantId: string;
  readonly firstLogin: boolean;
}
export interface RefreshResult {
  readonly accessToken: string;
  readonly expiresIn: number;
  /** Present when the IdP rotated the refresh token. */
  readonly refreshToken: string | null;
}
export interface MeResult {
  readonly user: UserDto;
  readonly person: {
    readonly id: string | null;
    readonly displayName: string | null;
    readonly email: string | null;
  };
  readonly tenantId: string;
}

const CODE = /^[\x21-\x7e]{1,2048}$/; // printable ASCII, no whitespace
const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/; // RFC 7636 §4.1

export class SessionService {
  constructor(
    private readonly d: IdentityDeps,
    private readonly o: SessionServiceOptions,
  ) {}

  /** API-001. */
  async createSession(
    input: { code: unknown; codeVerifier: unknown; redirectUri: unknown },
    meta: RequestMeta,
    correlationId: string,
  ): Promise<SessionResult> {
    const { code, codeVerifier, redirectUri } = input;
    if (typeof code !== 'string' || !CODE.test(code))
      throw validationFailed('code', 'invalid', 'code is required');
    if (typeof codeVerifier !== 'string' || !VERIFIER.test(codeVerifier))
      throw validationFailed(
        'codeVerifier',
        'invalid',
        'codeVerifier must be an RFC 7636 verifier',
      );
    if (typeof redirectUri !== 'string' || !this.o.redirectUriAllowlist.includes(redirectUri))
      throw validationFailed('redirectUri', 'not_allowed', 'redirectUri is not allowed');

    const tokens = await this.d.idp.exchangeCode({ code, codeVerifier, redirectUri });
    try {
      const claims = await this.o.verifier.verifyTenant(tokens.accessToken);
      await this.o.assertTenantAllowsLogin?.(claims.tid);
      const ctx = this.contextFor(claims.tid, claims.sub, correlationId);
      const emailIdx =
        tokens.email !== undefined && tokens.emailVerified === true
          ? await this.d.persons.emailIndex(claims.tid, tokens.email)
          : null;
      const at = nowOf(this.d).toISOString();

      const out = await this.d.tenantTx(ctx, async (tx) => {
        let [row] = await selectUsers(tx, ctx.tenantId, {
          subject: claims.sub,
          limit: 1,
          lock: true,
        });
        let first = false;
        if (!row) {
          // First sign-in: link the INVITED account that carries the verified e-mail (§5.4.2, §5.2.8).
          if (emailIdx === null) throw new ProblemError('AUTH_TOKEN_INVALID');
          const [inv] = await selectUsers(tx, ctx.tenantId, {
            emailBidx: emailIdx.bidx,
            limit: 1,
            lock: true,
          });
          if (!inv || inv.status !== 'INVITED' || inv.personId === null)
            throw new ProblemError('AUTH_TOKEN_INVALID');
          await linkSubject(tx, ctx.tenantId, inv.id, claims.sub);
          await emitUserEvent(this.d, tx, ctx, inv.id, 'identity.user.activated', {
            userId: inv.id,
            personId: inv.personId,
            at,
          });
          first = true;
          row = inv;
        } else if (row.status === 'ACTIVE') {
          await touchLogin(tx, ctx.tenantId, row.id);
        } else {
          throw new ProblemError('AUTH_SESSION_REVOKED');
        }
        const actx = tenantContext({
          tenantId: ctx.tenantId,
          actor: { type: 'USER', id: row.id },
          source: 'JWT',
          correlationId: ctx.correlationId,
          requestId: ctx.requestId,
        });
        await this.d.audit.record(tx, actx, {
          action: 'identity.session.create',
          resourceType: 'user_account',
          resourceId: row.id,
          ...(meta.clientIp === undefined ? {} : { clientIp: meta.clientIp }),
          ...(meta.userAgent === undefined ? {} : { userAgent: meta.userAgent }),
          sourceChannel: meta.sourceChannel,
        });
        return { userId: row.id, first, ctx: actx };
      });
      const user = await this.o.users.get(out.ctx, out.userId, false);
      return {
        accessToken: tokens.accessToken,
        expiresIn: tokens.expiresIn,
        refreshToken: tokens.refreshToken ?? null,
        user,
        tenantId: claims.tid,
        firstLogin: out.first,
      };
    } catch (e) {
      await this.discard(tokens);
      throw e;
    }
  }

  /** API-002 (CSRF double-submit is checked by the HTTP layer before this call). */
  async refresh(refreshToken: unknown, correlationId: string): Promise<RefreshResult> {
    if (typeof refreshToken !== 'string' || refreshToken === '')
      throw new ProblemError('AUTH_TOKEN_MISSING');
    const tokens = await this.d.idp.refresh({ refreshToken });
    try {
      const claims = await this.o.verifier.verifyTenant(tokens.accessToken);
      await this.o.assertTenantAllowsLogin?.(claims.tid);
      const ctx = this.contextFor(claims.tid, claims.sub, correlationId);
      const row = await this.d.tenantTx(ctx, async (tx) => {
        const [r] = await selectUsers(tx, ctx.tenantId, { subject: claims.sub, limit: 1 });
        return r;
      });
      if (!row || row.status !== 'ACTIVE') throw new ProblemError('AUTH_SESSION_REVOKED');
      return {
        accessToken: tokens.accessToken,
        expiresIn: tokens.expiresIn,
        refreshToken: tokens.refreshToken ?? null,
      };
    } catch (e) {
      await this.discard(tokens, refreshToken);
      throw e;
    }
  }

  /** API-003: revoke at the IdP; always succeeds for the caller (204) even when the token is unknown. */
  async logout(refreshToken: unknown): Promise<void> {
    if (typeof refreshToken !== 'string' || refreshToken === '') return;
    try {
      await this.d.idp.revokeRefreshToken({ refreshToken });
    } catch (e) {
      reportBackground(this.d, 'idp.revokeRefreshToken', e);
      throw new ProblemError('INTEGRATION_PROVIDER_UNAVAILABLE', {
        params: { provider: this.d.idp.vendor },
        retryAfterSeconds: 1,
        cause: e,
      });
    }
  }

  /**
   * Verifies a tenant bearer token and resolves the ACTIVE account (never trusts roles from the token). The
   * returned principal is what AuthorizationGuard / TenantGuard consume; `ctx.actor.id` is the user account id.
   */
  async resolvePrincipal(bearer: string, correlationId: string): Promise<RequestPrincipal> {
    const claims = await this.o.verifier.verifyTenant(bearer);
    const probe = this.contextFor(claims.tid, claims.sub, correlationId);
    const row = await this.d.tenantTx(probe, async (tx) => {
      const [r] = await selectUsers(tx, probe.tenantId, { subject: claims.sub, limit: 1 });
      return r;
    });
    if (!row) throw new ProblemError('AUTH_TOKEN_INVALID');
    if (row.status !== 'ACTIVE') throw new ProblemError('AUTH_SESSION_REVOKED');
    const ctx = tenantContext({
      tenantId: probe.tenantId,
      actor: { type: 'USER', id: row.id },
      source: 'JWT',
      correlationId,
      requestId: probe.requestId,
    });
    return {
      ctx,
      userId: row.id,
      personId: row.personId,
      subject: claims.sub,
      orgId: claims.orgId,
      sessionId: claims.sid,
      amr: claims.amr,
      authTime: claims.authTime,
    };
  }

  /** API-004 identity part (permissions / entitlements / tenant capability are composed by the HTTP layer). */
  async me(p: RequestPrincipal): Promise<MeResult> {
    const user = await this.o.users.get(p.ctx, p.userId, false);
    return {
      user,
      person: { id: user.personId, displayName: user.displayName, email: user.email },
      tenantId: p.ctx.tenantId,
    };
  }

  /** `true` when the token's authentication is recent enough and used MFA (§5.4.2 step-up, 10 min [ASSUMPTION]). */
  static satisfiesStepUp(
    p: Pick<RequestPrincipal, 'amr' | 'authTime'>,
    nowSec: number,
    maxAgeSec = 600,
  ): boolean {
    return p.amr.includes('mfa') && nowSec - p.authTime <= maxAgeSec;
  }

  private contextFor(tenantId: string, sub: string, correlationId: string): TenantContext {
    return tenantContext({
      tenantId,
      actor: { type: 'USER', id: sub },
      source: 'JWT',
      correlationId,
      requestId: uuidv7(),
    });
  }

  /** The exchange succeeded but sign-in is refused: do not leave a usable refresh token behind. */
  private async discard(tokens: TokenSet, fallback?: string): Promise<void> {
    for (const t of new Set([tokens.refreshToken, fallback])) {
      if (t === undefined) continue;
      try {
        await this.d.idp.revokeRefreshToken({ refreshToken: t });
      } catch (e) {
        reportBackground(this.d, 'idp.revokeRefreshToken', e);
      }
    }
  }
}
