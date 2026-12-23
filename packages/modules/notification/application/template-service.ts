// API-042 service layer (R0 LLD §11.2, §5.4.11): effective templates, tenant override, preview.
// Permissions (`notification.template.read` / `.write`) are enforced by the controller (wave 2,
// `@RequirePermission`); this class assumes an authorized, tenant-scoped `ctx`.
// Override writes are audited (§11.2 "template override changes and channel config changes audited").
import { ProblemError, type TenantContext } from '@ems/kernel';

import { CHANNELS } from './notification-facade.js';
import {
  LOCALES,
  MAX_BODY_LENGTH,
  TemplateError,
  renderTemplate,
  validateTemplate,
  type Channel,
} from '../domain/template-renderer.js';
import type { NotificationAudit, NotificationTenantTx } from '../ports/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface RefRow {
  key: string;
  channel: Channel;
  locale: string;
  version: number;
  subject: string | null;
  body: string;
  category: string;
  critical: boolean;
  variables: string[];
}
interface OverrideRow {
  template_key: string;
  channel: Channel;
  locale: string;
  subject: string | null;
  body: string;
  based_on_version: number;
  status: 'ACTIVE' | 'DISABLED';
  updated_by: string;
  updated_at: Date;
  version: number;
}

export interface TemplateDto {
  key: string;
  channel: Channel;
  locale: string;
  version: number;
  category: string;
  critical: boolean;
  variables: string[];
  default: { subject: string | null; body: string };
  override: null | {
    subject: string | null;
    body: string;
    basedOnVersion: number;
    status: 'ACTIVE' | 'DISABLED';
    version: number;
    updatedBy: string;
    updatedAt: string;
  };
  effective: { source: 'DEFAULT' | 'OVERRIDE'; subject: string | null; body: string };
}

export interface OverrideInput {
  key: string;
  channel: string;
  locale: string;
  subject?: string | null;
  body: string;
  /** Optional optimistic-concurrency guard on the existing override's `version`. */
  expectedVersion?: number;
}

export interface PreviewInput {
  key: string;
  channel: string;
  locale: string;
  /** Draft content; omitted fields fall back to the effective template. */
  subject?: string | null;
  body?: string;
  variables: Record<string, unknown>;
}

function invalid(detail: string): ProblemError {
  return new ProblemError('VALIDATION_FAILED', { detail });
}

function toDto(ref: RefRow, ov: OverrideRow | undefined): TemplateDto {
  const active = ov !== undefined && ov.status === 'ACTIVE';
  return {
    key: ref.key,
    channel: ref.channel,
    locale: ref.locale,
    version: ref.version,
    category: ref.category,
    critical: ref.critical,
    variables: ref.variables,
    default: { subject: ref.subject, body: ref.body },
    override: ov
      ? {
          subject: ov.subject,
          body: ov.body,
          basedOnVersion: ov.based_on_version,
          status: ov.status,
          version: ov.version,
          updatedBy: ov.updated_by,
          updatedAt: ov.updated_at.toISOString(),
        }
      : null,
    effective: active
      ? { source: 'OVERRIDE', subject: ov.subject, body: ov.body }
      : { source: 'DEFAULT', subject: ref.subject, body: ref.body },
  };
}

export class NotificationTemplateService {
  constructor(
    private readonly deps: { tenantTx: NotificationTenantTx; audit: NotificationAudit },
  ) {}

  /** API-042 GET: every (key, channel, locale) at its newest ref version, with the tenant override. */
  async list(ctx: TenantContext): Promise<TemplateDto[]> {
    return this.deps.tenantTx(ctx, async (tx) => {
      const refs = await tx.$queryRaw<RefRow[]>`
        SELECT DISTINCT ON (key, channel, locale) key, channel, locale, version, subject, body, category,
               critical, variables
          FROM ref.notification_templates ORDER BY key, channel, locale, version DESC`;
      const ovs = await tx.$queryRaw<OverrideRow[]>`
        SELECT template_key, channel, locale, subject, body, based_on_version, status, updated_by,
               updated_at, version
          FROM app.notification_template_overrides WHERE tenant_id = app.current_tenant()`;
      const byKey = new Map(ovs.map((o) => [`${o.template_key}|${o.channel}|${o.locale}`, o]));
      return refs.map((r) => toDto(r, byKey.get(`${r.key}|${r.channel}|${r.locale}`)));
    });
  }

