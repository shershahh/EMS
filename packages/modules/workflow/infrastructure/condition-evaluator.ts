// ConditionEvaluator / ConditionCompiler adapter (R0 LLD §11.1 Conditions, TEST-035; D-13).
//
// CEL via `cel-js` 0.8.2, JSONLogic via `json-logic-js` 2.0.5. Sandbox design:
//  * No `eval` / `Function` anywhere in this file. cel-js 0.8.2 ships only `has` and `size` as functions and
//    we pass none, so no host function is reachable; any other call fails ("Macros ... not recognized").
//    cel-js has no `timestamp`/`duration` helpers in 0.8.2 (CONF candidate, see report); none are invented.
//  * json-logic-js: operations are whitelisted by a pre-walk of the rule tree; `add_operation` is never
//    called here and any operator outside the whitelist (including `log`, `map`, `filter`, `reduce`, `all`,
//    `none`, `some`, dotted method-path operators and registered custom operations) is rejected.
//  * Context is deep-copied into null-prototype plain data (depth/size capped) so `constructor`,
//    `__proto__` and other inherited properties are unreachable and only JSON-like values get in.
//  * Step budget (1 000): counted by a pre-walk BEFORE evaluation. CEL: one step per non-punctuation token
//    of the parsed CST (literals, identifiers, operators, macro names). JSONLogic: one step per node (operator
//    or literal) of the rule tree. Collection macros (all/exists/exists_one/filter/map) are rejected for CEL,
//    and iteration operators for JSONLogic, so evaluation work is bounded by the static step count.
//  * Time budget (10 ms): both engines are synchronous and cannot be pre-empted, so the wall clock is checked
//    after evaluation and an over-budget run is a failure (fail closed). Static step bounds keep the
//    unpreemptable window small; expression length is also capped.

import { createRequire } from 'node:module';
import { evaluate as celEvaluate, parse as celParse } from 'cel-js';
import type * as JsonLogicApi from 'json-logic-js';
import type { ConditionEvaluator } from '../ports/runtime.js';
import type { ConditionCompiler } from '../ports/index.js';

export const CONDITION_STEP_BUDGET = 1000;
export const CONDITION_TIME_BUDGET_MS = 10;
const MAX_EXPRESSION_CHARS = 4096;
const MAX_CONTEXT_DEPTH = 16;
const MAX_CONTEXT_NODES = 10_000;

export type ConditionErrorCode =
  | 'PARSE_ERROR'
  | 'FORBIDDEN'
  | 'STEP_BUDGET_EXCEEDED'
  | 'TIME_BUDGET_EXCEEDED'
  | 'EVALUATION_ERROR'
  | 'NOT_BOOLEAN'
  | 'INVALID_CONTEXT';

/** Typed failure of a condition; the runtime treats any throw as instance FAILED (CONDITION_ERROR). */
export class ConditionEvaluationError extends Error {
  constructor(
    readonly code: ConditionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ConditionEvaluationError';
  }
}

const jsonLogic = createRequire(import.meta.url)('json-logic-js') as typeof JsonLogicApi;

// --- JSONLogic ---------------------------------------------------------------------------------------------

/** Pure, non-iterating, non-host operators. Excluded on purpose: log, map, filter, reduce, all, none, some. */
const JSONLOGIC_OPERATORS: ReadonlySet<string> = new Set([
  'var',
  'missing',
  'missing_some',
  'if',
  '?:',
  '==',
  '===',
  '!=',
  '!==',
  '!',
  '!!',
  'or',
  'and',
  '>',
  '>=',
  '<',
  '<=',
  'max',
  'min',
  '+',
  '-',
  '*',
  '/',
  '%',
  'in',
  'cat',
  'substr',
  'merge',
]);

