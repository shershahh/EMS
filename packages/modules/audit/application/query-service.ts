// API-045 core — R0 LLD §5.4.5, API table row LLD-R0-API-045: tenant audit search over `app.audit_events`
// (RLS via the TenantTx), keyset cursor on `seq`, range <= 92 days, hashes as hex, client IP masked unless
// the caller holds `audit.event.read_ip` (the controller decides that and passes `includeIp`). The read itself
// is a sensitive read (`SR`): it is recorded through `AuditFacade.recordSensitiveRead` after the query.
import { ProblemError, type TenantContext } from '@ems/kernel';

import { CANONICAL_TS_SQL } from '../domain/canonical.js';
import type { AuditTenantTx, ClientIpReader } from '../ports/index.js';
import type { AuditFacade } from './audit-facade.js';

export const AUDIT_SEARCH_MAX_RANGE_DAYS = 92;
export const AUDIT_PAGE_DEFAULT = 50;
export const AUDIT_PAGE_MAX = 200;
export const AUDIT_IP_MASK = '***';
export const AUDIT_READ_ACTION = 'audit.event.read';

export interface AuditEventDto {
  readonly seq: number;
  readonly actor: { readonly type: string; readonly id: string };
  readonly action: string;
  readonly resource: { readonly type: string; readonly id: string };
  readonly beforeHash: string | null;
  readonly afterHash: string | null;
  readonly sensitiveRead: boolean;
  readonly fieldsRead: readonly string[] | null;
  readonly reason: string | null;
  readonly correlationId: string;
  readonly sourceChannel: string;
  /** `***` when the caller lacks `audit.event.read_ip`; null when the row carries no IP. */
  readonly clientIp: string | null;
  readonly userAgentSha256: string | null;
  readonly prevHash: string;
  readonly hash: string;
  readonly at: string;
}

export interface AuditEventPage {
  readonly items: readonly AuditEventDto[];
  readonly nextCursor: string | null;
}

export interface AuditSearchQuery {
  readonly resourceType?: string;
  readonly resourceId?: string;
  readonly actorId?: string;
  /** ISO-8601 instants; see `resolveRange`. */
  readonly from?: string;
  readonly to?: string;
  readonly cursor?: string;
  readonly limit?: number;
}

export interface AuditQueryDeps {
  readonly tenantTx: AuditTenantTx;
  readonly audit: AuditFacade;
  /** Required to show unmasked IPs; without it a `read_ip` holder still receives null. */
  readonly ipReader?: ClientIpReader;
  readonly now?: () => Date;
}

const bad = (path: string, message: string): ProblemError =>
  new ProblemError('VALIDATION_FAILED', { errors: [{ path, code: 'invalid', message }] });

const DAY_MS = 86_400_000;

function instant(name: string, v: string): Date {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw bad(name, `${name} must be an ISO-8601 instant`);
  return d;
}

/** [DERIVED] A missing `to` is now; a missing `from` is `to` minus 92 days; the span may not exceed 92 days. */
export function resolveRange(q: AuditSearchQuery, now: Date): { from: Date; to: Date } {
  const to = q.to !== undefined && q.to !== '' ? instant('to', q.to) : now;
  const from =
    q.from !== undefined && q.from !== ''
      ? instant('from', q.from)
      : new Date(to.getTime() - AUDIT_SEARCH_MAX_RANGE_DAYS * DAY_MS);
  if (from.getTime() >= to.getTime()) throw bad('from', 'from must be before to');
  if (to.getTime() - from.getTime() > AUDIT_SEARCH_MAX_RANGE_DAYS * DAY_MS)
    throw bad('to', `range must not exceed ${String(AUDIT_SEARCH_MAX_RANGE_DAYS)} days`);
  return { from, to };
}

export const encodeSeqCursor = (seq: number): string =>
  Buffer.from(String(seq), 'utf8').toString('base64url');

export function decodeSeqCursor(c: string | undefined): number | undefined {
  if (c === undefined || c === '') return undefined;
  const s = Buffer.from(c, 'base64url').toString('utf8');
  if (!/^[1-9]\d{0,15}$/.test(s)) throw bad('cursor', 'cursor is not valid');
  return Number(s);
}

