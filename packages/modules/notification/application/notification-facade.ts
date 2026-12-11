// NotificationFacade.request (R0 LLD §5.4.11 send contract, §11.2, §20 frozen surface):
//   request(tx, {recipientUserId, templateKey, variables, channels?, dedupeKey, critical})
//   inserts `notifications` rows (one per channel) in the caller's TenantTx; dispatch is async (JOB-013).
//   Dedupe: UNIQUE (tenant_id, dedupe_key, channel); the same request again is a no-op.
// Rows start QUEUED; the dispatcher (JOB-013: capability mode, rate limit, render, send, retry) is not
// part of this checkpoint (BullMQ S03-C2b; EmailPort vendor OPEN-R0-03).
//
// [DERIVED, CONF-IMPL-R0-08] mechanical choices, owner to ratify:
//   * `channels` omitted → every channel that has a ref template for the key;
//   * the template is resolved at request time: tenant override (status ACTIVE) for (key, channel,
//     locale) over the newest ref version; `template_version` stores the ref version (for an override,
//     its `based_on_version`); category comes from the ref template;
//   * the effective `critical` = request.critical OR ref template critical;
//   * a non-critical channel the preference port refuses, or a channel disabled in
//     `notification_channel_configs` (no row = enabled, DB-043 default true), is recorded as
//     SUPPRESSED with suppress_reason PREFERENCE / CHANNEL_DISABLED instead of being dropped silently;
//   * variables are validated against the whitelist (and the template rendered once) before storing.
import { uuidv7 } from '@ems/kernel';

import {
  assertWhitelisted,
  chooseLocale,
  renderTemplate,
  type Channel,
} from '../domain/template-renderer.js';
import {
  ALL_ON_PREFERENCES,
  type NotificationPreferencePort,
  type NotificationTx,
  type TenantLocaleSource,
  type VariableCipher,
} from '../ports/index.js';

