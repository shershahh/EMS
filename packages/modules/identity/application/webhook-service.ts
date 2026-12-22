// API-055 inbound IdP webhook — signature + ±5 min timestamp (verifier port), event-id dedupe
// (`webhook:{provider}:{eventId}`, 24 h), tenant by `control.webhook_mappings` (never from the body), 200 canned.
// R0 handles `user.disabled` (user disabled at the IdP → SUSPENDED + EVT-007). The payload shape is not given by the
// LLD (vendor-neutral, D-06): {eventId, type, orgId, subject} is a CONF-IMPL candidate normalised by the adapter.
import { ProblemError, tenantContext, uuidv7 } from '@ems/kernel';

import type { DedupeStore, WebhookVerifier } from '../ports/index.js';
import { emitUserEvent, nowOf, type IdentityDeps } from './deps.js';
import { selectUsers, updateStatus } from './user-repo.js';

export const WEBHOOK_PROVIDER = 'idp';
export const WEBHOOK_DEDUPE_TTL_SECONDS = 24 * 3600;

export interface WebhookResult {
  /** Always `ok`-shaped for the HTTP 200; `result` feeds the `webhook.received{provider,result}` metric. */
  readonly result: 'processed' | 'duplicate' | 'ignored' | 'unknown_tenant';
}

export class WebhookService {
  constructor(
    private readonly d: IdentityDeps,
    private readonly verifier: WebhookVerifier,
    private readonly dedupe: DedupeStore,
  ) {}

  async receive(
    input: {
      provider: string;
      rawBody: Buffer;
      headers: Readonly<Record<string, string | undefined>>;
    },
    correlationId: string,
  ): Promise<WebhookResult> {
    if (input.provider !== WEBHOOK_PROVIDER) throw new ProblemError('NOT_FOUND_RESOURCE');
    const now = nowOf(this.d);
    this.verifier.verify({ ...input, now }); // INTEGRATION_SIGNATURE_INVALID, 401 — before any parsing
    let body: Record<string, unknown>;
    try {
      const v: unknown = JSON.parse(input.rawBody.toString('utf8'));
      if (typeof v !== 'object' || v === null || Array.isArray(v)) return { result: 'ignored' };
      body = v as Record<string, unknown>;
    } catch {
      return { result: 'ignored' };
    }
    const { eventId, type, orgId, subject } = body;
    if (typeof eventId !== 'string' || eventId === '' || eventId.length > 200)
      return { result: 'ignored' };
    if (typeof orgId !== 'string' || orgId === '') return { result: 'ignored' };
    const tenantId = await this.d.credentials.resolveWebhookTenant(WEBHOOK_PROVIDER, orgId);
    if (tenantId === null) return { result: 'unknown_tenant' };
    if (
      !(await this.dedupe.claim(
        `webhook:${WEBHOOK_PROVIDER}:${eventId}`,
        WEBHOOK_DEDUPE_TTL_SECONDS,
      ))
    )
      return { result: 'duplicate' };
    if (type !== 'user.disabled' || typeof subject !== 'string' || subject === '')
      return { result: 'ignored' };

    const ctx = tenantContext({
      tenantId,
      actor: { type: 'WEBHOOK', id: WEBHOOK_PROVIDER },
      source: 'WEBHOOK_MAPPING',
      correlationId,
      requestId: uuidv7(),
    });
    const at = now.toISOString();
    await this.d.tenantTx(ctx, async (tx) => {
      const [u] = await selectUsers(tx, tenantId, { subject, limit: 1, lock: true });
      if (!u || u.status !== 'ACTIVE') return;
      await updateStatus(tx, tenantId, u.id, 'SUSPENDED', null);
      await this.d.audit.record(tx, ctx, {
        action: 'identity.user.suspend',
        resourceType: 'user_account',
        resourceId: u.id,
        reason: 'user disabled at the identity provider',
        sourceChannel: 'WEBHOOK',
      });
      await emitUserEvent(this.d, tx, ctx, u.id, 'identity.user.deactivated', {
        userId: u.id,
        newStatus: 'SUSPENDED',
        at,
      });
    });
    return { result: 'processed' };
  }
}
