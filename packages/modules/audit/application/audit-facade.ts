// AuditFacade — R0 LLD §5.4.5 write path:
//   record(tx, ctx, entry)         INSERT into app.audit_pending inside the caller's TenantTx (no contention);
//   recordSensitiveRead(ctx, e)    its own short READ-WRITE TenantTx on the primary, never inside a
//                                  read-only / replica transaction (master prompt invariant 4).
// Rows are staged here and chained later (chainer, JOB-007): the business write and its audit row commit
// or roll back together, while chain order (`seq`) is assigned serially under the head lock.
// Audit rows carry ids and hashes only — never Class A/B values (CONF-R0-12): `before`/`after` are hashed
// with the AUDIT-B HMAC, `fieldsRead` holds field NAMES, the IP is encrypted under KEK-B.
import { createHash } from 'node:crypto';

import { uuidv7, type TenantContext } from '@ems/kernel';

import type { AuditTenantTx, AuditTx, ClientIpCipher, StateHasher } from '../ports/index.js';

const ACTION = /^[a-z_]+\.[a-z_]+\.[a-z_]+$/;
export const SOURCE_CHANNELS = ['WEB', 'API', 'SCIM', 'WEBHOOK', 'WORKER', 'CONSOLE'] as const;
export type SourceChannel = (typeof SOURCE_CHANNELS)[number];

export interface AuditEntry {
  /** `module.resource.verb`, e.g. `org.unit.move`. */
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string;
  /** State before / after the change; hashed (HMAC), never stored. Omit when not applicable. */
  readonly before?: unknown;
  readonly after?: unknown;
  /** Required for status transitions, admin overrides, deactivations, sensitive exports (§13.4). */
  readonly reason?: string;
  readonly sourceChannel: SourceChannel;
  readonly clientIp?: string;
  readonly userAgent?: string;
}

export interface SensitiveReadEntry extends Omit<AuditEntry, 'before' | 'after'> {
  /** Names of the unmasked Class A/B fields (or the file / report) read; never values. */
  readonly fieldsRead: readonly string[];
}

export type AuditErrorCode = 'INVALID_ENTRY' | 'MISSING_DEPENDENCY';

export class AuditError extends Error {
  constructor(
    readonly code: AuditErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AuditError';
  }
}

export interface AuditFacadeDeps {
  /** Needed only when entries carry `before` / `after`. */
  readonly stateHasher?: StateHasher;
  /** Needed only when entries carry `clientIp`. */
  readonly ipCipher?: ClientIpCipher;
  readonly tenantTx: AuditTenantTx;
  readonly newId?: () => string;
}

export class AuditFacade {
  private readonly newId: () => string;
  constructor(private readonly deps: AuditFacadeDeps) {
    this.newId = deps.newId ?? uuidv7;
  }

  async record(
    tx: AuditTx,
    ctx: TenantContext,
    entry: AuditEntry,
    sensitive?: readonly string[],
  ): Promise<string> {
    if (!ACTION.test(entry.action))
      throw new AuditError('INVALID_ENTRY', 'action must be module.resource.verb');
    if (!SOURCE_CHANNELS.includes(entry.sourceChannel))
      throw new AuditError('INVALID_ENTRY', 'unknown sourceChannel');
    if (entry.resourceType === '' || entry.resourceId === '')
      throw new AuditError('INVALID_ENTRY', 'resourceType and resourceId are required');
    if (entry.reason !== undefined && (entry.reason === '' || entry.reason.length > 1000))
      throw new AuditError('INVALID_ENTRY', 'reason must be 1..1000 characters');
    if (sensitive !== undefined && sensitive.length === 0)
      throw new AuditError('INVALID_ENTRY', 'a sensitive read must name at least one field');

    const tenantId = ctx.tenantId;
    const before = entry.before === undefined ? null : await this.hashState(tenantId, entry.before);
    const after = entry.after === undefined ? null : await this.hashState(tenantId, entry.after);
    let ipEnc: string | null = null;
    if (entry.clientIp !== undefined) {
      if (!this.deps.ipCipher)
        throw new AuditError(
          'MISSING_DEPENDENCY',
          'clientIp given but no ClientIpCipher configured',
        );
      ipEnc = (
        await this.deps.ipCipher.encrypt(tenantId, Buffer.from(entry.clientIp, 'utf8'))
      ).toString('hex');
    }
    const uaHash =
      entry.userAgent === undefined
        ? null
        : createHash('sha256').update(entry.userAgent, 'utf8').digest('hex');
    const id = this.newId();
    await tx.$executeRaw`
      INSERT INTO app.audit_pending
        (tenant_id, id, actor_type, actor_id, action, resource_type, resource_id, before_hash, after_hash,
         sensitive_read, fields_read, reason, correlation_id, source_channel, client_ip_enc, user_agent_sha256)
      VALUES (${tenantId}::uuid, ${id}::uuid, ${ctx.actor.type}, ${ctx.actor.id}, ${entry.action},
              ${entry.resourceType}, ${entry.resourceId}, decode(${before}::text, 'hex'), decode(${after}::text, 'hex'),
              ${sensitive !== undefined}, ${sensitive === undefined ? null : [...sensitive]}::text[], ${entry.reason ?? null},
              ${ctx.correlationId}, ${entry.sourceChannel}, decode(${ipEnc}::text, 'hex'), decode(${uaHash}::text, 'hex'))`;
    return id;
  }

  /** Sensitive reads are audited in their own primary read-write TenantTx (§5.4.5, [BP] §1.4). */
  async recordSensitiveRead(ctx: TenantContext, entry: SensitiveReadEntry): Promise<string> {
    const { fieldsRead, ...rest } = entry;
    return this.deps.tenantTx(ctx, (tx) => this.record(tx, ctx, rest, fieldsRead));
  }

  private async hashState(tenantId: string, state: unknown): Promise<string> {
    if (!this.deps.stateHasher)
      throw new AuditError(
        'MISSING_DEPENDENCY',
        'before/after given but no StateHasher configured',
      );
    const h = await this.deps.stateHasher.hash(tenantId, state);
    if (h.length !== 32) throw new AuditError('INVALID_ENTRY', 'state hash must be 32 bytes');
    return h.toString('hex');
  }
}
