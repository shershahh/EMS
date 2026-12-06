// Gate 1 — RLS catalog scanner (Blueprint Gate 1 p50; R0 LLD §6.2.1, §6.3, §15.1 LLD-R0-TEST-013, F-11).
//
// TEST-013: "information_schema/pg_class scan: every `app` table and partition has ENABLE+FORCE RLS, policy
// `tenant_isolation` with template qual, composite FKs (`tenant_id` first), tenant-leading composite
// indexes, no grants on partition children; `control` allowlist exact" — zero violations. Plus F-11:
// the policy calls `app.current_tenant()`, so its body is checked too.
//
// Additional checks [DERIVED] that close the gaps the listed ones leave open:
//   - no other policy on an `app` table (an extra PERMISSIVE policy would widen access);
//   - `ref` tables carry no `tenant_id` (R0 LLD §6.1: ref has no tenant column, so Gate 1 does not apply);
//   - no table with a `tenant_id` column outside `app`/`control` (tenant data must sit under RLS).
// The scanner reads the catalog only and runs as any role that can see it (the CI harness uses `migrator`).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type pg from 'pg';

/** The reviewed `control` allowlist shipped with this package. */
export const CONTROL_ALLOWLIST_FILE = fileURLToPath(
  new URL('../gate1-control-allowlist.json', import.meta.url),
);

/** Reads the reviewed allowlist; throws on any shape other than `{ "tables": string[] }`. */
export function loadControlAllowlist(file: string = CONTROL_ALLOWLIST_FILE): string[] {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const tables = (parsed as { tables?: unknown }).tables;
  if (
    !Array.isArray(tables) ||
    !tables.every((t): t is string => typeof t === 'string' && /^[a-z_][a-z0-9_]*$/.test(t))
  )
    throw new TypeError(`${file}: expected { "tables": [<lower_snake table names>] }`);
  if (new Set(tables).size !== tables.length) throw new TypeError(`${file}: duplicate table names`);
  return tables;
}

export const POLICY_NAME = 'tenant_isolation';
/** The exact qual / WITH CHECK text PostgreSQL stores for the §6.2.1 template. */
export const POLICY_EXPRESSION = '(tenant_id = app.current_tenant())';
/** Body of `app.current_tenant()` (R0 LLD §6.2.1; [BP] §1.1 template). */
export const CURRENT_TENANT_BODY =
  " SELECT NULLIF(current_setting('app.current_tenant', true), '')::uuid ";

export type Gate1Code =
  | 'no-tenant-id'
  | 'rls-not-enabled'
  | 'rls-not-forced'
  | 'policy-missing'
  | 'policy-not-template'
  | 'extra-policy'
  | 'pk-not-tenant-leading'
  | 'fk-not-tenant-first'
  | 'index-not-tenant-leading'
  | 'partition-child-grant'
  | 'control-not-allowlisted'
  | 'control-allowlist-stale'
  | 'current-tenant-function'
  | 'ref-has-tenant-id'
  | 'tenant-data-outside-app';

export interface Gate1Violation {
  readonly code: Gate1Code;
  readonly object: string;
  readonly detail: string;
}

export interface Gate1Options {
  /** Reviewed list of `control` tables (LLD-R0-ADR-002: "Gate 1 allowlist is a reviewed file"). */
  readonly controlAllowlist: readonly string[];
}

const IGNORED_SCHEMAS = ['pg_catalog', 'information_schema', 'pg_toast', 'ems_migrations'];

