// Shared runtime of the org services: dependencies, audit/outbox helpers, DB error mapping, paging.
import { ProblemError, sqlStateOf, uuidv7, type TenantContext } from '@ems/kernel';

import type { Page, PageRequest } from '../domain/model.js';
import { Violations, invariant, isUuid } from '../domain/validation.js';
import type {
  OrgAddressCipher,
  OrgAuditPort,
  OrgCustomFieldEntity,
  OrgCustomFieldValidator,
  OrgOutboxPort,
  OrgSourceChannel,
  OrgTenantTx,
  OrgTx,
} from '../ports/index.js';

export interface OrgDeps {
  readonly tenantTx: OrgTenantTx;
  readonly audit: OrgAuditPort;
  readonly outbox: OrgOutboxPort;
  /** Required for locations that carry an address. */
  readonly addressCipher?: OrgAddressCipher;
  /** Custom-field registry (P7). Absent = custom fields are stored as given after the size check. */
  readonly customFieldValidator?: OrgCustomFieldValidator;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const DEFAULT_TENANT_TIME_ZONE = 'Asia/Kolkata';

export class OrgRuntime {
  constructor(readonly deps: OrgDeps) {}

  newId(): string {
    return (this.deps.newId ?? uuidv7)();
  }

  /** Today's calendar date in the default tenant zone (CONF-IMPL candidate: tenant zone is not modelled in R0). */
  today(): string {
    const now = (this.deps.now ?? (() => new Date()))();
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: DEFAULT_TENANT_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  }

  channel(ctx: TenantContext): OrgSourceChannel {
    if (ctx.actor.type === 'SCIM') return 'SCIM';
    if (ctx.actor.type === 'WEBHOOK' || ctx.source === 'WEBHOOK_MAPPING') return 'WEBHOOK';
    if (ctx.source === 'ENVELOPE' || ctx.source === 'SCHEDULER') return 'WORKER';
    return 'API';
  }

  /** Read-write transaction (primary) with DB constraint violations mapped to Problem errors. */
  async write<T>(ctx: TenantContext, fn: (tx: OrgTx) => Promise<T>): Promise<T> {
    try {
      return await this.deps.tenantTx(ctx, fn);
    } catch (e) {
      throw this.mapDbError(e);
    }
  }

  async read<T>(ctx: TenantContext, fn: (tx: OrgTx) => Promise<T>): Promise<T> {
    return this.deps.tenantTx(ctx, fn, { readOnly: true });
  }

  mapDbError(e: unknown): unknown {
    if (e instanceof ProblemError) return e;
    switch (sqlStateOf(e)) {
      case '23505':
        return new ProblemError('CONFLICT_DUPLICATE', { cause: e });
      case '23503':
        return new ProblemError('NOT_FOUND_RESOURCE', {
          detail: 'A referenced resource was not found',
          cause: e,
        });
      case '23P01':
        return Object.assign(invariant('parent periods must not overlap'), { cause: e });
      case '23514':
        return new ProblemError('VALIDATION_FAILED', {
          errors: [{ path: '', code: 'check_violation', message: 'a value violates a constraint' }],
          cause: e,
        });
      default:
        return e;
    }
  }

  async audit(
    tx: OrgTx,
    ctx: TenantContext,
    action: string,
    resourceType: string,
    resourceId: string,
    before: unknown,
    after: unknown,
  ): Promise<void> {
    await this.deps.audit.record(tx, ctx, {
      action,
      resourceType,
      resourceId,
      ...(before === undefined ? {} : { before }),
      ...(after === undefined ? {} : { after }),
      sourceChannel: this.channel(ctx),
    });
  }

  async emit(
    tx: OrgTx,
    ctx: TenantContext,
    aggregateType: string,
    aggregateId: string,
    eventType: string,
    payload: unknown,
  ): Promise<void> {
    await this.deps.outbox.append(
      tx,
      { tenantId: ctx.tenantId, correlationId: ctx.correlationId },
      { aggregateType, aggregateId, eventType, eventVersion: 1, payload },
    );
  }

  async validateCustomFields(
    ctx: TenantContext,
    entity: OrgCustomFieldEntity,
    fields: Readonly<Record<string, unknown>> | undefined,
  ): Promise<void> {
    if (fields === undefined || !this.deps.customFieldValidator) return;
    await this.deps.customFieldValidator.validate(ctx, entity, fields);
  }

  /** Keyset paging by id (uuidv7 = creation order). Returns `{limit, cursor}` normalised or throws 422. */
  page(req: PageRequest | undefined): { limit: number; cursor: string | null } {
    const v = new Violations();
    const limit = req?.limit ?? DEFAULT_LIMIT;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT)
      v.add('limit', 'invalid', `must be an integer 1..${String(MAX_LIMIT)}`);
    if (req?.cursor !== undefined && !isUuid(req.cursor))
      v.add('cursor', 'invalid', 'invalid cursor');
    v.throwIfAny();
    return { limit, cursor: req?.cursor ?? null };
  }

  toPage<T extends { id: string }>(rows: readonly T[], limit: number): Page<T> {
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return { items, nextCursor: rows.length > limit && last ? last.id : null };
  }
}

/** Audit state of a DTO: everything except the volatile timestamps (hashed, never stored). */
export function auditStateOf(dto: object): Record<string, unknown> {
  const state: Record<string, unknown> = { ...dto };
  delete state.createdAt;
  delete state.updatedAt;
  return state;
}

/** Compact the keys of `patch` whose value differs from `current` (event `fields[]`, audit). */
export function changedKeys(
  patch: Readonly<Record<string, unknown>>,
  current: Readonly<Record<string, unknown>>,
): string[] {
  return Object.keys(patch).filter(
    (k) => patch[k] !== undefined && JSON.stringify(patch[k]) !== JSON.stringify(current[k]),
  );
}
