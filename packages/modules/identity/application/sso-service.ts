// API-013 PUT /api/v1/identity/sso — SAML federation + MFA policy, applied at the IdP through IdentityProviderPort
// (`identity.sso.manage`, step-up and the `identity.enterprise_sso` flag are enforced by the caller's guards).
// [CONF-IMPL candidate] The LLD lists the route as `IM` (If-Match) with an `SsoConfigDto` but defines no table for
// the configuration (DB DDL has none and D-05 allows no other DB change), so the IdP is the system of record: this
// service is a validated, audited pass-through and returns the applied settings with a request-time `appliedAt`;
// no ETag / If-Match precondition can be honoured until a persistence decision exists.
import { ProblemError, type TenantContext } from '@ems/kernel';

import { validationFailed } from '../domain/user-account.js';
import { nowOf, type IdentityDeps } from './deps.js';
import type { RequestMeta } from './user-admin-service.js';

/** SSRF guard for SAML metadata URLs: the egress allowlist + private-range check live behind this port (§12). */
export interface SamlMetadataEgress {
  /** Throws (any error) when the URL is not an allowed https destination. */
  assertAllowed(url: URL): Promise<void>;
}

export interface SsoConfigDto {
  readonly samlMetadataUrl: string | null;
  readonly samlMetadataProvided: boolean;
  readonly enforceSso: boolean;
  readonly mfaRequired: boolean;
  readonly appliedAt: string;
}

const MAX_XML = 512 * 1024; // [DERIVED] SAML metadata documents are a few KiB; refuse oversize input

export class SsoService {
  constructor(
    private readonly d: IdentityDeps,
    private readonly egress: SamlMetadataEgress,
  ) {}

  async configure(
    ctx: TenantContext,
    input: {
      samlMetadataUrl?: unknown;
      samlMetadataXml?: unknown;
      enforceSso?: unknown;
      mfaRequired?: unknown;
    },
    meta: RequestMeta,
  ): Promise<SsoConfigDto> {
    const { samlMetadataUrl: url, samlMetadataXml: xml } = input;
    if (typeof input.enforceSso !== 'boolean')
      throw validationFailed('enforceSso', 'invalid', 'boolean required');
    if (typeof input.mfaRequired !== 'boolean')
      throw validationFailed('mfaRequired', 'invalid', 'boolean required');
    if (url !== undefined && xml !== undefined)
      throw validationFailed(
        'samlMetadataXml',
        'conflict',
        'give samlMetadataUrl or samlMetadataXml, not both',
      );
    if (input.enforceSso && url === undefined && xml === undefined)
      throw validationFailed('enforceSso', 'metadata_required', 'enforceSso needs SAML metadata');
    let parsed: URL | null = null;
    if (url !== undefined) {
      if (typeof url !== 'string' || url.length > 2048)
        throw validationFailed('samlMetadataUrl', 'invalid', 'URL expected');
      try {
        parsed = new URL(url);
      } catch {
        throw validationFailed('samlMetadataUrl', 'invalid', 'URL expected');
      }
      if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '')
        throw validationFailed(
          'samlMetadataUrl',
          'https_required',
          'an https URL without credentials is required',
        );
      try {
        await this.egress.assertAllowed(parsed);
      } catch {
        throw validationFailed('samlMetadataUrl', 'egress_denied', 'host is not allowed');
      }
    }
    if (xml !== undefined && (typeof xml !== 'string' || xml.trim() === '' || xml.length > MAX_XML))
      throw validationFailed('samlMetadataXml', 'invalid', 'metadata XML expected (max 512 KiB)');

    const org = await this.d.credentials.orgExternalId(ctx.tenantId);
    if (org === null)
      throw new ProblemError('CONFLICT_STATE', {
        detail: 'The tenant has no identity-provider organization.',
      });
    await this.d.idp.configureSamlFederation({
      orgExternalId: org,
      ...(parsed ? { metadataUrl: parsed.toString() } : {}),
      ...(typeof xml === 'string' ? { metadataXml: xml } : {}),
      enforce: input.enforceSso,
    });
    await this.d.idp.setMfaPolicy({ orgExternalId: org, required: input.mfaRequired });
    await this.d.tenantTx(ctx, (tx) =>
      this.d.audit.record(tx, ctx, {
        action: 'identity.sso.update',
        resourceType: 'tenant_sso',
        resourceId: ctx.tenantId,
        reason: `enforceSso=${String(input.enforceSso)} mfaRequired=${String(input.mfaRequired)}`,
        sourceChannel: meta.sourceChannel,
      }),
    );
    return {
      samlMetadataUrl: parsed ? parsed.toString() : null,
      samlMetadataProvided: typeof xml === 'string',
      enforceSso: input.enforceSso,
      mfaRequired: input.mfaRequired,
      appliedAt: nowOf(this.d).toISOString(),
    };
  }
}