function checkJsonLogic(node: unknown, counter: { steps: number }, depth: number): void {
  if (++counter.steps > CONDITION_STEP_BUDGET)
    throw new ConditionEvaluationError('STEP_BUDGET_EXCEEDED', 'condition exceeds the step budget');
  if (depth > MAX_CONTEXT_DEPTH * 2)
    throw new ConditionEvaluationError('STEP_BUDGET_EXCEEDED', 'condition nests too deeply');
  if (Array.isArray(node)) {
    for (const el of node) checkJsonLogic(el, counter, depth + 1);
    return;
  }
  if (node !== null && typeof node === 'object') {
    const keys = Object.keys(node);
    if (keys.length !== 1)
      throw new ConditionEvaluationError(
        'FORBIDDEN',
        'a JSONLogic operation must have exactly one key',
      );
    const op = keys[0]!;
    if (!JSONLOGIC_OPERATORS.has(op))
      throw new ConditionEvaluationError('FORBIDDEN', `JSONLogic operator "${op}" is not allowed`);
    checkJsonLogic((node as Record<string, unknown>)[op], counter, depth + 1);
    return;
  }
  if (typeof node === 'function' || typeof node === 'bigint' || typeof node === 'symbol')
    throw new ConditionEvaluationError('FORBIDDEN', 'unsupported JSONLogic literal');
}

function parseJsonLogic(expression: string): unknown {
  if (expression.length > MAX_EXPRESSION_CHARS)
    throw new ConditionEvaluationError('PARSE_ERROR', 'expression is too long');
  let rule: unknown;
  try {
    rule = JSON.parse(expression) as unknown;
  } catch {
    throw new ConditionEvaluationError('PARSE_ERROR', 'JSONLogic expression is not valid JSON');
  }
  checkJsonLogic(rule, { steps: 0 }, 0);
  return rule;
}

// --- CEL ----------------------------------------------------------------------------------------------------

interface CstNodeLike {
  readonly name?: string;
  readonly children: Record<string, ReadonlyArray<CstNodeLike | CstTokenLike>>;
}
interface CstTokenLike {
  readonly image: string;
}
const isNode = (v: CstNodeLike | CstTokenLike): v is CstNodeLike => 'children' in v;
const PUNCTUATION_KEY = /^(Open|Close)|Comma|Colon|^Dot$|^Semicolon$/;
const CEL_FUNCTIONS: ReadonlySet<string> = new Set(['has', 'size']);

function checkCel(node: CstNodeLike, counter: { steps: number }): void {
  for (const [key, items] of Object.entries(node.children)) {
    for (const item of items) {
      if (isNode(item)) {
        checkCel(item, counter);
        continue;
      }
      if (PUNCTUATION_KEY.test(key)) continue;
      if (++counter.steps > CONDITION_STEP_BUDGET)
        throw new ConditionEvaluationError(
          'STEP_BUDGET_EXCEEDED',
          'condition exceeds the step budget',
        );
    }
  }
  if (node.name === 'macrosExpression') {
    const image = node.children['Identifier']?.[0];
    if (!image || isNode(image) || !CEL_FUNCTIONS.has(image.image))
      throw new ConditionEvaluationError('FORBIDDEN', 'CEL function is not allowed');
  }
  if (node.name === 'identifierDotExpression' && node.children['OpenParenthesis'])
    throw new ConditionEvaluationError(
      'FORBIDDEN',
      'CEL method and collection macro calls are not allowed',
    );
}

function parseCel(expression: string): unknown {
  if (expression.length > MAX_EXPRESSION_CHARS)
    throw new ConditionEvaluationError('PARSE_ERROR', 'expression is too long');
  let parsed: ReturnType<typeof celParse>;
  try {
    parsed = celParse(expression);
  } catch {
    throw new ConditionEvaluationError('PARSE_ERROR', 'CEL expression could not be parsed');
  }
  if (!parsed.isSuccess)
    throw new ConditionEvaluationError('PARSE_ERROR', 'CEL expression could not be parsed');
  checkCel(parsed.cst as unknown as CstNodeLike, { steps: 0 });
  return parsed.cst;
}

// --- shared ------------------------------------------------------------------------------------------------

