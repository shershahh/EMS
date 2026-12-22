// Generic IdP webhook signature check for API-055: `X-EMS-Webhook-Signature` = hex HMAC-SHA256(secret,
// `${timestamp}.${rawBody}`), `X-EMS-Webhook-Timestamp` = epoch seconds, accepted within ±5 min (LLD API-055).
// [CONF-IMPL candidate] the LLD names "provider signature" without a scheme (vendor-neutral, D-06): a vendor adapter
// replaces this class behind the same `WebhookVerifier` port. Comparison is constant-time; secrets come from the
// secret store (never logged).
import { createHmac, timingSafeEqual } from 'node:crypto';

import { ProblemError } from '@ems/kernel';

import type { WebhookVerifier } from '../ports/index.js';

export const WEBHOOK_TOLERANCE_SECONDS = 300;

export class HmacWebhookVerifier implements WebhookVerifier {
  constructor(private readonly secrets: (provider: string) => readonly string[]) {}

  verify(i: Parameters<WebhookVerifier['verify']>[0]): void {
    const bad = () => new ProblemError('INTEGRATION_SIGNATURE_INVALID');
    const ts = i.headers['x-ems-webhook-timestamp'];
    const sig = i.headers['x-ems-webhook-signature'];
    if (!ts || !sig || !/^\d{1,12}$/.test(ts) || !/^[0-9a-f]{64}$/i.test(sig)) throw bad();
    if (Math.abs(i.now.getTime() / 1000 - Number(ts)) > WEBHOOK_TOLERANCE_SECONDS) throw bad();
    const given = Buffer.from(sig, 'hex');
    // Several secrets allow rotation overlap; every candidate is evaluated (no early exit on timing).
    let ok = false;
    for (const s of this.secrets(i.provider)) {
      const mac = createHmac('sha256', s).update(`${ts}.`).update(i.rawBody).digest();
      if (mac.length === given.length && timingSafeEqual(mac, given)) ok = true;
    }
    if (!ok) throw bad();
  }
}
