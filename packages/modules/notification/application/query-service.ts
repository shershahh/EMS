// API-044 service layer (R0 LLD §11.2, §5.4.11): delivery log (admin, `notification.log.read`) and the
// in-app feed (self). Admin rows never carry variables or rendered content ("variables never returned to
// admin"); the self feed renders the caller's own IN_APP rows. Permission checks are the controller's.
// Pagination: keyset on (created_at desc, id desc); the cursor is opaque (base64url JSON).
// [DERIVED, CONF-IMPL-R0-S11-04] page size default 50, max 200 (the LLD gives no value); `recipient=me`
// (feed) is limited to the IN_APP channel; an unreadable/forged cursor is VALIDATION_FAILED.
import { ProblemError, type TenantContext } from '@ems/kernel';

import { TemplateError, renderTemplate, type Channel } from '../domain/template-renderer.js';
import type { NotificationCrypto, NotificationTenantTx } from '../ports/index.js';
import { CHANNELS } from './notification-facade.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STATUSES = [
  'QUEUED',
  'SENDING',
  'RETRY_WAIT',
  'SENT',
  'DELIVERED',
  'BOUNCED',
  'FAILED',
  'SUPPRESSED',
] as const;
const CURSOR_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
export const DEFAULT_PAGE = 50;
export const MAX_PAGE = 200;

export type NotificationScope =
  { kind: 'ADMIN'; recipientUserId?: string } | { kind: 'SELF'; userAccountId: string };

export interface NotificationFilters {
  channel?: string;
  status?: string;
  cursor?: string;
  limit?: number;
}

export interface NotificationDto {
  id: string;
  recipientUserId: string;
  channel: Channel;
  templateKey: string;
  templateVersion: number;
  locale: string;
  category: string;
  critical: boolean;
  status: string;
  suppressReason: string | null;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  provider: string | null;
  readAt: string | null;
  createdAt: string;
  sentAt: string | null;
  /** Self feed only: the rendered notification. */
  rendered?: { subject: string | null; body: string };
}

export interface NotificationPage {
  items: NotificationDto[];
  nextCursor: string | null;
}

interface Row {
  id: string;
  recipient_user_id: string;
  channel: Channel;
  template_key: string;
  template_version: number;
  locale: string;
  category: string;
  critical: boolean;
  status: string;
  suppress_reason: string | null;
  attempts: number;
  next_attempt_at: Date | null;
  last_error: string | null;
  provider: string | null;
  read_at: Date | null;
  created_at: Date;
  sent_at: Date | null;
  created_cursor: string;
  variables_enc: Uint8Array | null;
}
interface Tpl {
  key: string;
  channel: Channel;
  locale: string;
  version: number;
  subject: string | null;
  body: string;
  variables: string[];
}

const invalid = (detail: string) => new ProblemError('VALIDATION_FAILED', { detail });
const iso = (d: Date | null) => (d === null ? null : d.toISOString());

export class NotificationQueryService {
  constructor(
    private readonly deps: { tenantTx: NotificationTenantTx; crypto: NotificationCrypto },
  ) {}

  async list(
    ctx: TenantContext,
    scope: NotificationScope,
    filters: NotificationFilters = {},
  ): Promise<NotificationPage> {
    const self = scope.kind === 'SELF';
    if (filters.channel !== undefined && !(CHANNELS as readonly string[]).includes(filters.channel))
      throw invalid('unknown channel');
    if (filters.status !== undefined && !(STATUSES as readonly string[]).includes(filters.status))
      throw invalid('unknown status');
    const limit = filters.limit ?? DEFAULT_PAGE;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE)
      throw invalid(`limit must be 1..${MAX_PAGE}`);
    let recipient: string | null = null;
    if (scope.kind === 'SELF') {
      if (!UUID.test(scope.userAccountId)) throw invalid('an authenticated user is required');
      recipient = scope.userAccountId;
    } else if (scope.recipientUserId !== undefined) {
      if (!UUID.test(scope.recipientUserId)) throw invalid('recipient must be a user id');
      recipient = scope.recipientUserId;
    }
    if (self && filters.channel !== undefined && filters.channel !== 'IN_APP')
      throw invalid('the in-app feed serves the IN_APP channel only');
    const channel = self ? 'IN_APP' : (filters.channel ?? null);
    const status = filters.status ?? null;
    let curTs: string | null = null;
    let curId: string | null = null;
    if (filters.cursor !== undefined) {
      try {
        const c = JSON.parse(Buffer.from(filters.cursor, 'base64url').toString('utf8')) as {
          t?: unknown;
          id?: unknown;
        };
        if (
          typeof c.t !== 'string' ||
          !CURSOR_TS.test(c.t) ||
          typeof c.id !== 'string' ||
          !UUID.test(c.id)
        )
          throw new Error('shape');
        curTs = c.t;
        curId = c.id;
      } catch {
        throw invalid('invalid cursor');
      }
    }