/** Deep copy into null-prototype plain data; rejects non-JSON values, cycles (depth cap) and oversize input. */
function sanitizeContext(input: Record<string, unknown>): Record<string, unknown> {
  const budget = { nodes: 0 };
  const copy = (value: unknown, depth: number): unknown => {
    if (++budget.nodes > MAX_CONTEXT_NODES || depth > MAX_CONTEXT_DEPTH)
      throw new ConditionEvaluationError(
        'INVALID_CONTEXT',
        'condition context is too large or too deep',
      );
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') {
      if (!Number.isFinite(value))
        throw new ConditionEvaluationError('INVALID_CONTEXT', 'non-finite number');
      return value;
    }
    if (Array.isArray(value)) return value.map((v) => copy(v, depth + 1));
    if (typeof value === 'object') {
      const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      for (const [k, v] of Object.entries(value)) {
        if (v === undefined) continue;
        if (k === '__proto__') continue;
        out[k] = copy(v, depth + 1);
      }
      return out;
    }
    throw new ConditionEvaluationError(
      'INVALID_CONTEXT',
      'condition context holds a non-JSON value',
    );
  };
  return copy(input, 0) as Record<string, unknown>;
}

/** Throws ConditionEvaluationError for any syntax, whitelist or budget violation (no evaluation). */
export function validateConditionExpression(
  language: 'CEL' | 'JSONLOGIC',
  expression: string,
): void {
  if (language === 'CEL') parseCel(expression);
  else parseJsonLogic(expression);
}

/** Monotonic millisecond clock used to enforce the time budget; injectable so tests are deterministic (PERF-R0-02). */
export type MonotonicClock = () => number;

export class SandboxedConditionEvaluator implements ConditionEvaluator, ConditionCompiler {
  private readonly now: MonotonicClock;

  constructor(options: { now?: MonotonicClock } = {}) {
    this.now = options.now ?? (() => performance.now());
    // The 10 ms budget is enforced on wall clock, so the first call of each engine (cold JIT, lazy module init) could
    // trip it and fail a legitimate condition closed. Warm both engines once; failures here are irrelevant.
    // (Skipped when a clock is injected: the budget is then not wall-clock dependent.)
    const warmUps = options.now ? 0 : 20;
    for (let i = 0; i < warmUps; i++) {
      try {
        this.evaluate({ language: 'CEL', expression: '1 == 1', context: {} });
      } catch {
        /* warm-up only */
      }
      try {
        this.evaluate({ language: 'JSONLOGIC', expression: '{"==":[1,1]}', context: {} });
      } catch {
        /* warm-up only */
      }
    }
  }

  evaluate(input: {
    language: 'CEL' | 'JSONLOGIC';
    expression: string;
    context: Record<string, unknown>;
  }): boolean {
    const prepared =
      input.language === 'CEL' ? parseCel(input.expression) : parseJsonLogic(input.expression);
    const context = sanitizeContext(input.context);
    const started = this.now();
    let result: unknown;
    try {
      result =
        input.language === 'CEL'
          ? celEvaluate(prepared as never, context)
          : (jsonLogic.apply(prepared as never, context) as unknown);
    } catch {
      // Engine messages can echo context values; keep them out of the typed error.
      throw new ConditionEvaluationError('EVALUATION_ERROR', 'condition evaluation failed');
    }
    if (this.now() - started > CONDITION_TIME_BUDGET_MS)
      throw new ConditionEvaluationError(
        'TIME_BUDGET_EXCEEDED',
        'condition exceeded the time budget',
      );
    if (input.language === 'JSONLOGIC') return jsonLogic.truthy(result);
    if (typeof result !== 'boolean')
      throw new ConditionEvaluationError('NOT_BOOLEAN', 'CEL condition must evaluate to a boolean');
    return result;
  }

  /** Rule 8: syntax, whitelist and step budget only; no context-schema typing in R0 (see report). */
  compile(input: {
    language: 'CEL' | 'JSONLOGIC';
    expression: string;
    subjectType: string;
  }): { ok: true } | { ok: false; message: string } {
    try {
      validateConditionExpression(input.language, input.expression);
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        message: e instanceof ConditionEvaluationError ? e.message : 'invalid expression',
      };
    }
  }
}
