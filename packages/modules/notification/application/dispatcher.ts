// NotificationDispatcher — JOB-013 `notification.dispatch` (R0 LLD §11.2, §5.4.11, §9.2).
//
// Per tenant, per run:
//   1. claim a batch (`FOR UPDATE SKIP LOCKED`, QUEUED / RETRY_WAIT due, or SENDING whose lease expired)
//      in a short TenantTx, marking it SENDING with a lease and `attempts + 1`; the same transaction
//      loads templates, overrides, channel configs and push subscriptions;
//   2. OUTSIDE any transaction (no external I/O in a TenantTx): capability mode at dispatch, token bucket,
//      render, provider call;
//   3. persist the outcomes in one short TenantTx (guarded by `status = 'SENDING'`).
// EMAIL is at-least-once (a crash between send and persist re-sends after the lease; providers get a stable
// idempotency key); IN_APP and PUSH_WEB are safe to repeat (LLD §9.2 JOB-013 "Redelivery").
//
// [DERIVED, CONF-IMPL-R0-S11-01] mechanical choices, owner to ratify:
//   * a row suppressed by the capability mode at dispatch becomes SUPPRESSED / suppress_reason CAPABILITY;
//   * a rate-limited row goes back to QUEUED (attempt not consumed) with `next_attempt_at = now() + 10 s`;
//   * a PUSH_WEB row whose recipient has no live subscription becomes SUPPRESSED / NO_SUBSCRIPTION;
//   * IN_APP rows are marked SENT with provider `in-app` (the feed renders the row; R1 inbox owns read state);
//   * a missing e-mail address, an invalid template or undecodable variables fail the row without retry;
//   * the lease is 5 minutes; the batch is 50 (JOB-013 concurrency "50 / 10").
import { tenantContext, uuidv7 } from '@ems/kernel';

import { MAX_ATTEMPTS, backoffMs, notifyDecision } from '../domain/dispatch-policy.js';
import { TemplateError, renderTemplate, type Channel } from '../domain/template-renderer.js';
import type {
  EmailPort,
  NotificationCrypto,
  NotificationRateLimiter,
  NotificationTenantTx,
  NotifyCapabilitySource,
  PushTarget,
  RecipientAddressResolver,
  SendOutcome,
  WebPushPort,
} from '../ports/index.js';

export const DISPATCH_BATCH = 50;
export const DISPATCH_LEASE_SECONDS = 300;
const THROTTLE_SECONDS = 10;
const MAX_BATCHES_PER_RUN = 20;
const ERROR_MAX = 500;

export interface NotificationDispatcherDeps {
  tenantTx: NotificationTenantTx;
  crypto: NotificationCrypto;
  capability: NotifyCapabilitySource;
  rateLimiter: NotificationRateLimiter;
  recipients: RecipientAddressResolver;
  email: EmailPort;
  push: WebPushPort;
  now?: () => number;
  random?: () => number;
  batchSize?: number;
  /** Operational hook (metrics / logs). Never receives rendered content or variables. */
  observe?: (e: DispatchObservation) => void;
}

export interface DispatchObservation {
  tenantId: string;
  notificationId: string;
  channel: Channel;
  outcome: 'SENT' | 'SUPPRESSED' | 'RETRY_WAIT' | 'FAILED' | 'THROTTLED';
  reason?: string;
}

export interface DispatchSummary {
  claimed: number;
  sent: number;
  suppressed: number;
  retryWait: number;
  failed: number;
  throttled: number;
}

interface ClaimedRow {
  id: string;
  channel: Channel;
  recipient_user_id: string;
  template_key: string;
  template_version: number;
  locale: string;
  category: string;
  critical: boolean;
  variables_enc: Uint8Array;
  attempts: number;
}
interface RefTemplate {
  key: string;
  version: number;
  channel: Channel;
  locale: string;
  subject: string | null;
  body: string;
  variables: string[];
}
interface OverrideTemplate {
  template_key: string;
  channel: Channel;
  locale: string;
  subject: string | null;
  body: string;
}
interface SubRow {
  id: string;
  user_account_id: string;
  endpoint_enc: Uint8Array;
  keys_enc: Uint8Array;
}
interface ConfigRow {
  channel: Channel;
  sender_name: string | null;
  reply_to_enc: Uint8Array | null;
}

interface Prepared {
  rows: ClaimedRow[];
  refs: Map<string, RefTemplate>;
  overrides: Map<string, OverrideTemplate>;
  subs: Map<string, SubRow[]>;
  configs: Map<Channel, ConfigRow>;
}

type RowResult =
  | { id: string; row: ClaimedRow; kind: 'SENT'; provider: string; messageId: string | null }
  | { id: string; row: ClaimedRow; kind: 'SUPPRESSED'; reason: string }
  | { id: string; row: ClaimedRow; kind: 'PERMANENT'; reason: string }
  | { id: string; row: ClaimedRow; kind: 'TRANSIENT'; reason: string; retryAfterSeconds?: number }
  | { id: string; row: ClaimedRow; kind: 'THROTTLED' };