interface Row {
  seq: string;
  actor_type: string;
  actor_id: string;
  action: string;
  resource_type: string;
  resource_id: string;
  before_hash: string | null;
  after_hash: string | null;
  sensitive_read: boolean;
  fields_read: string[] | null;
  reason: string | null;
  correlation_id: string;
  source_channel: string;
  client_ip_enc: string | null;
  user_agent_sha256: string | null;
  prev_hash: string;
  hash: string;
  at: string;
}

export class AuditQueryService {
  private readonly now: () => Date;
  constructor(private readonly deps: AuditQueryDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async search(
    ctx: TenantContext,
    q: AuditSearchQuery,
    opts: { readonly includeIp: boolean; readonly clientIp?: string; readonly userAgent?: string },
  ): Promise<AuditEventPage> {
    const { from, to } = resolveRange(q, this.now());
    const after = decodeSeqCursor(q.cursor) ?? 0;
    const limit = Math.min(Math.max(q.limit ?? AUDIT_PAGE_DEFAULT, 1), AUDIT_PAGE_MAX);
    const tenantId = ctx.tenantId;
    const rt = q.resourceType ?? null;
    const ri = q.resourceId ?? null;
    const ai = q.actorId ?? null;

    const rows = await this.deps.tenantTx(
      ctx,
      async (tx) => tx.$queryRaw<Row[]>`
        SELECT seq::text AS seq, actor_type, actor_id, action, resource_type, resource_id,
               encode(before_hash,'hex') AS before_hash, encode(after_hash,'hex') AS after_hash,
               sensitive_read, fields_read, reason, correlation_id, source_channel,
               encode(client_ip_enc,'hex') AS client_ip_enc,
               encode(user_agent_sha256,'hex') AS user_agent_sha256,
               encode(prev_hash,'hex') AS prev_hash, encode(hash,'hex') AS hash,
               to_char(at AT TIME ZONE 'UTC', ${CANONICAL_TS_SQL.slice(1, -1)}) AS at
          FROM app.audit_events
         WHERE tenant_id = ${tenantId}::uuid
           AND at >= ${from}::timestamptz AND at < ${to}::timestamptz
           AND seq > ${after}
           AND (${rt}::text IS NULL OR resource_type = ${rt})
           AND (${ri}::text IS NULL OR resource_id = ${ri})
           AND (${ai}::text IS NULL OR actor_id = ${ai})
         ORDER BY seq::bigint
         LIMIT ${limit + 1}`,
    );

    const page = rows.slice(0, limit);
    const items: AuditEventDto[] = [];
    for (const r of page) items.push(await this.toDto(tenantId, r, opts.includeIp));
    const last = page.at(-1);

    await this.deps.audit.recordSensitiveRead(ctx, {
      action: AUDIT_READ_ACTION,
      resourceType: 'audit_event',
      resourceId: 'search',
      fieldsRead: opts.includeIp ? ['audit_events', 'client_ip'] : ['audit_events'],
      sourceChannel: 'API',
      ...(opts.clientIp !== undefined ? { clientIp: opts.clientIp } : {}),
      ...(opts.userAgent !== undefined ? { userAgent: opts.userAgent } : {}),
    });

    return {
      items,
      nextCursor: rows.length > limit && last ? encodeSeqCursor(Number(last.seq)) : null,
    };
  }

  private async toDto(tenantId: string, r: Row, includeIp: boolean): Promise<AuditEventDto> {
    let clientIp: string | null = null;
    if (r.client_ip_enc !== null) {
      if (!includeIp) clientIp = AUDIT_IP_MASK;
      else if (this.deps.ipReader)
        clientIp = (
          await this.deps.ipReader.decrypt(tenantId, Buffer.from(r.client_ip_enc, 'hex'))
        ).toString('utf8');
    }
    return {
      seq: Number(r.seq),
      actor: { type: r.actor_type, id: r.actor_id },
      action: r.action,
      resource: { type: r.resource_type, id: r.resource_id },
      beforeHash: r.before_hash,
      afterHash: r.after_hash,
      sensitiveRead: r.sensitive_read,
      fieldsRead: r.fields_read,
      reason: r.reason,
      correlationId: r.correlation_id,
      sourceChannel: r.source_channel,
      clientIp,
      userAgentSha256: r.user_agent_sha256,
      prevHash: r.prev_hash,
      hash: r.hash,
      at: r.at,
    };
  }
}
