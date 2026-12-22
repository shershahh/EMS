// ConfigFacade / ConfigService (R0 LLD §6.6, §18 `ConfigFacade.resolve`, API-030/031, EVT-013, TEST-040).
//   resolve : USER -> ORG_UNIT (nearest ancestor first) -> LOCATION -> LEGAL_ENTITY -> TENANT -> L1 -> L0,
//             as of a date; L1 ceiling = entitlement of the namespace key; cached per (tenant, namespace)
//             in process (<= 30 s) and in redis-cache under `t:{tid}:cfg:{ns}:v{cfgver}` (300 s).
//   setValue: schema + scope + PII validation, effective-dated write under an advisory lock, audit
//             `config.value.write`, EVT-013 in the same TenantTx; caches invalidated after commit.
// No external I/O happens inside a TenantTx: Redis is touched only before the transaction or in
// `afterCommit` hooks.
import { createHash } from 'node:crypto';

import { ProblemError, type TenantContext } from '@ems/kernel';

import {
  MAX_VALUE_BYTES,
  findPii,
  isScopeType,
  resolveKey,
  type ConfigKeyDefinition,
  type ConfigRegistry,
  type ConfigRow,
  type ConfigScopeType,
  type ResolvedConfig,
  type ScopeRef,
} from '../domain/config-registry.js';
import type {
  ConfigAuditRecorder,
  ConfigEventOutbox,
  ConfigRowCache,
  ConfigTenantTx,
  ConfigTx,
  ConfigVersionStore,
} from '../ports/index.js';

import type { EntitlementFacade } from './entitlement-service.js';

export const LOCAL_CONFIG_TTL_MS = 30_000;
export const REDIS_CONFIG_TTL_SECONDS = 300;
const EVT_VALUE_CHANGED = 'config.value.changed';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface ConfigFacade {
  resolve(
    ctx: TenantContext,
    namespace: string,
    scope?: { type: ConfigScopeType; id?: string | null },
    asOf?: string,
  ): Promise<ResolvedConfig>;
}

export interface SetConfigValueInput {
  readonly scopeType: string;
  readonly scopeId?: string | null;
  readonly value: unknown;
  /** YYYY-MM-DD */
  readonly effectiveFrom: string;
}

/** `ConfigValueDto` (API-031 response). */
export interface ConfigValueDto {
  readonly id: string;
  readonly namespace: string;
  readonly key: string;
  readonly scopeType: ConfigScopeType;
  readonly scopeId: string | null;
  readonly value: unknown;
  readonly schemaVersion: number;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
  readonly version: number;
}

export interface ConfigServiceDeps {
  readonly registry: ConfigRegistry;
  readonly tenantTx: ConfigTenantTx;
  readonly entitlements: EntitlementFacade;
  readonly versions: ConfigVersionStore;
  readonly rowCache: ConfigRowCache;
  readonly outbox: ConfigEventOutbox;
  readonly audit: ConfigAuditRecorder;
  readonly now?: () => Date;
  readonly newId: () => string;
  /** Reports a swallowed cache failure (the database answer is still correct). */
  readonly onCacheError?: (error: unknown) => void;
}

interface RawRow {
  id: string;
  namespace: string;
  key: string;
  scope_type: ConfigScopeType;
  scope_id: string | null;
  value: unknown;
  schema_version: number;
  effective_from: string;
  effective_to: string | null;
  version: number;
}

const toRow = (r: RawRow): ConfigRow => ({
  id: r.id,
  namespace: r.namespace,
  key: r.key,
  scopeType: r.scope_type,
  scopeId: r.scope_id,
  value: r.value,
  schemaVersion: r.schema_version,
  effectiveFrom: r.effective_from,
  effectiveTo: r.effective_to,
  version: r.version,
});

const toDto = (r: ConfigRow): ConfigValueDto => ({ ...r });