const tplKey = (key: string, version: number, channel: string, locale: string) =>
  `${key}|${version}|${channel}|${locale}`;
const ovKey = (key: string, channel: string, locale: string) => `${key}|${channel}|${locale}`;
const clip = (s: string) => (s.length > ERROR_MAX ? s.slice(0, ERROR_MAX) : s);

export class NotificationDispatcher {
  private readonly batch: number;
  private readonly random: () => number;

  constructor(private readonly deps: NotificationDispatcherDeps) {
    this.batch = deps.batchSize ?? DISPATCH_BATCH;
    this.random = deps.random ?? Math.random;
  }

  async dispatchTenant(tenantId: string): Promise<DispatchSummary> {
    const ctx = () =>
      tenantContext({
        tenantId,
        actor: { type: 'SYSTEM', id: 'system:notification-dispatcher' },
        source: 'SCHEDULER',
        correlationId: `notify-${uuidv7()}`,
        requestId: uuidv7(),
      });
    const summary: DispatchSummary = {
      claimed: 0,
      sent: 0,
      suppressed: 0,
      retryWait: 0,
      failed: 0,
      throttled: 0,
    };
    // Status is read once per run, before claiming: a failure here leaves every row untouched.
    const mode = await this.deps.capability.nonCriticalMode(tenantId);
    const throttled = new Set<Channel>();

    for (let i = 0; i < MAX_BATCHES_PER_RUN; i++) {
      const prepared = await this.deps.tenantTx(ctx(), (tx) => this.claim(tx, this.batch));
      if (prepared.rows.length === 0) break;
      summary.claimed += prepared.rows.length;

      const results: RowResult[] = [];
      const goneSubs: string[] = [];
      for (const row of prepared.rows) {
        const r = await this.process(tenantId, row, prepared, mode, throttled, goneSubs);
        results.push(r);
      }
      await this.deps.tenantTx(ctx(), (tx) =>
        this.persist(tx, results, goneSubs, summary, tenantId),
      );
      if (prepared.rows.length < this.batch) break;
    }
    return summary;
  }

  // ---- claim (TenantTx #1) ---------------------------------------------------------------------------
  private async claim(
    tx: Parameters<Parameters<NotificationTenantTx>[1]>[0],
    batch: number,
  ): Promise<Prepared> {
    const rows = await tx.$queryRaw<ClaimedRow[]>`
      WITH c AS MATERIALIZED (
        SELECT id FROM app.notifications
         WHERE tenant_id = app.current_tenant()
           AND ((status IN ('QUEUED','RETRY_WAIT') AND (next_attempt_at IS NULL OR next_attempt_at <= now()))
             OR (status = 'SENDING' AND next_attempt_at <= now()))
         ORDER BY critical DESC, created_at
         LIMIT ${batch}
         FOR UPDATE SKIP LOCKED)
      UPDATE app.notifications n
         SET status = 'SENDING', attempts = n.attempts + 1,
             next_attempt_at = now() + (${DISPATCH_LEASE_SECONDS}::int * interval '1 second')
        FROM c
       WHERE n.tenant_id = app.current_tenant() AND n.id = c.id
      RETURNING n.id, n.channel, n.recipient_user_id, n.template_key, n.template_version, n.locale,
                n.category, n.critical, n.variables_enc, n.attempts`;
    const prepared: Prepared = {
      rows,
      refs: new Map(),
      overrides: new Map(),
      subs: new Map(),
      configs: new Map(),
    };
    if (rows.length === 0) return prepared;

    const keys = [...new Set(rows.map((r) => r.template_key))];
    const refs = await tx.$queryRaw<RefTemplate[]>`
      SELECT key, version, channel, locale, subject, body, variables
        FROM ref.notification_templates WHERE key = ANY(${keys}::text[])`;
    for (const r of refs) prepared.refs.set(tplKey(r.key, r.version, r.channel, r.locale), r);
    const ovs = await tx.$queryRaw<OverrideTemplate[]>`
      SELECT template_key, channel, locale, subject, body
        FROM app.notification_template_overrides
       WHERE tenant_id = app.current_tenant() AND status = 'ACTIVE' AND template_key = ANY(${keys}::text[])`;
    for (const o of ovs) prepared.overrides.set(ovKey(o.template_key, o.channel, o.locale), o);
    const configs = await tx.$queryRaw<ConfigRow[]>`
      SELECT channel, sender_name, reply_to_enc FROM app.notification_channel_configs
       WHERE tenant_id = app.current_tenant()`;
    for (const c of configs) prepared.configs.set(c.channel, c);

    const pushUsers = [
      ...new Set(rows.filter((r) => r.channel === 'PUSH_WEB').map((r) => r.recipient_user_id)),
    ];
    if (pushUsers.length > 0) {
      const subs = await tx.$queryRaw<SubRow[]>`
        SELECT id, user_account_id, endpoint_enc, keys_enc FROM app.push_subscriptions
         WHERE tenant_id = app.current_tenant() AND revoked_at IS NULL
           AND user_account_id = ANY(${pushUsers}::uuid[])`;
      for (const s of subs) {
        const list = prepared.subs.get(s.user_account_id) ?? [];
        list.push(s);
        prepared.subs.set(s.user_account_id, list);
      }
    }
    return prepared;
  }

