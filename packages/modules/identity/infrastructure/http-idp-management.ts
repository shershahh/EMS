// `IdpManagement` over HTTP (shared-secret bearer): the adapter for the dev IdP's `/management/v1/*` surface
// (apps/dev-idp) and a template for a vendor adapter later (OPEN-R0-02). Fail closed: any transport failure, timeout
// or non-2xx answer is INTEGRATION_PROVIDER_UNAVAILABLE; the bearer and response bodies never enter an error.
import { ProblemError } from '@ems/kernel';

import type { IdpManagement } from './oidc-idp.js';

export interface HttpIdpManagementConfig {
  readonly vendor?: string;
  /** e.g. `http://localhost:4010/management/v1` */
  readonly baseUrl: string;
  readonly bearerToken: string;
  /** Injected `fetch` (the EgressClient with its host allowlist where available). */
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

const MAX_BODY = 65_536;

export class HttpIdpManagement implements IdpManagement {
  private readonly vendor: string;
  private readonly base: string;
  private readonly f: typeof fetch;

  constructor(private readonly c: HttpIdpManagementConfig) {
    this.vendor = c.vendor ?? 'http-management';
    this.base = c.baseUrl.replace(/\/+$/, '');
    this.f = c.fetch ?? fetch;
  }

  private unavailable(cause: unknown): ProblemError {
    return new ProblemError('INTEGRATION_PROVIDER_UNAVAILABLE', {
      params: { provider: this.vendor },
      retryAfterSeconds: 5,
      cause,
    });
  }

  private async call(method: string, path: string, body?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await this.f(`${this.base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.c.bearerToken}`,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(this.c.timeoutMs ?? 10_000),
      });
    } catch (e) {
      throw this.unavailable(e);
    }
    if (!res.ok) {
      await res.text().catch(() => '');
      throw this.unavailable(new Error(`management status ${String(res.status)}`));
    }
    const text = await res.text().catch(() => '');
    if (text.length > MAX_BODY) throw this.unavailable(new Error('response too large'));
    try {
      return text === '' ? {} : (JSON.parse(text) as unknown);
    } catch {
      throw this.unavailable(new Error('response is not JSON'));
    }
  }

  private static org = (id: string): string => `/organizations/${encodeURIComponent(id)}`;

  createOrganization: IdpManagement['createOrganization'] = async (t) => {
    const r = (await this.call('POST', '/organizations', {
      tenantId: t.tenantId,
      displayName: t.displayName,
    })) as { orgExternalId?: unknown };
    if (typeof r.orgExternalId !== 'string' || r.orgExternalId === '')
      throw this.unavailable(new Error('no orgExternalId'));
    return { orgExternalId: r.orgExternalId };
  };

  inviteUser: IdpManagement['inviteUser'] = async (i) => {
    const r = (await this.call('POST', `${HttpIdpManagement.org(i.orgExternalId)}/invitations`, {
      email: i.email,
      locale: i.locale,
      redirectUri: i.redirectUri,
    })) as { invitationId?: unknown };
    if (typeof r.invitationId !== 'string' || r.invitationId === '')
      throw this.unavailable(new Error('no invitationId'));
    return { invitationId: r.invitationId };
  };

  setUserBlocked: IdpManagement['setUserBlocked'] = async (u) => {
    await this.call(
      'PUT',
      `${HttpIdpManagement.org(u.orgExternalId)}/users/${encodeURIComponent(u.subject)}/blocked`,
      { blocked: u.blocked },
    );
  };

  revokeUserSessions: IdpManagement['revokeUserSessions'] = async (u) => {
    await this.call(
      'POST',
      `${HttpIdpManagement.org(u.orgExternalId)}/users/${encodeURIComponent(u.subject)}/revoke-sessions`,
      {},
    );
  };

  revokeTenantSessions: IdpManagement['revokeTenantSessions'] = async (t) => {
    await this.call('POST', `${HttpIdpManagement.org(t.orgExternalId)}/revoke-sessions`, {});
  };

  configureSamlFederation: IdpManagement['configureSamlFederation'] = async (f) => {
    await this.call('PUT', `${HttpIdpManagement.org(f.orgExternalId)}/saml`, {
      ...(f.metadataUrl === undefined ? {} : { metadataUrl: f.metadataUrl }),
      ...(f.metadataXml === undefined ? {} : { metadataXml: f.metadataXml }),
      enforce: f.enforce,
    });
  };

  setMfaPolicy: IdpManagement['setMfaPolicy'] = async (p) => {
    await this.call('PUT', `${HttpIdpManagement.org(p.orgExternalId)}/mfa-policy`, {
      required: p.required,
    });
  };
}