/** Deterministic UUID for the per-namespace outbox aggregate (EVT-013 ordering "per namespace"). */
function namespaceAggregateId(tenantId: string, namespace: string): string {
  const h = createHash('sha256').update(`cfg:${tenantId}:${namespace}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

export class ConfigService implements ConfigFacade {
  private readonly now: () => Date;
  private readonly local = new Map<string, { rows: readonly ConfigRow[]; expires: number }>();

  constructor(private readonly deps: ConfigServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  // ---- read -------------------------------------------------------------------------------------

  async resolve(
    ctx: TenantContext,
    namespace: string,
    scope: { type: ConfigScopeType; id?: string | null } = { type: 'TENANT' },
    asOf?: string,
  ): Promise<ResolvedConfig> {
    if (!this.deps.registry.has(namespace)) throw new ProblemError('NOT_FOUND_RESOURCE');
    const date = asOf ?? this.today();
    if (!ISO_DATE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)))
      throw new ProblemError('VALIDATION_FAILED', { detail: 'asOf must be YYYY-MM-DD' });
    const start = this.scopeRef(scope.type, scope.id);

    const defs = this.deps.registry.keysOf(namespace);
    const entitled = new Map<string, boolean>();
    for (const code of new Set(defs.map((d) => d.entitlement).filter((c) => c !== undefined)))
      entitled.set(code, await this.deps.entitlements.isEnabled(ctx.tenantId, code));

    const rows = await this.loadRows(ctx, namespace);
    const chain =
      start.type === 'TENANT'
        ? [start]
        : await this.deps.tenantTx(ctx, (tx) => this.scopeChain(tx, ctx.tenantId, start, date), {
            readOnly: true,
          });
    if (chain === null) throw new ProblemError('NOT_FOUND_RESOURCE');

    const values: Record<string, ReturnType<typeof resolveKey>> = {};
    for (const def of defs)
      values[def.key] = resolveKey(
        def,
        rows,
        chain,
        date,
        def.entitlement === undefined || entitled.get(def.entitlement) === true,
      );
    return { namespace, values };
  }

  // ---- write ------------------------------------------------------------------------------------

  async setValue(
    ctx: TenantContext,
    namespace: string,
    key: string,
    input: SetConfigValueInput,
  ): Promise<ConfigValueDto> {
    if (!this.deps.registry.has(namespace)) throw new ProblemError('NOT_FOUND_RESOURCE');
    const def = this.deps.registry.get(namespace, key);
    if (!def)
      throw new ProblemError('VALIDATION_UNKNOWN_FIELD', {
        detail: `unknown key ${namespace}.${key}`,
      });
    const scope = this.validateInput(def, input);

    if (def.entitlement && !(await this.deps.entitlements.isEnabled(ctx.tenantId, def.entitlement)))
      throw new ProblemError('ENTITLEMENT_MODULE_DISABLED');

    const saved = await this.deps.tenantTx(ctx, async (tx) => {
      const chain = await this.scopeChain(tx, ctx.tenantId, scope, input.effectiveFrom);
      if (chain === null)
        throw new ProblemError('VALIDATION_FAILED', {
          detail: 'scopeId does not reference an effective unit of that type in this tenant',
        });

      const lockKey = `${ctx.tenantId}:cfg:${namespace}:${key}:${scope.type}:${scope.id ?? '-'}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;

      const covering = (
        await tx.$queryRaw<RawRow[]>`
          SELECT id::text AS id, namespace, key, scope_type, scope_id::text AS scope_id, value, schema_version,
                 to_char(effective_from, 'YYYY-MM-DD') AS effective_from,
                 to_char(effective_to, 'YYYY-MM-DD') AS effective_to, version
            FROM app.config_values
           WHERE tenant_id = ${ctx.tenantId}::uuid AND namespace = ${namespace} AND key = ${key}
             AND scope_type = ${scope.type} AND scope_id IS NOT DISTINCT FROM ${scope.id}::uuid
             AND effective_from <= ${input.effectiveFrom}::date
             AND (effective_to IS NULL OR effective_to > ${input.effectiveFrom}::date)
           FOR UPDATE`
      )[0];
      const next = (
        await tx.$queryRaw<{ effective_from: string }[]>`
          SELECT to_char(effective_from, 'YYYY-MM-DD') AS effective_from FROM app.config_values
           WHERE tenant_id = ${ctx.tenantId}::uuid AND namespace = ${namespace} AND key = ${key}
             AND scope_type = ${scope.type} AND scope_id IS NOT DISTINCT FROM ${scope.id}::uuid
             AND effective_from > ${input.effectiveFrom}::date
           ORDER BY effective_from LIMIT 1`
      )[0];

      const json = JSON.stringify(input.value);
      let row: RawRow;
      if (covering && covering.effective_from === input.effectiveFrom) {
        row = (
          await tx.$queryRaw<RawRow[]>`
            UPDATE app.config_values
               SET value = ${json}::jsonb, schema_version = ${def.schemaVersion}::int,
                   updated_by = ${ctx.actor.id}::uuid, updated_at = now(), version = version + 1
             WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${covering.id}::uuid
            RETURNING id::text AS id, namespace, key, scope_type, scope_id::text AS scope_id, value, schema_version,
                      to_char(effective_from, 'YYYY-MM-DD') AS effective_from,
                      to_char(effective_to, 'YYYY-MM-DD') AS effective_to, version`
        )[0]!;
      } else {
        const to = covering ? covering.effective_to : (next?.effective_from ?? null);
        if (covering)
          await tx.$executeRaw`
            UPDATE app.config_values SET effective_to = ${input.effectiveFrom}::date,
                   updated_by = ${ctx.actor.id}::uuid, updated_at = now(), version = version + 1
             WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${covering.id}::uuid`;
        row = (
          await tx.$queryRaw<RawRow[]>`
            INSERT INTO app.config_values
              (tenant_id, id, namespace, key, scope_type, scope_id, value, schema_version,
               effective_from, effective_to, updated_by)
            VALUES (${ctx.tenantId}::uuid, ${this.deps.newId()}::uuid, ${namespace}, ${key}, ${scope.type},
                    ${scope.id}::uuid, ${json}::jsonb, ${def.schemaVersion}::int,
                    ${input.effectiveFrom}::date, ${to}::date, ${ctx.actor.id}::uuid)
            RETURNING id::text AS id, namespace, key, scope_type, scope_id::text AS scope_id, value, schema_version,
                      to_char(effective_from, 'YYYY-MM-DD') AS effective_from,
                      to_char(effective_to, 'YYYY-MM-DD') AS effective_to, version`
        )[0]!;
      }

      await this.deps.audit.record(tx, ctx, {
        action: 'config.value.write',
        resourceType: 'config_value',
        resourceId: row.id,
        ...(covering ? { before: covering.value } : {}),
        after: row.value,
        sourceChannel: 'API',
      });
      await this.deps.outbox.append(
        tx,
        { tenantId: ctx.tenantId, correlationId: ctx.correlationId },
        {
          aggregateType: 'config_namespace',
          aggregateId: namespaceAggregateId(ctx.tenantId, namespace),
          eventType: EVT_VALUE_CHANGED,
          eventVersion: 1,
          payload: {
            namespace,
            key,
            scopeType: scope.type,
            scopeId: scope.id,
            effectiveFrom: input.effectiveFrom,
          },
        },
      );
      tx.afterCommit(() => this.invalidate(ctx.tenantId, namespace));
      return toRow(row);
    });
    return toDto(saved);
  }

  // ---- cache invalidation (EVT-013) -----------------------------------------------------------------

  /** Bumps `t:{tid}:cfgver` and drops the in-process entries. Idempotent enough for at-least-once. */
  async invalidate(
    tenantId: string,
    namespace?: string,
    options: { readonly strict?: boolean } = {},
  ): Promise<void> {
    for (const k of [...this.local.keys()])
      if (
        k.startsWith(`${tenantId}:`) &&
        (namespace === undefined || k === `${tenantId}:${namespace}`)
      )
        this.local.delete(k);
    try {
      await this.deps.versions.bump(tenantId);
    } catch (e) {
      if (options.strict === true) throw e; // the EVT-013 consumer wants the job retried
      this.deps.onCacheError?.(e); // readers keep a <= 30 s / 300 s stale window at worst
    }
  }

  // ---- internals ------------------------------------------------------------------------------------

  private today(): string {
    return this.now().toISOString().slice(0, 10);
  }

  private scopeRef(type: string, id: string | null | undefined): ScopeRef {
    if (!isScopeType(type))
      throw new ProblemError('VALIDATION_FAILED', { detail: 'unknown scopeType' });
    if (type === 'TENANT') {
      if (id !== undefined && id !== null)
        throw new ProblemError('VALIDATION_FAILED', {
          detail: 'scopeId must be absent for TENANT',
        });
      return { type, id: null };
    }
    if (typeof id !== 'string' || !UUID.test(id))
      throw new ProblemError('VALIDATION_FAILED', { detail: 'scopeId must be a lowercase uuid' });
    return { type, id };
  }

  private validateInput(def: ConfigKeyDefinition, input: SetConfigValueInput): ScopeRef {
    const scope = this.scopeRef(input.scopeType, input.scopeId);
    if (!def.allowedScopes.includes(scope.type))
      throw new ProblemError('VALIDATION_FAILED', {
        detail: `scope ${scope.type} is not allowed for ${def.namespace}.${def.key}`,
      });
    if (
      !ISO_DATE.test(input.effectiveFrom) ||
      Number.isNaN(Date.parse(`${input.effectiveFrom}T00:00:00Z`))
    )
      throw new ProblemError('VALIDATION_FAILED', { detail: 'effectiveFrom must be YYYY-MM-DD' });
    const parsed = def.schema.safeParse(input.value);
    if (!parsed.success)
      throw new ProblemError('VALIDATION_FAILED', {
        errors: [{ path: 'value', code: 'SCHEMA', message: parsed.error.message.slice(0, 500) }],
      });
    const json = JSON.stringify(input.value);
    if (json === undefined || Buffer.byteLength(json, 'utf8') > MAX_VALUE_BYTES)
      throw new ProblemError('VALIDATION_FAILED', {
        detail: `value exceeds ${String(MAX_VALUE_BYTES)} bytes`,
      });
    const pii = findPii(input.value);
    if (pii)
      throw new ProblemError('VALIDATION_FAILED', {
        errors: [{ path: 'value', code: 'PII_NOT_ALLOWED', message: `value contains a ${pii}` }],
      });
    return scope;
  }

  private async loadRows(ctx: TenantContext, namespace: string): Promise<readonly ConfigRow[]> {
    const lkey = `${ctx.tenantId}:${namespace}`;
    const nowMs = this.now().getTime();
    const hit = this.local.get(lkey);
    if (hit && hit.expires > nowMs) return hit.rows;

    let version: number | null = null;
    try {
      version = await this.deps.versions.get(ctx.tenantId);
      const cached = await this.deps.rowCache.get(ctx.tenantId, namespace, version);
      if (cached !== null) {
        const rows = JSON.parse(cached) as ConfigRow[];
        this.local.set(lkey, { rows, expires: nowMs + LOCAL_CONFIG_TTL_MS });
        return rows;
      }
    } catch (e) {
      this.deps.onCacheError?.(e);
    }

    const rows = await this.deps.tenantTx(
      ctx,
      async (tx) =>
        (
          await tx.$queryRaw<RawRow[]>`
            SELECT id::text AS id, namespace, key, scope_type, scope_id::text AS scope_id, value, schema_version,
                   to_char(effective_from, 'YYYY-MM-DD') AS effective_from,
                   to_char(effective_to, 'YYYY-MM-DD') AS effective_to, version
              FROM app.config_values
             WHERE tenant_id = ${ctx.tenantId}::uuid AND namespace = ${namespace}`
        ).map(toRow),
      { readOnly: true },
    );
    this.local.set(lkey, { rows, expires: nowMs + LOCAL_CONFIG_TTL_MS });
    if (version !== null) {
      try {
        await this.deps.rowCache.set(
          ctx.tenantId,
          namespace,
          version,
          JSON.stringify(rows),
          REDIS_CONFIG_TTL_SECONDS,
        );
      } catch (e) {
        this.deps.onCacheError?.(e);
      }
    }
    return rows;
  }

  /**
   * Scope chain, most specific first, ending with TENANT; `null` when the scope unit does not exist /
   * is not effective on `asOf` in this tenant. LLD §6.6 order: USER -> ORG_UNIT ancestors -> LOCATION ->
   * LEGAL_ENTITY -> TENANT. A scope only contributes what it can derive: an ORG_UNIT scope adds its
   * ancestors and legal entity, a LOCATION its legal entity; USER adds only itself (CONF-IMPL candidate).
   */
  private async scopeChain(
    tx: ConfigTx,
    tenantId: string,
    start: ScopeRef,
    asOf: string,
  ): Promise<ScopeRef[] | null> {
    const tenant: ScopeRef = { type: 'TENANT', id: null };
    const chain: ScopeRef[] = [];
    switch (start.type) {
      case 'TENANT':
        return [tenant];
      case 'USER': {
        const r = await tx.$queryRaw<{ one: number }[]>`
          SELECT 1 AS one FROM app.user_accounts WHERE tenant_id = ${tenantId}::uuid AND id = ${start.id}::uuid`;
        if (r.length === 0) return null;
        return [start, tenant];
      }
      case 'LEGAL_ENTITY': {
        const r = await tx.$queryRaw<{ one: number }[]>`
          SELECT 1 AS one FROM app.legal_entities
           WHERE tenant_id = ${tenantId}::uuid AND id = ${start.id}::uuid
             AND effective_from <= ${asOf}::date AND (effective_to IS NULL OR ${asOf}::date < effective_to)`;
        if (r.length === 0) return null;
        return [start, tenant];
      }
      case 'LOCATION': {
        const r = await tx.$queryRaw<{ legal_entity_id: string }[]>`
          SELECT legal_entity_id::text AS legal_entity_id FROM app.locations
           WHERE tenant_id = ${tenantId}::uuid AND id = ${start.id}::uuid
             AND effective_from <= ${asOf}::date AND (effective_to IS NULL OR ${asOf}::date < effective_to)`;
        const le = r[0]?.legal_entity_id;
        if (le === undefined) return null;
        return [start, { type: 'LEGAL_ENTITY', id: le }, tenant];
      }
      case 'ORG_UNIT': {
        const unit = await tx.$queryRaw<{ legal_entity_id: string }[]>`
          SELECT legal_entity_id::text AS legal_entity_id FROM app.org_units
           WHERE tenant_id = ${tenantId}::uuid AND id = ${start.id}::uuid
             AND effective_from <= ${asOf}::date AND (effective_to IS NULL OR ${asOf}::date < effective_to)`;
        const le = unit[0]?.legal_entity_id;
        if (le === undefined) return null;
        const anc = await tx.$queryRaw<{ id: string }[]>`
          WITH RECURSIVE anc(id, depth) AS (
            SELECT ${start.id}::uuid, 0
            UNION ALL
            SELECT p.parent_id, anc.depth + 1
              FROM anc JOIN app.org_unit_parents p
                ON p.tenant_id = ${tenantId}::uuid AND p.child_id = anc.id
               AND p.effective_from <= ${asOf}::date AND (p.effective_to IS NULL OR ${asOf}::date < p.effective_to)
             WHERE anc.depth < 64)
          SELECT id::text AS id FROM anc ORDER BY depth`;
        for (const a of anc) chain.push({ type: 'ORG_UNIT', id: a.id });
        chain.push({ type: 'LEGAL_ENTITY', id: le }, tenant);
        return chain;
      }
    }
  }
}