  // ---- per-row work, no transaction open --------------------------------------------------------------
  private async process(
    tenantId: string,
    row: ClaimedRow,
    prep: Prepared,
    mode: string | null,
    throttled: Set<Channel>,
    goneSubs: string[],
  ): Promise<RowResult> {
    const base = { id: row.id, row } as const;
    const decision = notifyDecision(mode, row.category, row.critical);
    if (!decision.allow) return { ...base, kind: 'SUPPRESSED', reason: decision.reason };

    if (row.channel === 'IN_APP')
      return { ...base, kind: 'SENT', provider: 'in-app', messageId: null };

    // Render (needs the decrypted variables); failures are per-message.
    let rendered: { subject: string | null; body: string };
    try {
      const ov = prep.overrides.get(ovKey(row.template_key, row.channel, row.locale));
      const ref = prep.refs.get(
        tplKey(row.template_key, row.template_version, row.channel, row.locale),
      );
      if (!ref) return { ...base, kind: 'PERMANENT', reason: 'TEMPLATE_NOT_FOUND' };
      let variables: Record<string, unknown>;
      try {
        const plain = await this.deps.crypto.decryptVariables(tenantId, row.variables_enc);
        variables = JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>;
      } catch (e) {
        if (e instanceof SyntaxError)
          return { ...base, kind: 'PERMANENT', reason: 'VARIABLES_INVALID' };
        return { ...base, kind: 'TRANSIENT', reason: 'DECRYPT_UNAVAILABLE' };
      }
      rendered = renderTemplate(
        {
          channel: row.channel,
          subject: ov ? ov.subject : ref.subject,
          body: ov ? ov.body : ref.body,
          variables: ref.variables,
        },
        variables,
      );
    } catch (e) {
      if (e instanceof TemplateError)
        return { ...base, kind: 'PERMANENT', reason: `TEMPLATE_${e.reason}` };
      throw e;
    }

    if (throttled.has(row.channel)) return { ...base, kind: 'THROTTLED' };
    if (!(await this.deps.rateLimiter.tryAcquire(tenantId, row.channel))) {
      throttled.add(row.channel);
      return { ...base, kind: 'THROTTLED' };
    }

    const idem = `${tenantId}:${row.id}`;
    let outcome: SendOutcome;
    if (row.channel === 'EMAIL') {
      const to = await this.deps.recipients.emailOf(tenantId, row.recipient_user_id);
      if (to === null) return { ...base, kind: 'PERMANENT', reason: 'NO_ADDRESS' };
      const cfg = prep.configs.get('EMAIL');
      let replyTo: string | null = null;
      if (cfg?.reply_to_enc) {
        try {
          replyTo = new TextDecoder().decode(
            await this.deps.crypto.decryptField(tenantId, 'REPLY_TO', cfg.reply_to_enc),
          );
        } catch {
          return { ...base, kind: 'TRANSIENT', reason: 'DECRYPT_UNAVAILABLE' };
        }
      }
      outcome = await this.deps.email.send({
        to,
        subject: rendered.subject ?? '',
        html: rendered.body,
        fromName: cfg?.sender_name ?? null,
        replyTo,
        idempotencyKey: idem,
      });
    } else {
      const subs = prep.subs.get(row.recipient_user_id) ?? [];
      if (subs.length === 0) return { ...base, kind: 'SUPPRESSED', reason: 'NO_SUBSCRIPTION' };
      const payload = JSON.stringify({
        title: rendered.subject ?? '',
        body: rendered.body,
        notificationId: row.id,
      });
      const outcomes: SendOutcome[] = [];
      for (const s of subs) {
        let target: PushTarget;
        try {
          const endpoint = new TextDecoder().decode(
            await this.deps.crypto.decryptField(tenantId, 'PUSH_ENDPOINT', s.endpoint_enc),
          );
          const keys = JSON.parse(
            new TextDecoder().decode(
              await this.deps.crypto.decryptField(tenantId, 'PUSH_KEYS', s.keys_enc),
            ),
          ) as { p256dh: string; auth: string };
          target = { endpoint, keys };
        } catch {
          outcomes.push({ kind: 'TRANSIENT', reason: 'DECRYPT_UNAVAILABLE' });
          continue;
        }
        const o = await this.deps.push.send(target, payload, {
          idempotencyKey: `${idem}:${s.id}`,
          urgent: row.critical,
        });
        if (o.kind === 'PERMANENT' && o.endpointGone) goneSubs.push(s.id);
        outcomes.push(o);
      }
      outcome =
        outcomes.find((o) => o.kind === 'SENT') ??
        outcomes.find((o) => o.kind === 'TRANSIENT') ??
        outcomes[0]!;
    }
    switch (outcome.kind) {
      case 'SENT':
        return { ...base, kind: 'SENT', provider: outcome.provider, messageId: outcome.messageId };
      case 'PERMANENT':
        return { ...base, kind: 'PERMANENT', reason: outcome.reason };
      case 'TRANSIENT':
        return {
          ...base,
          kind: 'TRANSIENT',
          reason: outcome.reason,
          ...(outcome.retryAfterSeconds === undefined
            ? {}
            : { retryAfterSeconds: outcome.retryAfterSeconds }),
        };
    }
  }

