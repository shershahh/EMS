// Definition store — R0 LLD §6.2 DB-047/048, API-033..038 (list/create definition, create draft, replace draft
// graph, validate, publish / retire, version read). Runs in the caller's TenantTx (`WorkflowTx`); the API layer
// owns authorization, entitlement (`NOCODE_WORKFLOWS`), audit and the HTTP mapping.
//
// [DERIVED, CONF-IMPL candidates]
//  - key prefix rule (API-033 "key prefix = owner module or `custom.`"): `custom` => tenant-authored; any other
//    prefix must be the lower-cased code of a `ref.modules` row (that module owns the definition);
//  - a freshly created draft without `copyFromVersionId` copies the latest version's graph, else an empty
//    skeleton `{schemaVersion:1,start:'',nodes:[],edges:[]}` that fails validation until edited;
//  - several DRAFT versions per definition are allowed (the DDL only constrains one PUBLISHED);
//  - `graph_sha256` = SHA-256 of the stable (key-sorted) JSON of the schema-parsed graph;
//  - validation `notify.templateKey` existence is checked against `ref.notification_templates` through the
//    same transaction (no external I/O).
import { createHash } from 'node:crypto';

import { WorkflowGraph } from '../domain/graph-schema.js';
import {
  validateWorkflowGraph,
  type ValidationReport,
  type GraphValidatorDeps,
} from '../domain/graph-validator.js';
import { newUuidV7 } from '../domain/uuid.js';
import type { ConditionCompiler, WorkflowActionRegistry } from '../ports/index.js';
import type { WorkflowTx } from '../ports/runtime.js';

import { WorkflowError } from './errors.js';

export const MAX_GRAPH_BYTES = 262_144;
export const DEFAULT_PAGE = 50;
export const MAX_PAGE = 200;
const KEY = /^[a-z_]+\.[a-z_]+$/;
const EMPTY_GRAPH = { schemaVersion: 1, start: '', nodes: [], edges: [] } as const;

export interface WorkflowDefinitionDto {
  id: string;
  key: string;
  ownerModule: string;
  name: string;
  subjectType: string;
  tenantAuthored: boolean;
  createdAt: string;
  version: number;
  latestVersionNo: number | null;
  publishedVersionId: string | null;
}

export interface WorkflowVersionDto {
  id: string;
  definitionId: string;
  definitionKey: string;
  ownerModule: string;
  tenantAuthored: boolean;
  versionNo: number;
  status: 'DRAFT' | 'PUBLISHED' | 'RETIRED';
  graph: unknown;
  graphSha256: string | null;
  schemaVersion: number;
  validationReport: unknown;
  publishedBy: string | null;
  publishedAt: string | null;
  createdAt: string;
  version: number;
}

export interface DefinitionPage {
  items: WorkflowDefinitionDto[];
  nextCursor: string | null;
}

interface DefRow {
  id: string;
  key: string;
  owner_module: string;
  name: string;
  subject_type: string;
  tenant_authored: boolean;
  created_at: Date;
  version: number;
  latest_version_no: number | null;
  published_version_id: string | null;
}
interface VerRow {
  id: string;
  definition_id: string;
  definition_key: string;
  owner_module: string;
  tenant_authored: boolean;
  subject_type: string;
  version_no: number;
  status: 'DRAFT' | 'PUBLISHED' | 'RETIRED';
  graph: unknown;
  graph_sha256: Buffer | null;
  schema_version: number;
  validation_report: unknown;
  published_by: string | null;
  published_at: Date | null;
  created_at: Date;
  version: number;
}

