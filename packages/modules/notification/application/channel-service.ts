// API-043 service layer (R0 LLD §11.2, §5.4.11): channel enablement (admin, `notification.channel.write`)
// and Web Push subscriptions (self). Permission checks are the controller's (wave 2); push operations are
// scoped to the `userAccountId` the controller passes (the caller's own account). Channel config changes
// are audited; push subscriptions are not (§11.2 Audit).
//
// [DERIVED, CONF-IMPL-R0-S11-03] the LLD says "https endpoint; allowlisted push services" without naming
// the services. Default allowlist = the public Web Push services of the major browsers (FCM, Mozilla
// autopush, WNS, Apple); configurable through `allowedPushHosts` (a host matches itself or any subdomain).
import { createHash } from 'node:crypto';

import { ProblemError, uuidv7, type TenantContext } from '@ems/kernel';

import type { Channel } from '../domain/template-renderer.js';
import { CHANNELS } from './notification-facade.js';
import type {
  NotificationAudit,
  NotificationCrypto,
  NotificationTenantTx,
} from '../ports/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}$/;
const B64URL = /^[A-Za-z0-9_-]{16,200}={0,2}$/;

export const DEFAULT_PUSH_HOSTS: readonly string[] = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'notify.windows.com',
  'push.apple.com',
];

export interface ChannelConfigDto {
  channel: Channel;
  enabled: boolean;
  senderName: string | null;
  replyTo: string | null;
  /** 0 = no row yet (defaults: enabled, DB-043). */
  version: number;
}

export interface ChannelConfigInput {
  channel: string;
  enabled: boolean;
  senderName?: string | null;
  replyTo?: string | null;
  expectedVersion?: number;
}

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

interface ConfigRow {
  channel: Channel;
  enabled: boolean;
  sender_name: string | null;
  reply_to_enc: Uint8Array | null;
  version: number;
}

function invalid(detail: string): ProblemError {
  return new ProblemError('VALIDATION_FAILED', { detail });
}

export class NotificationChannelService {
  private readonly hosts: readonly string[];
  constructor(
    private readonly deps: {
      tenantTx: NotificationTenantTx;
      audit: NotificationAudit;
      crypto: NotificationCrypto;
      allowedPushHosts?: readonly string[];
      newId?: () => string;
    },
  ) {
    this.hosts = deps.allowedPushHosts ?? DEFAULT_PUSH_HOSTS;
  }

  /** API-043 GET channel-config: one entry per channel (defaults for channels without a row). */
  async listConfigs(ctx: TenantContext): Promise<ChannelConfigDto[]> {
    const rows = await this.deps.tenantTx(
      ctx,
      async (tx) =>
        await tx.$queryRaw<ConfigRow[]>`
          SELECT channel, enabled, sender_name, reply_to_enc, version
            FROM app.notification_channel_configs WHERE tenant_id = app.current_tenant()`,
    );
    const byChannel = new Map(rows.map((r) => [r.channel, r]));
    const out: ChannelConfigDto[] = [];
    for (const channel of CHANNELS)
      out.push(await this.toDto(ctx.tenantId, channel, byChannel.get(channel)));
    return out;
  }

  /** API-043 PUT channel-config. */
  async putConfig(ctx: TenantContext, input: ChannelConfigInput): Promise<ChannelConfigDto> {
    if (!(CHANNELS as readonly string[]).includes(input.channel)) throw invalid('unknown channel');
    const channel = input.channel as Channel;
    if (typeof input.enabled !== 'boolean') throw invalid('enabled must be a boolean');
    const senderName = input.senderName ?? null;
    const replyTo = input.replyTo ?? null;
    if (senderName !== null && (typeof senderName !== 'string' || senderName.length > 200))
      throw invalid('senderName must be at most 200 characters');
    if (
      replyTo !== null &&
      (typeof replyTo !== 'string' || replyTo.length > 254 || !EMAIL.test(replyTo))
    )
      throw invalid('replyTo must be an e-mail address');
    if (channel !== 'EMAIL' && (senderName !== null || replyTo !== null))
      throw invalid('senderName and replyTo apply to the EMAIL channel only');

    // Encrypt before the transaction (external I/O never runs inside a TenantTx).
    const replyToEnc =
      replyTo === null
        ? null
        : Buffer.from(
            await this.deps.crypto.encryptField(
              ctx.tenantId,
              'REPLY_TO',
              new TextEncoder().encode(replyTo),
            ),
          );
    const saved = await this.deps.tenantTx(ctx, async (tx) => {
      const existing = (
        await tx.$queryRaw<ConfigRow[]>`
          SELECT channel, enabled, sender_name, reply_to_enc, version
            FROM app.notification_channel_configs
           WHERE tenant_id = app.current_tenant() AND channel = ${channel} FOR UPDATE`
      )[0];
      if (
        existing &&
        input.expectedVersion !== undefined &&
        input.expectedVersion !== existing.version
      )
        throw new ProblemError('CONFLICT_VERSION_MISMATCH');
      const row = (
        await tx.$queryRaw<ConfigRow[]>`
          INSERT INTO app.notification_channel_configs AS c
                 (tenant_id, channel, enabled, sender_name, reply_to_enc)
          VALUES (app.current_tenant(), ${channel}, ${input.enabled}, ${senderName}, ${replyToEnc})
          ON CONFLICT (tenant_id, channel) DO UPDATE
             SET enabled = EXCLUDED.enabled, sender_name = EXCLUDED.sender_name,
                 reply_to_enc = EXCLUDED.reply_to_enc, version = c.version + 1, updated_at = now()
          RETURNING channel, enabled, sender_name, reply_to_enc, version`
      )[0]!;
      await this.deps.audit.record(tx, ctx, {
        action: 'notification.channel_config.update',
        resourceType: 'notification_channel_config',
        resourceId: channel,
        before: existing
          ? {
              enabled: existing.enabled,
              senderName: existing.sender_name,
              version: existing.version,
            }
          : { enabled: true, senderName: null, version: 0 },
        // The reply-to address is Class A: audit carries a presence flag, never the value.
        after: {
          enabled: row.enabled,
          senderName: row.sender_name,
          hasReplyTo: row.reply_to_enc !== null,
          version: row.version,
        },
        sourceChannel: 'API',
      });
      return row;
    });
    return {
      channel,
      enabled: saved.enabled,
      senderName: saved.sender_name,
      replyTo,
      version: saved.version,
    };
  }