    const fetchVars = self;
    const { rows, tpls } = await this.deps.tenantTx(ctx, async (tx) => {
      const rs = await tx.$queryRaw<Row[]>`
        SELECT id, recipient_user_id, channel, template_key, template_version, locale, category, critical,
               status, suppress_reason, attempts, next_attempt_at, last_error, provider, read_at,
               created_at, sent_at,
               to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_cursor,
               CASE WHEN ${fetchVars}::boolean THEN variables_enc ELSE NULL END AS variables_enc
          FROM app.notifications
         WHERE tenant_id = app.current_tenant()
           AND (${recipient}::uuid IS NULL OR recipient_user_id = ${recipient}::uuid)
           AND (${channel}::text IS NULL OR channel = ${channel})
           AND (${status}::text IS NULL OR status = ${status})
           AND (${curTs}::text IS NULL
                OR (created_at, id) < (${curTs}::timestamptz, ${curId}::uuid))
         ORDER BY created_at DESC, id DESC
         LIMIT ${limit + 1}`;
      let t: Tpl[] = [];
      if (self && rs.length > 0) {
        const keys = [...new Set(rs.map((r) => r.template_key))];
        t = await tx.$queryRaw<Tpl[]>`
          SELECT r.key, r.channel, r.locale, r.version,
                 coalesce(o.subject, r.subject) AS subject,
                 coalesce(o.body, r.body) AS body, r.variables
            FROM ref.notification_templates r
            LEFT JOIN app.notification_template_overrides o
              ON o.tenant_id = app.current_tenant() AND o.template_key = r.key
             AND o.channel = r.channel AND o.locale = r.locale AND o.status = 'ACTIVE'
           WHERE r.key = ANY(${keys}::text[]) AND r.channel = 'IN_APP'`;
      }
      return { rows: rs, tpls: t };
    });

    const page = rows.slice(0, limit);
    const items: NotificationDto[] = [];
    for (const r of page) {
      const dto: NotificationDto = {
        id: r.id,
        recipientUserId: r.recipient_user_id,
        channel: r.channel,
        templateKey: r.template_key,
        templateVersion: r.template_version,
        locale: r.locale,
        category: r.category,
        critical: r.critical,
        status: r.status,
        suppressReason: r.suppress_reason,
        attempts: r.attempts,
        nextAttemptAt: iso(r.next_attempt_at),
        lastError: r.last_error,
        provider: r.provider,
        readAt: iso(r.read_at),
        createdAt: r.created_at.toISOString(),
        sentAt: iso(r.sent_at),
      };
      if (self && r.variables_enc) {
        // Rendering with the stored template version when still present, else the newest at the same
        // key/locale: a row whose template is gone renders nothing (the metadata is still returned).
        const tpl =
          tpls.find(
            (t) =>
              t.key === r.template_key && t.locale === r.locale && t.version === r.template_version,
          ) ?? tpls.find((t) => t.key === r.template_key && t.locale === r.locale);
        if (tpl) {
          try {
            const vars = JSON.parse(
              new TextDecoder().decode(
                await this.deps.crypto.decryptVariables(ctx.tenantId, r.variables_enc),
              ),
            ) as Record<string, unknown>;
            dto.rendered = renderTemplate(
              { channel: 'IN_APP', subject: tpl.subject, body: tpl.body, variables: tpl.variables },
              vars,
            );
          } catch (e) {
            if (!(e instanceof TemplateError || e instanceof SyntaxError)) throw e;
          }
        }
      }
      items.push(dto);
    }
    const last = rows.length > limit ? page[page.length - 1] : undefined;
    const nextCursor = last
      ? Buffer.from(JSON.stringify({ t: last.created_cursor, id: last.id })).toString('base64url')
      : null;
    return { items, nextCursor };
  }
}