export interface DefinitionServiceDeps {
  readonly conditions: ConditionCompiler;
  readonly actions: WorkflowActionRegistry;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

const defDto = (r: DefRow): WorkflowDefinitionDto => ({
  id: r.id,
  key: r.key,
  ownerModule: r.owner_module,
  name: r.name,
  subjectType: r.subject_type,
  tenantAuthored: r.tenant_authored,
  createdAt: r.created_at.toISOString(),
  version: r.version,
  latestVersionNo: r.latest_version_no,
  publishedVersionId: r.published_version_id,
});

const verDto = (r: VerRow): WorkflowVersionDto => ({
  id: r.id,
  definitionId: r.definition_id,
  definitionKey: r.definition_key,
  ownerModule: r.owner_module,
  tenantAuthored: r.tenant_authored,
  versionNo: r.version_no,
  status: r.status,
  graph: r.graph,
  graphSha256: r.graph_sha256 ? Buffer.from(r.graph_sha256).toString('hex') : null,
  schemaVersion: r.schema_version,
  validationReport: r.validation_report,
  publishedBy: r.published_by,
  publishedAt: r.published_at ? r.published_at.toISOString() : null,
  createdAt: r.created_at.toISOString(),
  version: r.version,
});

export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (typeof v === 'object' && v !== null) {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

const bad = (m: string): WorkflowError => new WorkflowError('INVALID_REQUEST', m);

export class WorkflowDefinitionService {
  private readonly newId: () => string;
  constructor(private readonly deps: DefinitionServiceDeps) {
    this.newId = deps.newId ?? (() => newUuidV7());
  }

  // ---- API-033 -----------------------------------------------------------------------------------

  async listDefinitions(
    tx: WorkflowTx,
    tenantId: string,
    f: { ownerModule?: string; cursor?: string; limit?: number },
  ): Promise<DefinitionPage> {
    const limit = f.limit ?? DEFAULT_PAGE;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE)
      throw bad(`limit must be 1..${String(MAX_PAGE)}`);
    let after: string | null = null;
    if (f.cursor !== undefined) {
      try {
        const c = JSON.parse(Buffer.from(f.cursor, 'base64url').toString('utf8')) as {
          k?: unknown;
        };
        if (typeof c.k !== 'string' || !KEY.test(c.k)) throw new Error('shape');
        after = c.k;
      } catch {
        throw bad('invalid cursor');
      }
    }
    const rows = await tx.$queryRaw<DefRow[]>`
      SELECT d.id, d.key, d.owner_module, d.name, d.subject_type, d.tenant_authored, d.created_at, d.version,
             (SELECT max(v.version_no) FROM app.workflow_versions v
               WHERE v.tenant_id = d.tenant_id AND v.definition_id = d.id) AS latest_version_no,
             (SELECT v.id FROM app.workflow_versions v
               WHERE v.tenant_id = d.tenant_id AND v.definition_id = d.id AND v.status = 'PUBLISHED') AS published_version_id
        FROM app.workflow_definitions d
       WHERE d.tenant_id = ${tenantId}::uuid
         AND (${f.ownerModule ?? null}::text IS NULL OR d.owner_module = ${f.ownerModule ?? null})
         AND (${after}::text IS NULL OR d.key > ${after})
       ORDER BY d.key LIMIT ${limit + 1}`;
    const page = rows.slice(0, limit);
    const last = rows.length > limit ? page[page.length - 1] : undefined;
    return {
      items: page.map(defDto),
      nextCursor: last ? Buffer.from(JSON.stringify({ k: last.key })).toString('base64url') : null,
    };
  }

  /** `true` when the key (prefix `custom`) makes a tenant-authored definition (needs NOCODE_WORKFLOWS). */
  static isTenantAuthoredKey(key: string): boolean {
    return key.startsWith('custom.');
  }

  async createDefinition(
    tx: WorkflowTx,
    tenantId: string,
    i: { key: unknown; name: unknown; subjectType: unknown },
  ): Promise<WorkflowDefinitionDto> {
    if (typeof i.key !== 'string' || !KEY.test(i.key) || i.key.length > 120)
      throw bad('key must match ^[a-z_]+\\.[a-z_]+$');
    if (typeof i.name !== 'string' || i.name.trim() === '' || i.name.length > 200)
      throw bad('name must be 1..200 characters');
    if (
      typeof i.subjectType !== 'string' ||
      i.subjectType.trim() === '' ||
      i.subjectType.length > 100
    )
      throw bad('subjectType must be 1..100 characters');
    const prefix = i.key.slice(0, i.key.indexOf('.'));
    const tenantAuthored = prefix === 'custom';
    if (!tenantAuthored) {
      const mod = await tx.$queryRaw<{ one: number }[]>`
        SELECT 1 AS one FROM ref.modules WHERE lower(code) = ${prefix}`;
      if (mod.length === 0) throw bad('key prefix must be an owning module code or "custom"');
    }
    const id = this.newId();
    const rows = await tx.$queryRaw<DefRow[]>`
      INSERT INTO app.workflow_definitions
        (tenant_id, id, key, owner_module, name, subject_type, tenant_authored)
      VALUES (${tenantId}::uuid, ${id}::uuid, ${i.key}, ${prefix}, ${i.name.trim()}, ${i.subjectType.trim()},
              ${tenantAuthored})
      ON CONFLICT (tenant_id, key) DO NOTHING
      RETURNING id, key, owner_module, name, subject_type, tenant_authored, created_at, version,
                NULL::int AS latest_version_no, NULL::uuid AS published_version_id`;
    if (!rows[0]) throw new WorkflowError('DUPLICATE', 'a definition with this key exists');
    return defDto(rows[0]);
  }

  async getDefinition(
    tx: WorkflowTx,
    tenantId: string,
    id: string,
  ): Promise<WorkflowDefinitionDto | undefined> {
    const rows = await tx.$queryRaw<DefRow[]>`
      SELECT d.id, d.key, d.owner_module, d.name, d.subject_type, d.tenant_authored, d.created_at, d.version,
             (SELECT max(v.version_no) FROM app.workflow_versions v
               WHERE v.tenant_id = d.tenant_id AND v.definition_id = d.id) AS latest_version_no,
             (SELECT v.id FROM app.workflow_versions v
               WHERE v.tenant_id = d.tenant_id AND v.definition_id = d.id AND v.status = 'PUBLISHED') AS published_version_id
        FROM app.workflow_definitions d
       WHERE d.tenant_id = ${tenantId}::uuid AND d.id = ${id}::uuid`;
    return rows[0] ? defDto(rows[0]) : undefined;
  }

  // ---- API-034 -----------------------------------------------------------------------------------

  async createDraft(
    tx: WorkflowTx,
    tenantId: string,
    definitionId: string,
    copyFromVersionId?: string,
  ): Promise<WorkflowVersionDto> {
    const def = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM app.workflow_definitions
       WHERE tenant_id = ${tenantId}::uuid AND id = ${definitionId}::uuid FOR UPDATE`;
    if (!def[0]) throw new WorkflowError('NOT_FOUND', 'workflow definition not found');
    let graph: unknown;
    if (copyFromVersionId !== undefined) {
      const src = await tx.$queryRaw<{ graph: unknown }[]>`
        SELECT graph FROM app.workflow_versions
         WHERE tenant_id = ${tenantId}::uuid AND id = ${copyFromVersionId}::uuid
           AND definition_id = ${definitionId}::uuid`;
      if (!src[0]) throw new WorkflowError('NOT_FOUND', 'source version not found');
      graph = src[0].graph;
    } else {
      const latest = await tx.$queryRaw<{ graph: unknown }[]>`
        SELECT graph FROM app.workflow_versions
         WHERE tenant_id = ${tenantId}::uuid AND definition_id = ${definitionId}::uuid
         ORDER BY version_no DESC LIMIT 1`;
      graph = latest[0]?.graph ?? EMPTY_GRAPH;
    }
    const id = this.newId();
    await tx.$executeRaw`
      INSERT INTO app.workflow_versions (tenant_id, id, definition_id, version_no, graph, schema_version)
      VALUES (${tenantId}::uuid, ${id}::uuid, ${definitionId}::uuid,
              (SELECT coalesce(max(version_no), 0) + 1 FROM app.workflow_versions
                WHERE tenant_id = ${tenantId}::uuid AND definition_id = ${definitionId}::uuid),
              ${JSON.stringify(graph)}::jsonb, 1)`;
    return (await this.getVersion(tx, tenantId, id))!;
  }

  // ---- version read ------------------------------------------------------------------------------

  async getVersion(
    tx: WorkflowTx,
    tenantId: string,
    id: string,
    lock = false,
  ): Promise<WorkflowVersionDto | undefined> {
    const r = await this.loadVersion(tx, tenantId, id, lock);
    return r ? verDto(r) : undefined;
  }

  private async loadVersion(
    tx: WorkflowTx,
    tenantId: string,
    id: string,
    lock: boolean,
  ): Promise<VerRow | undefined> {
    const rows = lock
      ? await tx.$queryRaw<VerRow[]>`
          SELECT v.id, v.definition_id, d.key AS definition_key, d.owner_module, d.tenant_authored,
                 d.subject_type, v.version_no, v.status, v.graph, v.graph_sha256, v.schema_version,
                 v.validation_report, v.published_by, v.published_at, v.created_at, v.version
            FROM app.workflow_versions v
            JOIN app.workflow_definitions d ON d.tenant_id = v.tenant_id AND d.id = v.definition_id
           WHERE v.tenant_id = ${tenantId}::uuid AND v.id = ${id}::uuid FOR UPDATE OF v`
      : await tx.$queryRaw<VerRow[]>`
          SELECT v.id, v.definition_id, d.key AS definition_key, d.owner_module, d.tenant_authored,
                 d.subject_type, v.version_no, v.status, v.graph, v.graph_sha256, v.schema_version,
                 v.validation_report, v.published_by, v.published_at, v.created_at, v.version
            FROM app.workflow_versions v
            JOIN app.workflow_definitions d ON d.tenant_id = v.tenant_id AND d.id = v.definition_id
           WHERE v.tenant_id = ${tenantId}::uuid AND v.id = ${id}::uuid`;
    return rows[0];
  }

  // ---- API-035 -----------------------------------------------------------------------------------

  /** Replaces the graph of a DRAFT (schema-checked, <= 256 KiB). Semantic rules run in `validate`. */
  async replaceDraftGraph(
    tx: WorkflowTx,
    tenantId: string,
    id: string,
    graphInput: unknown,
  ): Promise<WorkflowVersionDto> {
    const cur = await this.loadVersion(tx, tenantId, id, true);
    if (!cur) throw new WorkflowError('NOT_FOUND', 'workflow version not found');
    if (cur.status !== 'DRAFT')
      throw new WorkflowError('INVALID_STATE', 'only a DRAFT can be edited');
    const parsed = WorkflowGraph.safeParse(graphInput);
    if (!parsed.success)
      throw new WorkflowError('INVALID_REQUEST', 'graph does not match the WorkflowGraph schema', {
        issues: parsed.error.issues.map((x) => ({
          path: x.path.join('.') || '$',
          code: x.code,
          message: x.message,
        })),
      });
    const json = JSON.stringify(parsed.data);
    if (Buffer.byteLength(json, 'utf8') > MAX_GRAPH_BYTES)
      throw new WorkflowError('INVALID_REQUEST', 'graph exceeds 256 KiB');
    await tx.$executeRaw`
      UPDATE app.workflow_versions
         SET graph = ${json}::jsonb, validation_report = NULL, version = version + 1
       WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid AND status = 'DRAFT'`;
    return (await this.getVersion(tx, tenantId, id))!;
  }

  // ---- API-036 -----------------------------------------------------------------------------------

  async validate(tx: WorkflowTx, tenantId: string, id: string): Promise<ValidationReport> {
    const cur = await this.loadVersion(tx, tenantId, id, false);
    if (!cur) throw new WorkflowError('NOT_FOUND', 'workflow version not found');
    return this.run(tx, cur);
  }

  private async run(
    tx: WorkflowTx,
    v: VerRow,
  ): Promise<ValidationReport & { graph?: WorkflowGraph }> {
    const keys = collectTemplateKeys(v.graph);
    const known = new Set<string>();
    if (keys.length > 0) {
      const rows = await tx.$queryRaw<{ key: string }[]>`
        SELECT DISTINCT key FROM ref.notification_templates WHERE key = ANY(${keys}::text[])`;
      for (const r of rows) known.add(r.key);
    }
    const deps: GraphValidatorDeps = {
      conditions: this.deps.conditions,
      actions: this.deps.actions,
      templates: { exists: (k: string) => Promise.resolve(known.has(k)) },
    };
    return validateWorkflowGraph(v.graph, v.subject_type, deps);
  }

  // ---- API-037 -----------------------------------------------------------------------------------

  /** Publish: DRAFT -> PUBLISHED after rules 1-10 pass; the previously published version is RETIRED. */
  async publish(
    tx: WorkflowTx,
    tenantId: string,
    id: string,
    actorUserId: string,
    expected: readonly number[],
  ): Promise<WorkflowVersionDto> {
    const cur = await this.loadVersion(tx, tenantId, id, true);
    if (!cur) throw new WorkflowError('NOT_FOUND', 'workflow version not found');
    if (!expected.includes(cur.version))
      throw new WorkflowError('VERSION_MISMATCH', 'workflow version changed');
    if (cur.status !== 'DRAFT')
      throw new WorkflowError('INVALID_STATE', 'only a DRAFT can be published');
    const report = await this.run(tx, cur);
    if (!report.valid || !report.graph)
      throw new WorkflowError('PUBLISH_VALIDATION_FAILED', 'workflow graph failed validation', {
        valid: false,
        issues: report.issues,
      });
    const hash = createHash('sha256').update(stableStringify(report.graph)).digest();
    await tx.$executeRaw`
      UPDATE app.workflow_versions SET status = 'RETIRED', version = version + 1
       WHERE tenant_id = ${tenantId}::uuid AND definition_id = ${cur.definition_id}::uuid
         AND status = 'PUBLISHED'`;
    await tx.$executeRaw`
      UPDATE app.workflow_versions
         SET status = 'PUBLISHED', graph_sha256 = ${hash}, published_by = ${actorUserId}::uuid,
             published_at = now(),
             validation_report = ${JSON.stringify({ valid: true, issues: [] })}::jsonb,
             version = version + 1
       WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid AND status = 'DRAFT'`;
    return (await this.getVersion(tx, tenantId, id))!;
  }

  async retire(
    tx: WorkflowTx,
    tenantId: string,
    id: string,
    expected: readonly number[],
  ): Promise<WorkflowVersionDto> {
    const cur = await this.loadVersion(tx, tenantId, id, true);
    if (!cur) throw new WorkflowError('NOT_FOUND', 'workflow version not found');
    if (!expected.includes(cur.version))
      throw new WorkflowError('VERSION_MISMATCH', 'workflow version changed');
    if (cur.status !== 'PUBLISHED')
      throw new WorkflowError('INVALID_STATE', 'only a PUBLISHED version can be retired');
    await tx.$executeRaw`
      UPDATE app.workflow_versions SET status = 'RETIRED', version = version + 1
       WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid AND status = 'PUBLISHED'`;
    return (await this.getVersion(tx, tenantId, id))!;
  }
}

function collectTemplateKeys(graph: unknown): string[] {
  const out = new Set<string>();
  const nodes = (graph as { nodes?: unknown } | null)?.nodes;
  if (Array.isArray(nodes))
    for (const n of nodes as { type?: unknown; templateKey?: unknown }[])
      if (n && n.type === 'notify' && typeof n.templateKey === 'string') out.add(n.templateKey);
  return [...out];
}