export const CHANNELS: readonly Channel[] = ['EMAIL', 'PUSH_WEB', 'IN_APP'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface NotificationRequest {
  recipientUserId: string;
  templateKey: string;
  variables: Record<string, unknown>;
  channels?: readonly Channel[];
  dedupeKey: string;
  critical: boolean;
}

export interface RequestedDelivery {
  channel: Channel;
  /** Row id; null when the dedupe key already existed for this channel (no-op). */
  id: string | null;
  status: 'QUEUED' | 'SUPPRESSED' | 'DUPLICATE';
  locale: string;
}

export class NotificationRequestError extends Error {
  constructor(
    readonly reason: 'INVALID_REQUEST' | 'UNKNOWN_TEMPLATE' | 'UNKNOWN_RECIPIENT',
    message: string,
  ) {
    super(message);
    this.name = 'NotificationRequestError';
  }
}

interface RefRow {
  channel: Channel;
  locale: string;
  version: number;
  subject: string | null;
  body: string;
  category: string;
  critical: boolean;
  variables: string[];
}

export interface NotificationFacadeDeps {
  cipher: VariableCipher;
  tenantLocale: TenantLocaleSource;
  preferences?: NotificationPreferencePort;
  newId?: () => string;
}

export class NotificationFacade {
  private readonly prefs: NotificationPreferencePort;
  private readonly newId: () => string;

  constructor(private readonly deps: NotificationFacadeDeps) {
    this.prefs = deps.preferences ?? ALL_ON_PREFERENCES;
    this.newId = deps.newId ?? uuidv7;
  }

  async request(
    tx: NotificationTx,
    tenantId: string,
    req: NotificationRequest,
  ): Promise<RequestedDelivery[]> {
    if (!UUID.test(tenantId) || !UUID.test(req.recipientUserId))
      throw new NotificationRequestError('INVALID_REQUEST', 'tenant and recipient must be UUIDs');
    if (typeof req.dedupeKey !== 'string' || req.dedupeKey === '' || req.dedupeKey.length > 200)
      throw new NotificationRequestError('INVALID_REQUEST', 'dedupeKey must be 1..200 characters');
    if (req.channels && req.channels.some((c) => !CHANNELS.includes(c)))
      throw new NotificationRequestError('INVALID_REQUEST', 'unknown channel');

    // Newest ref version per (channel, locale) for the key.
    const refs = await tx.$queryRaw<RefRow[]>`
      SELECT DISTINCT ON (channel, locale) channel, locale, version, subject, body, category, critical, variables
        FROM ref.notification_templates WHERE key = ${req.templateKey}
       ORDER BY channel, locale, version DESC`;
    if (refs.length === 0)
      throw new NotificationRequestError('UNKNOWN_TEMPLATE', `no template ${req.templateKey}`);
    const channels = req.channels
      ? [...new Set(req.channels)]
      : CHANNELS.filter((c) => refs.some((r) => r.channel === c));

    const recipient = await tx.$queryRaw<{ locale: string | null }[]>`
      SELECT p.locale FROM app.user_accounts u LEFT JOIN app.persons p
          ON p.tenant_id = u.tenant_id AND p.id = u.person_id
       WHERE u.tenant_id = ${tenantId}::uuid AND u.id = ${req.recipientUserId}::uuid`;
    if (recipient.length === 0)
      throw new NotificationRequestError('UNKNOWN_RECIPIENT', 'recipient user account not found');
    const tenantDefault = await this.deps.tenantLocale.defaultLocale(tenantId);
    const disabled = new Set(
      (
        await tx.$queryRaw<{ channel: Channel }[]>`
          SELECT channel FROM app.notification_channel_configs
           WHERE tenant_id = ${tenantId}::uuid AND enabled = false`
      ).map((r) => r.channel),
    );

    const plan: { channel: Channel; ref: RefRow; templateVersion: number; locale: string }[] = [];
    for (const channel of channels) {
      const forChannel = refs.filter((r) => r.channel === channel);
      if (forChannel.length === 0)
        throw new NotificationRequestError(
          'UNKNOWN_TEMPLATE',
          `no ${channel} template ${req.templateKey}`,
        );
      const locale = chooseLocale(
        forChannel.map((r) => r.locale),
        recipient[0]!.locale,
        tenantDefault,
      );
      const ref = forChannel.find((r) => r.locale === locale)!;
      const override = await tx.$queryRaw<
        { subject: string | null; body: string; based_on_version: number }[]
      >`
        SELECT subject, body, based_on_version FROM app.notification_template_overrides
         WHERE tenant_id = ${tenantId}::uuid AND template_key = ${req.templateKey}
           AND channel = ${channel} AND locale = ${locale} AND status = 'ACTIVE'`;
      const o = override[0];
      // Validate the variables against the whitelist and prove the effective template renders.
      assertWhitelisted(req.variables, ref.variables);
      renderTemplate(
        {
          channel,
          subject: o ? o.subject : ref.subject,
          body: o ? o.body : ref.body,
          variables: ref.variables,
        },
        req.variables,
      );
      plan.push({ channel, ref, templateVersion: o ? o.based_on_version : ref.version, locale });
    }

    const variablesEnc = await this.deps.cipher.encryptVariables(
      tenantId,
      new TextEncoder().encode(JSON.stringify(req.variables)),
    );
    const out: RequestedDelivery[] = [];
    for (const p of plan) {
      const critical = req.critical || p.ref.critical;
      let suppress: string | null = null;
      if (disabled.has(p.channel)) suppress = 'CHANNEL_DISABLED';
      else if (
        !critical &&
        !(await this.prefs.allows(tenantId, req.recipientUserId, req.templateKey, p.channel))
      )
        suppress = 'PREFERENCE';
      const id = this.newId();
      const inserted = await tx.$executeRaw`
        INSERT INTO app.notifications (tenant_id, id, dedupe_key, recipient_user_id, channel,
               template_key, template_version, locale, category, critical, variables_enc, status,
               suppress_reason)
        VALUES (${tenantId}::uuid, ${id}::uuid, ${req.dedupeKey}, ${req.recipientUserId}::uuid,
               ${p.channel}, ${req.templateKey}, ${p.templateVersion}, ${p.locale}, ${p.ref.category},
               ${critical}, ${Buffer.from(variablesEnc)}, ${suppress === null ? 'QUEUED' : 'SUPPRESSED'},
               ${suppress})
        ON CONFLICT (tenant_id, dedupe_key, channel) DO NOTHING`;
      out.push(
        inserted === 1
          ? {
              channel: p.channel,
              id,
              status: suppress === null ? 'QUEUED' : 'SUPPRESSED',
              locale: p.locale,
            }
          : { channel: p.channel, id: null, status: 'DUPLICATE', locale: p.locale },
      );
    }
    return out;
  }
}