export async function scanGate1(
  client: pg.ClientBase,
  options: Gate1Options,
): Promise<Gate1Violation[]> {
  const violations: Gate1Violation[] = [];
  const add = (code: Gate1Code, object: string, detail: string) =>
    violations.push({ code, object, detail });

  // app tables (ordinary + partitioned + partitions)
  const tables = await client.query<{
    oid: number;
    name: string;
    rls: boolean;
    force: boolean;
    is_partition: boolean;
    acl: string[] | null;
    owner: string;
    has_tenant_id: boolean;
  }>(`
    SELECT c.oid::int AS oid, c.relname AS name, c.relrowsecurity AS rls, c.relforcerowsecurity AS force,
           c.relispartition AS is_partition, c.relacl::text[] AS acl, pg_get_userbyid(c.relowner) AS owner,
           EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id'
                   AND NOT a.attisdropped AND a.atttypid = 'uuid'::regtype AND a.attnotnull) AS has_tenant_id
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'app' AND c.relkind IN ('r', 'p')
    ORDER BY c.relname`);

  for (const t of tables.rows) {
    const obj = `app.${t.name}`;
    if (!t.has_tenant_id) add('no-tenant-id', obj, 'needs a NOT NULL uuid column tenant_id');
    if (!t.rls) add('rls-not-enabled', obj, 'ENABLE ROW LEVEL SECURITY missing');
    if (!t.force) add('rls-not-forced', obj, 'FORCE ROW LEVEL SECURITY missing');

    const policies = await client.query<{
      name: string;
      permissive: string;
      cmd: string;
      roles: string[];
      qual: string | null;
      with_check: string | null;
    }>(
      `SELECT policyname AS name, permissive, cmd, roles::text[] AS roles, qual, with_check
         FROM pg_policies WHERE schemaname = 'app' AND tablename = $1 ORDER BY policyname`,
      [t.name],
    );
    const iso = policies.rows.find((p) => p.name === POLICY_NAME);
    if (iso === undefined) add('policy-missing', obj, `no ${POLICY_NAME} policy`);
    else if (
      iso.qual !== POLICY_EXPRESSION ||
      iso.with_check !== POLICY_EXPRESSION ||
      iso.cmd !== 'ALL' ||
      iso.permissive !== 'PERMISSIVE' ||
      iso.roles.join(',') !== 'public'
    )
      add(
        'policy-not-template',
        obj,
        `qual=${iso.qual} with_check=${iso.with_check} cmd=${iso.cmd} roles=${iso.roles.join(',')}`,
      );
    for (const p of policies.rows.filter((x) => x.name !== POLICY_NAME))
      add('extra-policy', obj, `unexpected policy ${p.name} (${p.permissive} ${p.cmd})`);

    // Partition children inherit the parent's keys; only the parent's constraints are checked.
    if (t.is_partition) {
      const grants = (t.acl ?? []).filter((entry) => !entry.startsWith(`${t.owner}=`));
      if (grants.length > 0)
        add('partition-child-grant', obj, `grants on a partition child: ${grants.join(' ')}`);
      continue;
    }

    const pk = await client.query<{ first: string | null }>(
      `SELECT (SELECT a.attname FROM pg_attribute a WHERE a.attrelid = con.conrelid AND a.attnum = con.conkey[1]) AS first
         FROM pg_constraint con WHERE con.conrelid = $1 AND con.contype = 'p'`,
      [t.oid],
    );
    if (pk.rows[0]?.first !== 'tenant_id')
      add(
        'pk-not-tenant-leading',
        obj,
        pk.rows.length === 0 ? 'no primary key' : `primary key starts with ${pk.rows[0]?.first}`,
      );

    const fks = await client.query<{
      name: string;
      first: string | null;
      ref_schema: string;
      ref_first: string | null;
    }>(
      `SELECT con.conname AS name,
              (SELECT a.attname FROM pg_attribute a WHERE a.attrelid = con.conrelid AND a.attnum = con.conkey[1]) AS first,
              rn.nspname AS ref_schema,
              (SELECT a.attname FROM pg_attribute a WHERE a.attrelid = con.confrelid AND a.attnum = con.confkey[1]) AS ref_first
         FROM pg_constraint con
         JOIN pg_class rc ON rc.oid = con.confrelid JOIN pg_namespace rn ON rn.oid = rc.relnamespace
        WHERE con.conrelid = $1 AND con.contype = 'f' ORDER BY con.conname`,
      [t.oid],
    );
    // FKs into `ref` (global reference data, no tenant column) are not tenant-scoped.
    for (const fk of fks.rows.filter((f) => f.ref_schema !== 'ref'))
      if (fk.first !== 'tenant_id' || fk.ref_first !== 'tenant_id')
        add('fk-not-tenant-first', obj, `${fk.name}: (${fk.first}, …) → (${fk.ref_first}, …)`);

    const indexes = await client.query<{ name: string; first: string | null }>(
      `SELECT ic.relname AS name,
              (SELECT a.attname FROM pg_attribute a WHERE a.attrelid = i.indrelid AND a.attnum = i.indkey[0]) AS first
         FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid
        WHERE i.indrelid = $1 ORDER BY ic.relname`,
      [t.oid],
    );
    for (const ix of indexes.rows)
      if (ix.first !== 'tenant_id')
        add(
          'index-not-tenant-leading',
          obj,
          `${ix.name} starts with ${ix.first ?? 'an expression'}`,
        );
  }

  // control: exact allowlist, both directions
  const control = await client.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'control' AND c.relkind IN ('r', 'p') AND NOT c.relispartition ORDER BY c.relname`,
  );
  const present = new Set(control.rows.map((r) => r.name));
  const allowed = new Set(options.controlAllowlist);
  for (const name of present)
    if (!allowed.has(name))
      add('control-not-allowlisted', `control.${name}`, 'not in the reviewed control allowlist');
  for (const name of allowed)
    if (!present.has(name))
      add('control-allowlist-stale', `control.${name}`, 'allowlisted but does not exist');

  // F-11: the policy helper must be exactly the template function
  const fn = await client.query<{
    body: string;
    volatility: string;
    lang: string;
    returns: string;
  }>(
    `SELECT p.prosrc AS body, p.provolatile AS volatility, l.lanname AS lang, format_type(p.prorettype, NULL) AS returns
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
      WHERE n.nspname = 'app' AND p.proname = 'current_tenant' AND p.pronargs = 0`,
  );
  const f = fn.rows[0];
  if (f === undefined) add('current-tenant-function', 'app.current_tenant()', 'missing');
  else if (
    f.body !== CURRENT_TENANT_BODY ||
    f.volatility !== 's' ||
    f.lang !== 'sql' ||
    f.returns !== 'uuid'
  )
    add(
      'current-tenant-function',
      'app.current_tenant()',
      `body/volatility/language differ from the §6.2.1 template`,
    );

  // tenant columns outside the RLS plane
  const tenantColumns = await client.query<{ schema: string; name: string }>(
    `SELECT n.nspname AS schema, c.relname AS name
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE a.attname = 'tenant_id' AND NOT a.attisdropped AND a.attnum > 0 AND c.relkind IN ('r', 'p')
        AND n.nspname NOT IN ('app', 'control', ${IGNORED_SCHEMAS.map((s) => `'${s}'`).join(', ')})
      ORDER BY 1, 2`,
  );
  for (const r of tenantColumns.rows)
    add(
      r.schema === 'ref' ? 'ref-has-tenant-id' : 'tenant-data-outside-app',
      `${r.schema}.${r.name}`,
      r.schema === 'ref'
        ? 'ref tables are global and carry no tenant_id'
        : 'tenant data must live in app (RLS) or control (allowlisted)',
    );

  return violations;
}
