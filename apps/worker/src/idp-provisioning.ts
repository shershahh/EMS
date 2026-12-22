// PV-05 / PV-06 of the provisioning saga (R0 LLD lines 494-495) over the IdentityProviderPort and the identity
// module's persistence. OPEN-R0-02 (IdP vendor) is deferred: in IDP_MODE=local the port is LocalIdentityProvider;
// the generic OIDC adapter fails closed for management operations (INTEGRATION_PROVIDER_UNAVAILABLE), which the
// saga surfaces as a failed step. The real vendor plugs in later through the same port.
//
//   PV-05 ensureOrganization: look up `control.webhook_mappings` (provider `idp`); when absent call
//         `idp.createOrganization` and store the external id. Proof = the stored external id. Idempotent.
//   PV-06 inviteFirstAdmin:   INVITED `app.user_accounts` (source PROVISIONING) + TENANT_ADMIN assignment in one
//         TenantTx (person, e-mail ciphertext and HMAC-A blind index prepared exactly as the invite flow does,
//         outside the transaction); `(tenant, email_hash)` unique => a re-run finds the row and adds nothing.
//         The IdP invitation is external I/O: after the transaction commits, never inside it. A failed
//         invitation throws, so the saga retries the step (the row already exists, nothing is duplicated).
import {
  countUsers,
  emitRoleGranted,
  emitUserEvent,
  insertUser,
  nowOf,
  normalizeEmail,
  type IdentityDeps,
  type IdpOrgMappings,
} from '@ems/identity';
import type { IdentityProvisioning } from '@ems/control-plane';
import { ProblemError, tenantContext, uuidv7, type TenantContext } from '@ems/kernel';

export const IDP_PROVISIONING_ACTOR = 'system:provisioning';

export interface IdpBackedIdentityProvisioningDeps {
  /** The same dependency record the worker's identity services use (tenantTx, persons, audit, outbox, roles, idp). */
  readonly identity: IdentityDeps;
  readonly mappings: IdpOrgMappings;
}

export class IdpBackedIdentityProvisioning implements IdentityProvisioning {
  constructor(private readonly d: IdpBackedIdentityProvisioningDeps) {}

  private ctx(tenantId: string): TenantContext {
    return tenantContext({
      tenantId,
      actor: { type: 'SYSTEM', id: IDP_PROVISIONING_ACTOR },
      source: 'ENVELOPE',
      correlationId: uuidv7(),
      requestId: uuidv7(),
    });
  }

  async ensureOrganization(t: {
    tenantId: string;
    slug: string;
    legalName: string;
  }): Promise<void> {
    if ((await this.d.mappings.find(t.tenantId)) !== null) return;
    const { orgExternalId } = await this.d.identity.idp.createOrganization({
      tenantId: t.tenantId,
      displayName: t.legalName,
    });
    await this.d.mappings.register(t.tenantId, orgExternalId);
  }

  async inviteFirstAdmin(t: { tenantId: string; email: string }): Promise<void> {
    const id = this.d.identity;
    const ctx = this.ctx(t.tenantId);
    const org = await this.d.mappings.find(t.tenantId);
    if (org === null)
      throw new ProblemError('CONFLICT_STATE', {
        detail: 'PV-06 requires the PV-05 identity organization mapping.',
      });
    const email = normalizeEmail(t.email);
    // [DERIVED] the saga carries no admin name or locale: display name = the e-mail address, locale = en.
    const person = await id.persons.prepare(ctx, { displayName: email, email, locale: 'en' });
    const userId = uuidv7();
    const at = nowOf(id).toISOString();

    await id.tenantTx(ctx, async (tx) => {
      const roleRows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM app.roles
         WHERE tenant_id = ${t.tenantId}::uuid AND code = 'TENANT_ADMIN' AND is_system AND status = 'ACTIVE'`;
      const roleId = roleRows[0]?.id;
      if (!roleId)
        throw new ProblemError('CONFLICT_STATE', {
          detail: 'The TENANT_ADMIN system role is not seeded (PV-04).',
        });
      if ((await countUsers(tx, t.tenantId, { emailBidx: person.emailBidx })) > 0) return; // idempotent re-run
      await id.persons.insert(tx, t.tenantId, person);
      await insertUser(tx, t.tenantId, {
        id: userId,
        personId: person.personId,
        idpSubject: null,
        emailBidx: person.emailBidx,
        keyVersion: person.emailKeyVersion,
        status: 'INVITED',
        source: 'PROVISIONING',
        scimExternalId: null,
      });
      const a = await id.roles.grant(
        tx,
        t.tenantId,
        userId,
        { roleId, scopeType: 'TENANT', scopeId: null },
        { grantedBy: IDP_PROVISIONING_ACTOR, source: 'PROVISIONING' },
      );
      if (a.created) await emitRoleGranted(id, tx, ctx, userId, a.id, roleId);
      await id.audit.record(tx, ctx, {
        action: 'identity.user.invite',
        resourceType: 'user_account',
        resourceId: userId,
        sourceChannel: 'WORKER',
      });
      await emitUserEvent(id, tx, ctx, userId, 'identity.user.invited', {
        userId,
        source: 'PROVISIONING',
        at,
      });
    });

    // External I/O after commit; the throw (e.g. fail-closed OIDC adapter) fails the step for a saga retry.
    await id.idp.inviteUser({
      orgExternalId: org,
      email,
      locale: 'en',
      redirectUri: id.inviteRedirectUri,
    });
  }
}