  /** API-042 PUT `/{key}/overrides/{channel}/{locale}`. */
  async putOverride(ctx: TenantContext, input: OverrideInput): Promise<TemplateDto> {
    const { channel, locale } = this.checkTarget(input.key, input.channel, input.locale);
    if (typeof input.body !== 'string' || input.body === '') throw invalid('body is required');
    if (input.body.length > MAX_BODY_LENGTH)
      throw invalid(`body exceeds ${MAX_BODY_LENGTH} characters`);
    if (input.subject !== undefined && input.subject !== null && typeof input.subject !== 'string')
      throw invalid('subject must be a string');
    if (!UUID.test(ctx.actor.id)) throw invalid('an authenticated user is required');
    const subject = input.subject ?? null;

    return this.deps.tenantTx(ctx, async (tx) => {
      const ref = await this.newestRef(tx, input.key, channel, locale);
      try {
        validateTemplate({ channel, subject, body: input.body, variables: ref.variables });
      } catch (e) {
        if (e instanceof TemplateError) throw invalid(e.message);
        throw e;
      }
      const existing = (
        await tx.$queryRaw<OverrideRow[]>`
          SELECT template_key, channel, locale, subject, body, based_on_version, status, updated_by,
                 updated_at, version
            FROM app.notification_template_overrides
           WHERE tenant_id = app.current_tenant() AND template_key = ${input.key}
             AND channel = ${channel} AND locale = ${locale} FOR UPDATE`
      )[0];
      if (
        existing &&
        input.expectedVersion !== undefined &&
        input.expectedVersion !== existing.version
      )
        throw new ProblemError('CONFLICT_VERSION_MISMATCH');
      const saved = (
        await tx.$queryRaw<OverrideRow[]>`
          INSERT INTO app.notification_template_overrides AS o
                 (tenant_id, template_key, channel, locale, subject, body, based_on_version, status,
                  updated_by)
          VALUES (app.current_tenant(), ${input.key}, ${channel}, ${locale}, ${subject}, ${input.body},
                  ${ref.version}, 'ACTIVE', ${ctx.actor.id}::uuid)
          ON CONFLICT (tenant_id, template_key, channel, locale) DO UPDATE
             SET subject = EXCLUDED.subject, body = EXCLUDED.body,
                 based_on_version = EXCLUDED.based_on_version, status = 'ACTIVE',
                 updated_by = EXCLUDED.updated_by, updated_at = now(), version = o.version + 1
          RETURNING template_key, channel, locale, subject, body, based_on_version, status, updated_by,
                    updated_at, version`
      )[0]!;
      await this.deps.audit.record(tx, ctx, {
        action: 'notification.template_override.upsert',
        resourceType: 'notification_template_override',
        resourceId: `${input.key}/${channel}/${locale}`,
        ...(existing
          ? {
              before: {
                subject: existing.subject,
                body: existing.body,
                basedOnVersion: existing.based_on_version,
                status: existing.status,
                version: existing.version,
              },
            }
          : {}),
        after: {
          subject: saved.subject,
          body: saved.body,
          basedOnVersion: saved.based_on_version,
          status: saved.status,
          version: saved.version,
        },
        sourceChannel: 'API',
      });
      return toDto(ref, saved);
    });
  }

  /** API-042 POST `/preview`: renders a draft (or the effective template) with the given variables. */
  async preview(
    ctx: TenantContext,
    input: PreviewInput,
  ): Promise<{ subject: string | null; body: string }> {
    const { channel, locale } = this.checkTarget(input.key, input.channel, input.locale);
    if (
      typeof input.variables !== 'object' ||
      input.variables === null ||
      Array.isArray(input.variables)
    )
      throw invalid('variables must be an object');
    if (
      input.body !== undefined &&
      (typeof input.body !== 'string' || input.body.length > MAX_BODY_LENGTH)
    )
      throw invalid('body must be a string of at most 20 000 characters');
    const { ref, ov } = await this.deps.tenantTx(ctx, async (tx) => {
      const r = await this.newestRef(tx, input.key, channel, locale);
      const o = (
        await tx.$queryRaw<{ subject: string | null; body: string }[]>`
          SELECT subject, body FROM app.notification_template_overrides
           WHERE tenant_id = app.current_tenant() AND template_key = ${input.key}
             AND channel = ${channel} AND locale = ${locale} AND status = 'ACTIVE'`
      )[0];
      return { ref: r, ov: o };
    });
    const subject = input.subject !== undefined ? input.subject : ov ? ov.subject : ref.subject;
    const body = input.body !== undefined ? input.body : ov ? ov.body : ref.body;
    try {
      return renderTemplate({ channel, subject, body, variables: ref.variables }, input.variables);
    } catch (e) {
      if (e instanceof TemplateError) throw invalid(e.message);
      throw e;
    }
  }

  private checkTarget(
    key: string,
    channel: string,
    locale: string,
  ): { channel: Channel; locale: string } {
    if (typeof key !== 'string' || key === '' || key.length > 200)
      throw invalid('invalid template key');
    if (!(CHANNELS as readonly string[]).includes(channel)) throw invalid('unknown channel');
    if (!(LOCALES as readonly string[]).includes(locale)) throw invalid('unknown locale');
    return { channel: channel as Channel, locale };
  }

  private async newestRef(
    tx: Parameters<Parameters<NotificationTenantTx>[1]>[0],
    key: string,
    channel: Channel,
    locale: string,
  ): Promise<RefRow> {
    const ref = (
      await tx.$queryRaw<RefRow[]>`
        SELECT key, channel, locale, version, subject, body, category, critical, variables
          FROM ref.notification_templates
         WHERE key = ${key} AND channel = ${channel} AND locale = ${locale}
         ORDER BY version DESC LIMIT 1`
    )[0];
    if (!ref) throw new ProblemError('NOT_FOUND_RESOURCE');
    return ref;
  }
}