  // ---- persist (TenantTx #2) ---------------------------------------------------------------------------
  private async persist(
    tx: Parameters<Parameters<NotificationTenantTx>[1]>[0],
    results: RowResult[],
    goneSubs: string[],
    summary: DispatchSummary,
    tenantId: string,
  ): Promise<void> {
    const note = (r: RowResult, outcome: DispatchObservation['outcome'], reason?: string) =>
      this.deps.observe?.({
        tenantId,
        notificationId: r.id,
        channel: r.row.channel,
        outcome,
        ...(reason === undefined ? {} : { reason }),
      });
    for (const r of results) {
      switch (r.kind) {
        case 'SENT':
          await tx.$executeRaw`
            UPDATE app.notifications
               SET status = 'SENT', sent_at = now(), provider = ${r.provider},
                   provider_message_id = ${r.messageId}, last_error = NULL, next_attempt_at = NULL
             WHERE tenant_id = app.current_tenant() AND id = ${r.id}::uuid AND status = 'SENDING'`;
          summary.sent++;
          note(r, 'SENT');
          break;
        case 'SUPPRESSED':
          await tx.$executeRaw`
            UPDATE app.notifications
               SET status = 'SUPPRESSED', suppress_reason = ${r.reason}, next_attempt_at = NULL
             WHERE tenant_id = app.current_tenant() AND id = ${r.id}::uuid AND status = 'SENDING'`;
          summary.suppressed++;
          note(r, 'SUPPRESSED', r.reason);
          break;
        case 'PERMANENT':
          await this.fail(tx, r.id, r.reason);
          summary.failed++;
          note(r, 'FAILED', r.reason);
          break;
        case 'TRANSIENT':
          if (r.row.attempts >= MAX_ATTEMPTS) {
            await this.fail(tx, r.id, `${r.reason} (after ${MAX_ATTEMPTS} attempts)`);
            summary.failed++;
            note(r, 'FAILED', r.reason);
          } else {
            const ms = backoffMs(r.row.attempts, this.random, r.retryAfterSeconds);
            await tx.$executeRaw`
              UPDATE app.notifications
                 SET status = 'RETRY_WAIT', last_error = ${clip(r.reason)},
                     next_attempt_at = now() + (${ms}::float8 * interval '1 millisecond')
               WHERE tenant_id = app.current_tenant() AND id = ${r.id}::uuid AND status = 'SENDING'`;
            summary.retryWait++;
            note(r, 'RETRY_WAIT', r.reason);
          }
          break;
        case 'THROTTLED':
          await tx.$executeRaw`
            UPDATE app.notifications
               SET status = 'QUEUED', attempts = GREATEST(attempts - 1, 0),
                   next_attempt_at = now() + (${THROTTLE_SECONDS}::int * interval '1 second')
             WHERE tenant_id = app.current_tenant() AND id = ${r.id}::uuid AND status = 'SENDING'`;
          summary.throttled++;
          note(r, 'THROTTLED');
          break;
      }
    }
    if (goneSubs.length > 0)
      await tx.$executeRaw`
        UPDATE app.push_subscriptions SET revoked_at = now()
         WHERE tenant_id = app.current_tenant() AND id = ANY(${goneSubs}::uuid[]) AND revoked_at IS NULL`;
  }

  private async fail(
    tx: Parameters<Parameters<NotificationTenantTx>[1]>[0],
    id: string,
    reason: string,
  ): Promise<void> {
    await tx.$executeRaw`
      UPDATE app.notifications
         SET status = 'FAILED', last_error = ${clip(reason)}, next_attempt_at = NULL
       WHERE tenant_id = app.current_tenant() AND id = ${id}::uuid AND status = 'SENDING'`;
  }
}