  /** API-043 POST push-subscriptions (self). Idempotent per endpoint: re-subscribing re-activates it. */
  async subscribePush(
    ctx: TenantContext,
    userAccountId: string,
    input: PushSubscriptionInput,
  ): Promise<{ id: string; createdAt: string }> {
    if (!UUID.test(userAccountId)) throw invalid('an authenticated user is required');
    const endpoint = this.checkEndpoint(input?.endpoint);
    const keys = input?.keys;
    if (
      !keys ||
      typeof keys.p256dh !== 'string' ||
      typeof keys.auth !== 'string' ||
      !B64URL.test(keys.p256dh) ||
      !B64URL.test(keys.auth)
    )
      throw invalid('keys.p256dh and keys.auth must be base64url strings');

    const enc = new TextEncoder();
    const endpointEnc = Buffer.from(
      await this.deps.crypto.encryptField(ctx.tenantId, 'PUSH_ENDPOINT', enc.encode(endpoint)),
    );
    const keysEnc = Buffer.from(
      await this.deps.crypto.encryptField(
        ctx.tenantId,
        'PUSH_KEYS',
        enc.encode(JSON.stringify({ p256dh: keys.p256dh, auth: keys.auth })),
      ),
    );
    const sha = createHash('sha256').update(endpoint).digest();
    const id = (this.deps.newId ?? uuidv7)();
    const row = (
      await this.deps.tenantTx(
        ctx,
        async (tx) =>
          await tx.$queryRaw<{ id: string; created_at: Date }[]>`
            INSERT INTO app.push_subscriptions
                   (tenant_id, id, user_account_id, endpoint_enc, endpoint_sha256, keys_enc)
            VALUES (app.current_tenant(), ${id}::uuid, ${userAccountId}::uuid, ${endpointEnc}, ${sha},
                    ${keysEnc})
            ON CONFLICT (tenant_id, endpoint_sha256) DO UPDATE
               SET user_account_id = EXCLUDED.user_account_id, endpoint_enc = EXCLUDED.endpoint_enc,
                   keys_enc = EXCLUDED.keys_enc, revoked_at = NULL
            RETURNING id, created_at`,
      )
    )[0]!;
    return { id: row.id, createdAt: row.created_at.toISOString() };
  }

  /** API-043 DELETE push-subscriptions/{id} (self): revokes; unknown or foreign id is 404. */
  async unsubscribePush(ctx: TenantContext, userAccountId: string, id: string): Promise<void> {
    if (!UUID.test(userAccountId) || !UUID.test(id)) throw new ProblemError('NOT_FOUND_RESOURCE');
    const n = await this.deps.tenantTx(
      ctx,
      async (tx) =>
        await tx.$executeRaw`
          UPDATE app.push_subscriptions SET revoked_at = coalesce(revoked_at, now())
           WHERE tenant_id = app.current_tenant() AND id = ${id}::uuid
             AND user_account_id = ${userAccountId}::uuid`,
    );
    if (n === 0) throw new ProblemError('NOT_FOUND_RESOURCE');
  }

  private checkEndpoint(raw: unknown): string {
    if (typeof raw !== 'string' || raw.length > 2048) throw invalid('endpoint must be a URL');
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      throw invalid('endpoint must be a URL');
    }
    if (u.protocol !== 'https:' || u.username !== '' || u.password !== '')
      throw invalid('endpoint must be an https URL without credentials');
    const host = u.hostname.toLowerCase();
    if (!this.hosts.some((h) => host === h || host.endsWith(`.${h}`)))
      throw invalid('endpoint host is not an allowed push service');
    return u.toString();
  }

  private async toDto(
    tenantId: string,
    channel: Channel,
    row: ConfigRow | undefined,
  ): Promise<ChannelConfigDto> {
    if (!row) return { channel, enabled: true, senderName: null, replyTo: null, version: 0 };
    const replyTo = row.reply_to_enc
      ? new TextDecoder().decode(
          await this.deps.crypto.decryptField(tenantId, 'REPLY_TO', row.reply_to_enc),
        )
      : null;
    return {
      channel,
      enabled: row.enabled,
      senderName: row.sender_name,
      replyTo,
      version: row.version,
    };
  }
}
