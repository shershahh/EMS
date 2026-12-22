// Configuration hierarchy (R0 LLD §6.6): namespace registry and value resolution. Pure: no I/O.
//   Precedence USER -> ORG_UNIT (nearest ancestor first) -> LOCATION -> LEGAL_ENTITY -> TENANT -> L1 -> L0.
//   L1 is a ceiling: when a namespace is entitlement-bound and the tenant lacks the module, every key
//   resolves to its L0 default (downgrade keeps stored values; re-enable restores them).

export const CONFIG_SCOPE_TYPES = [
  'TENANT',
  'LEGAL_ENTITY',
  'LOCATION',
  'ORG_UNIT',
  'USER',
] as const;
export type ConfigScopeType = (typeof CONFIG_SCOPE_TYPES)[number];

/** `app.config_values` CHECKs (DB-036). */
export const NAMESPACE_PATTERN = /^[a-z][a-z0-9_]{1,40}$/;
export const KEY_PATTERN = /^[a-z][a-z0-9_.]{1,80}$/;
export const MAX_VALUE_BYTES = 16_384;

/** Structural subset of a Zod schema (`z.ZodType#safeParse`); no Zod dependency in this package. */
export interface ConfigValueSchema {
  safeParse(
    value: unknown,
  ): { success: true; data: unknown } | { success: false; error: { message: string } };
}

/** L0 registration `{ key, schema, allowedScopes[], entitlement?, piiAllowed: false }` plus its default. */
export interface ConfigKeyDefinition {
  readonly namespace: string;
  readonly key: string;
  readonly schema: ConfigValueSchema;
  /** Stored as `schema_version` on every write. */
  readonly schemaVersion: number;
  /** L0 code default; must satisfy `schema`. */
  readonly defaultValue: unknown;
  readonly allowedScopes: readonly ConfigScopeType[];
  /** `ref.modules.code` this key is bound to (L1 ceiling). */
  readonly entitlement?: string;
  /** Always false in R0; registering `true` is refused. */
  readonly piiAllowed?: false;
}

export class ConfigRegistry {
  private readonly byNamespace = new Map<string, Map<string, ConfigKeyDefinition>>();

  register(def: ConfigKeyDefinition): this {
    if (!NAMESPACE_PATTERN.test(def.namespace)) throw new TypeError('invalid config namespace');
    if (!KEY_PATTERN.test(def.key)) throw new TypeError('invalid config key');
    if ((def.piiAllowed as boolean | undefined) === true)
      throw new TypeError('piiAllowed must be false in R0');
    if (def.allowedScopes.length === 0 || def.allowedScopes.some((s) => !isScopeType(s)))
      throw new TypeError('allowedScopes must be a non-empty subset of the scope types');
    if (!Number.isInteger(def.schemaVersion) || def.schemaVersion < 1)
      throw new TypeError('schemaVersion must be an integer >= 1');
    if (!def.schema.safeParse(def.defaultValue).success)
      throw new TypeError(`default of ${def.namespace}.${def.key} violates its schema`);
    let keys = this.byNamespace.get(def.namespace);
    if (!keys) this.byNamespace.set(def.namespace, (keys = new Map()));
    if (keys.has(def.key)) throw new TypeError(`${def.namespace}.${def.key} already registered`);
    keys.set(def.key, def);
    return this;
  }

  has(namespace: string): boolean {
    return this.byNamespace.has(namespace);
  }

  get(namespace: string, key: string): ConfigKeyDefinition | undefined {
    return this.byNamespace.get(namespace)?.get(key);
  }

  keysOf(namespace: string): readonly ConfigKeyDefinition[] {
    return [...(this.byNamespace.get(namespace)?.values() ?? [])];
  }

  namespaces(): readonly string[] {
    return [...this.byNamespace.keys()];
  }
}

export const isScopeType = (v: unknown): v is ConfigScopeType =>
  (CONFIG_SCOPE_TYPES as readonly unknown[]).includes(v);

export interface ScopeRef {
  readonly type: ConfigScopeType;
  readonly id: string | null;
}

export interface ConfigRow {
  readonly id: string;
  readonly namespace: string;
  readonly key: string;
  readonly scopeType: ConfigScopeType;
  readonly scopeId: string | null;
  readonly value: unknown;
  readonly schemaVersion: number;
  /** YYYY-MM-DD */
  readonly effectiveFrom: string;
  /** YYYY-MM-DD, exclusive; null = open ended. */
  readonly effectiveTo: string | null;
  readonly version: number;
}

export interface ResolvedValue {
  readonly value: unknown;
  /** L0 = code default, L2 = stored `app.config_values` row (L1 only ever lowers a key to L0). */
  readonly source: 'L0' | 'L2';
  readonly scope?: ScopeRef;
}

export interface ResolvedConfig {
  readonly namespace: string;
  readonly values: Readonly<Record<string, ResolvedValue>>;
}

const sameScope = (row: ConfigRow, s: ScopeRef): boolean =>
  row.scopeType === s.type && (row.scopeId ?? null) === (s.id ?? null);

const inEffect = (row: ConfigRow, asOf: string): boolean =>
  row.effectiveFrom <= asOf && (row.effectiveTo === null || asOf < row.effectiveTo);

/** `chain` is ordered most specific first and must end with `{type:'TENANT'}`. */
export function resolveKey(
  def: ConfigKeyDefinition,
  rows: readonly ConfigRow[],
  chain: readonly ScopeRef[],
  asOf: string,
  entitled: boolean,
): ResolvedValue {
  if (entitled)
    for (const scope of chain) {
      const hit = rows.find(
        (r) =>
          r.namespace === def.namespace &&
          r.key === def.key &&
          sameScope(r, scope) &&
          inEffect(r, asOf),
      );
      if (hit) return { value: hit.value, source: 'L2', scope };
    }
  return { value: def.defaultValue, source: 'L0' };
}

// ---- PII rejection (piiAllowed is always false in R0) -------------------------------------------------

const PII_PATTERNS: readonly [string, RegExp][] = [
  ['e-mail address', /[^\s@]+@[^\s@]+\.[^\s@]+/],
  ['PAN', /\b[A-Z]{5}[0-9]{4}[A-Z]\b/],
  ['Aadhaar number', /\b\d{4}\s?\d{4}\s?\d{4}\b/],
  ['phone number', /(?:\+91[\s-]?)?\b[6-9]\d{9}\b/],
];

/** Name of the first PII shape found anywhere in `value` (strings and object keys), else null. */
export function findPii(value: unknown, depth = 0): string | null {
  if (depth > 12) return null;
  if (typeof value === 'string') {
    for (const [name, re] of PII_PATTERNS) if (re.test(value)) return name;
    return null;
  }
  if (Array.isArray(value)) {
    for (const v of value) {
      const hit = findPii(v, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (typeof value === 'object' && value !== null) {
    for (const [k, v] of Object.entries(value)) {
      const hit = findPii(k, depth + 1) ?? findPii(v, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}
