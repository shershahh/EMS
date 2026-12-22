// Event registry helpers — R0 LLD §9.1 "Schema registry" ([BP] §11.6): JSON Schemas generated from Zod
// into `ref.event_registry`; consumers parse with passthrough (tolerate unknown fields); a breaking
// change is a new `event_version`. TEST-067.
import { z } from 'zod';

import { EVENT_CATALOG, type EventCatalogEntry } from './catalog.js';

export type JsonObject = { [key: string]: unknown };

export function findEvent(eventType: string, version: number): EventCatalogEntry | undefined {
  return EVENT_CATALOG.find((e) => e.eventType === eventType && e.version === version);
}

/** Producer-side parse: strict, unknown fields rejected. Throws ZodError. */
export function parseProducerPayload(
  eventType: string,
  version: number,
  payload: unknown,
): unknown {
  const entry = findEvent(eventType, version);
  if (!entry) throw new UnknownEventError(eventType, version);
  return entry.schema.parse(payload);
}

/** Consumer-side parse: unknown fields tolerated and preserved (§9.1). Throws ZodError. */
export function parseConsumerPayload(
  eventType: string,
  version: number,
  payload: unknown,
): unknown {
  const entry = findEvent(eventType, version);
  if (!entry) throw new UnknownEventError(eventType, version);
  return entry.schema.loose().parse(payload);
}

export class UnknownEventError extends Error {
  constructor(
    readonly eventType: string,
    readonly eventVersion: number,
  ) {
    super(`event ${eventType} v${String(eventVersion)} is not in the registry`);
    this.name = 'UnknownEventError';
  }
}

/** The JSON Schema stored in `ref.event_registry.json_schema` (generated from the strict Zod schema). */
export function eventJsonSchema(entry: EventCatalogEntry): JsonObject {
  return z.toJSONSchema(entry.schema, { target: 'draft-2020-12', io: 'output' }) as JsonObject;
}

export interface RegistryRow {
  readonly eventType: string;
  readonly eventVersion: number;
  readonly producerModule: string;
  readonly jsonSchema: JsonObject;
  readonly consumers: readonly string[];
}

export function registryRows(): RegistryRow[] {
  return EVENT_CATALOG.map((e) => ({
    eventType: e.eventType,
    eventVersion: e.version,
    producerModule: e.producer,
    jsonSchema: eventJsonSchema(e),
    consumers: e.consumers,
  }));
}

// ---------------------------------------------------------------------------------------------
// Compatibility (TEST-067: "breaking change without version bump fails").
// Within one version a schema may only be widened: no property removed, no property type changed or
// narrowed, no new required property, no enum value removed. Anything the checker cannot prove
// compatible is reported (conservative), so a deliberate loosening needs the baseline regenerated in
// the same reviewed change.
// ---------------------------------------------------------------------------------------------

function isObj(v: unknown): v is JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (isObj(v)) {
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, canonical(v[k])]),
    );
  }
  return v;
}

/** Returns the breaking differences of `next` against `previous` (empty = backward compatible). */
export function breakingChanges(previous: unknown, next: unknown, path = '$'): string[] {
  if (deepEqual(previous, next)) return [];
  if (!isObj(previous) || !isObj(next)) return [`${path}: schema changed`];
  const out: string[] = [];

  if (Array.isArray(previous['enum']) && Array.isArray(next['enum'])) {
    const have = new Set((next['enum'] as unknown[]).map((v) => JSON.stringify(v)));
    for (const v of previous['enum'] as unknown[]) {
      if (!have.has(JSON.stringify(v)))
        out.push(`${path}: enum value ${JSON.stringify(v)} removed`);
    }
    if (previous['type'] !== next['type']) out.push(`${path}: type changed`);
    return out;
  }
  if (previous['type'] !== next['type']) return [`${path}: type changed`];

  if (previous['type'] === 'object') {
    const pp = isObj(previous['properties']) ? previous['properties'] : {};
    const np = isObj(next['properties']) ? next['properties'] : {};
    for (const key of Object.keys(pp)) {
      if (!(key in np)) out.push(`${path}.${key}: property removed`);
      else out.push(...breakingChanges(pp[key], np[key], `${path}.${key}`));
    }
    const prevReq = new Set((previous['required'] as string[] | undefined) ?? []);
    for (const key of (next['required'] as string[] | undefined) ?? []) {
      if (!prevReq.has(key)) out.push(`${path}.${key}: new required property`);
    }
    return out;
  }
  if (previous['type'] === 'array') {
    return breakingChanges(previous['items'], next['items'], `${path}[]`);
  }
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
  for (const k of keys) {
    if (!deepEqual(previous[k], next[k])) out.push(`${path}: ${k} changed`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Registry seed migration (0014), generated so the SQL can never drift from the Zod schemas.
// ---------------------------------------------------------------------------------------------

function sqlText(s: string): string {
  return `'${s.replaceAll("'", "''")}'`;
}

export function registrySeedSql(): string {
  const rows = registryRows().map((r) => {
    const consumers =
      r.consumers.length === 0 ? `'{}'` : `ARRAY[${r.consumers.map(sqlText).join(', ')}]::text[]`;
    const schema = JSON.stringify(canonical(r.jsonSchema));
    if (schema.includes('$json$')) throw new Error('schema contains the dollar-quote tag');
    return (
      `  (${sqlText(r.eventType)}, ${String(r.eventVersion)}, ${sqlText(r.producerModule)}, ` +
      `$json$${schema}$json$::jsonb, ${consumers}, 'ACTIVE', 'R0')`
    );
  });
  return (
    `-- ems:phase expand\n-- ems:reversible yes\n-- ems:rollback 0014_event_registry.down.sql\n` +
    `-- 0014 — ref.event_registry seed (R0 LLD §9.1 "Schema registry", DB-064, slice S03-C2a).\n` +
    `-- GENERATED from packages/contracts (\`pnpm --filter @ems/contracts generate\`): do not edit by hand;\n` +
    `-- packages/contracts/test/registry.test.ts fails when this file drifts from the Zod schemas.\n` +
    `-- Placement decision (CONF-IMPL-R0-11, O1): 0002 deferred this seed to "the owning slice's migration"\n` +
    `-- and §6.4 freezes 0004 as idempotency/outbox/inbox, so the seed is its own additive data migration\n` +
    `-- in the free R0 range; no frozen migration is edited and no number is renumbered.\n` +
    `INSERT INTO ref.event_registry (event_type, event_version, producer_module, json_schema, consumers, status, since_release) VALUES\n` +
    rows.join(',\n') +
    `;\n`
  );
}

export const REGISTRY_DOWN_SQL =
  `-- Rollback of 0014_event_registry.sql: removes exactly the R0 v1 rows it seeded.\n` +
  `DELETE FROM ref.event_registry WHERE since_release = 'R0' AND event_version = 1;\n`;
