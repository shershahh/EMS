// LLD-R0-TEST-035 (security/unit, workflow half): CEL / JSONLogic sandbox — no host access, operator whitelist,
// 1000-step budget, 4096-char cap, hostile context. TEST-031 neighbour (publish-time rule 8 compile()).
import { describe, expect, it } from 'vitest';
import {
  CONDITION_STEP_BUDGET,
  CONDITION_TIME_BUDGET_MS,
  ConditionEvaluationError,
  SandboxedConditionEvaluator,
  validateConditionExpression,
  type ConditionErrorCode,
} from '../public/index.js';

// Deterministic clock (PERF-R0-02): elapsed time is always 0, so the suite never depends on runner speed.
// The time budget itself is exercised with an explicit scripted clock in 'time budget' below.
const ev = new SandboxedConditionEvaluator({ now: () => 0 });
const cel = (expression: string, context: Record<string, unknown> = {}): boolean =>
  ev.evaluate({ language: 'CEL', expression, context });
const jl = (rule: unknown, context: Record<string, unknown> = {}): boolean =>
  ev.evaluate({ language: 'JSONLOGIC', expression: JSON.stringify(rule), context });

function codeOf(fn: () => unknown): ConditionErrorCode | 'NO_THROW' | 'OTHER' {
  try {
    fn();
  } catch (e) {
    return e instanceof ConditionEvaluationError ? e.code : 'OTHER';
  }
  return 'NO_THROW';
}

describe('constants', () => {
  it('match LLD §11.1 budgets', () => {
    expect(CONDITION_STEP_BUDGET).toBe(1000);
    expect(CONDITION_TIME_BUDGET_MS).toBe(10);
  });
});

describe('CEL — allowed surface', () => {
  it('evaluates comparisons and boolean logic over the context', () => {
    expect(cel('grade == "A" && days > 3', { grade: 'A', days: 5 })).toBe(true);
    expect(cel('grade == "A" && days > 3', { grade: 'B', days: 5 })).toBe(false);
    expect(cel('!(days < 3) || false', { days: 1 })).toBe(false);
  });

  it('allows has() and size() only', () => {
    expect(cel('has(emp.grade)', { emp: { grade: 'A' } })).toBe(true);
    expect(cel('has(emp.grade)', { emp: {} })).toBe(false);
    expect(cel('size(items) == 2', { items: [1, 2] })).toBe(true);
    expect(cel('size(name) == 3', { name: 'abc' })).toBe(true);
  });

  it('requires a boolean result (NOT_BOOLEAN) — no truthiness coercion', () => {
    expect(codeOf(() => cel('1 + 2'))).toBe('NOT_BOOLEAN');
    expect(codeOf(() => cel('"yes"'))).toBe('NOT_BOOLEAN');
  });
});

describe('CEL — sandbox rejections (no host access)', () => {
  it.each([
    ['unknown function', 'exec("ls")'],
    ['process access attempt', 'process.exit(1)'],
    ['method call on string', '"abc".startsWith("a")'],
    ['method call on value', 'name.contains("a")'],
    ['collection macro exists', 'items.exists(i, i > 1)'],
    ['collection macro all', 'items.all(i, i > 1)'],
    ['collection macro filter', 'items.filter(i, i > 1).size() > 0'],
    ['collection macro map', 'items.map(i, i + 1).size() > 0'],
    ['timestamp helper', 'timestamp("2026-01-01T00:00:00Z") > timestamp("2025-01-01T00:00:00Z")'],
    ['global function with non-whitelisted name', 'matches(name, "a.*")'],
  ])('rejects %s', (_label, expr) => {
    const c = codeOf(() => cel(expr, { name: 'abc', items: [1, 2, 3] }));
    expect(['FORBIDDEN', 'PARSE_ERROR', 'EVALUATION_ERROR']).toContain(c);
    expect(c).not.toBe('NO_THROW');
  });

  it('reports FORBIDDEN (not a silent pass) for a non-whitelisted function call', () => {
    expect(codeOf(() => cel('exec("ls")'))).toBe('FORBIDDEN');
  });

  it('cannot reach prototype members through the context', () => {
    expect(codeOf(() => cel('has(constructor)', {}))).not.toBe('NO_THROW');
    // `__proto__` is dropped from the copied context, `constructor` is not an own key.
    const r = (() => {
      try {
        return cel('has(a.constructor)', { a: { x: 1 } });
      } catch (e) {
        return e instanceof ConditionEvaluationError ? e.code : 'OTHER';
      }
    })();
    expect(r === false || r === 'EVALUATION_ERROR').toBe(true);
  });

  it('syntax errors are PARSE_ERROR', () => {
    expect(codeOf(() => cel('days >'))).toBe('PARSE_ERROR');
    expect(codeOf(() => cel('((('))).toBe('PARSE_ERROR');
    expect(codeOf(() => cel(''))).toBe('PARSE_ERROR');
  });

  it('a runtime error (missing variable) is EVALUATION_ERROR and does not echo context values', () => {
    let msg = '';
    let code = '';
    try {
      cel('missing > 1', { secret: 'S3CR3T-VALUE' });
    } catch (e) {
      code = (e as ConditionEvaluationError).code;
      msg = (e as Error).message;
    }
    expect(code).toBe('EVALUATION_ERROR');
    expect(msg).not.toContain('S3CR3T-VALUE');
  });
});

describe('CEL — budgets', () => {
  it('accepts an expression of exactly 4096 characters', () => {
    const expr = 'true' + ' '.repeat(4096 - 4);
    expect(expr.length).toBe(4096);
    expect(cel(expr)).toBe(true);
  });

  it('rejects 4097 characters (PARSE_ERROR) before parsing', () => {
    const expr = 'true' + ' '.repeat(4097 - 4);
    expect(codeOf(() => cel(expr))).toBe('PARSE_ERROR');
  });

  it('rejects an expression above the 1000-step budget (STEP_BUDGET_EXCEEDED)', () => {
    // 700 literals + 699 operators = 1399 tokens, < 4096 chars.
    const expr = Array.from({ length: 700 }, () => '1').join('+') + ' == 700';
    expect(expr.length).toBeLessThan(4096);
    expect(codeOf(() => cel(expr))).toBe('STEP_BUDGET_EXCEEDED');
  });

  it('accepts a moderately long expression below the budget', () => {
    const expr = Array.from({ length: 100 }, () => '1').join('+') + ' == 100';
    expect(cel(expr)).toBe(true);
  });
});

describe('time budget (injected clock — deterministic)', () => {
  // The evaluator reads the clock exactly twice per evaluate(): before and after the engine runs.
  const scripted = (...ticks: number[]): SandboxedConditionEvaluator => {
    const queue = [...ticks];
    return new SandboxedConditionEvaluator({ now: () => queue.shift() ?? Number.NaN });
  };
  const run = (e: SandboxedConditionEvaluator, language: 'CEL' | 'JSONLOGIC'): boolean =>
    e.evaluate({
      language,
      expression: language === 'CEL' ? '1 == 1' : '{"==":[1,1]}',
      context: {},
    });

  it.each(['CEL', 'JSONLOGIC'] as const)('%s: exactly the budget is accepted', (language) => {
    expect(run(scripted(100, 100 + CONDITION_TIME_BUDGET_MS), language)).toBe(true);
  });

  it.each(['CEL', 'JSONLOGIC'] as const)(
    '%s: beyond the budget fails closed with TIME_BUDGET_EXCEEDED',
    (language) => {
      expect(codeOf(() => run(scripted(100, 100 + CONDITION_TIME_BUDGET_MS + 0.5), language))).toBe(
        'TIME_BUDGET_EXCEEDED',
      );
    },
  );

  it('the default clock is real: construction without options still evaluates', () => {
    expect(
      new SandboxedConditionEvaluator().evaluate({
        language: 'CEL',
        expression: 'true',
        context: {},
      }),
    ).toBe(true);
  });
});

describe('JSONLogic — operator whitelist', () => {
  it('evaluates allowed operators', () => {
    expect(jl({ '>': [{ var: 'days' }, 3] }, { days: 5 })).toBe(true);
    expect(
      jl({ and: [{ '==': [{ var: 'g' }, 'A'] }, { '<': [{ var: 'd' }, 10] }] }, { g: 'A', d: 4 }),
    ).toBe(true);
    expect(jl({ in: ['a', ['a', 'b']] })).toBe(true);
    expect(jl({ if: [{ var: 'x' }, true, false] }, { x: 1 })).toBe(true);
    expect(jl({ '==': [{ cat: ['a', 'b'] }, 'ab'] })).toBe(true);
    expect(jl({ missing: ['a'] }, { a: 1 })).toBe(false);
    expect(jl({ '!!': [{ var: 'x' }] }, { x: [] })).toBe(false);
  });

  it('uses JSONLogic truthiness for the result', () => {
    expect(jl({ var: 'a' }, { a: 0 })).toBe(false);
    expect(jl({ var: 'a' }, { a: 'x' })).toBe(true);
    expect(jl({ var: 'a' }, { a: [] })).toBe(false);
  });

  it.each([
    'log',
    'map',
    'filter',
    'reduce',
    'all',
    'none',
    'some',
    'add_operation',
    'constructor',
    'toString',
    'a.b',
  ])('rejects operator %s as FORBIDDEN', (op) => {
    expect(codeOf(() => jl({ [op]: [{ var: 'items' }, 1] }, { items: [1, 2] }))).toBe('FORBIDDEN');
  });

  it('rejects an object with zero or several keys', () => {
    expect(codeOf(() => jl({}))).toBe('FORBIDDEN');
    expect(codeOf(() => jl({ '==': [1, 1], '!=': [1, 2] }))).toBe('FORBIDDEN');
  });

  it('rejects a forbidden operator nested inside an allowed one', () => {
    expect(codeOf(() => jl({ and: [true, { map: [[1], { var: '' }] }] }))).toBe('FORBIDDEN');
  });

  it('rejects invalid JSON (PARSE_ERROR)', () => {
    expect(
      codeOf(() => ev.evaluate({ language: 'JSONLOGIC', expression: '{nope', context: {} })),
    ).toBe('PARSE_ERROR');
  });

  it('enforces the 4096-character cap', () => {
    const pad = (n: number): string => JSON.stringify({ '==': [{ cat: ['x'.repeat(n)] }, 'y'] });
    const base = pad(0).length;
    const ok = pad(4096 - base);
    const over = pad(4096 - base + 1);
    expect(ok.length).toBe(4096);
    expect(over.length).toBe(4097);
    expect(codeOf(() => ev.evaluate({ language: 'JSONLOGIC', expression: ok, context: {} }))).toBe(
      'NO_THROW',
    );
    expect(
      codeOf(() => ev.evaluate({ language: 'JSONLOGIC', expression: over, context: {} })),
    ).toBe('PARSE_ERROR');
  });

  it('enforces the 1000-step budget', () => {
    const under = { '==': [{ '+': Array.from({ length: 500 }, () => 1) }, 500] };
    expect(jl(under)).toBe(true);
    const over = { '+': Array.from({ length: 1001 }, () => 1) };
    expect(codeOf(() => jl(over))).toBe('STEP_BUDGET_EXCEEDED');
  });

  it('bounds nesting depth', () => {
    let rule: unknown = true;
    for (let i = 0; i < 100; i++) rule = { '!': [rule] };
    expect(codeOf(() => jl(rule))).toBe('STEP_BUDGET_EXCEEDED');
  });

  it('cannot read prototype members through var', () => {
    expect(jl({ var: 'constructor' }, { a: 1 })).toBe(false);
    expect(jl({ var: '__proto__' }, { a: 1 })).toBe(false);
    expect(jl({ var: 'a.constructor' }, { a: { x: 1 } })).toBe(false);
    expect(jl({ var: 'toString' }, {})).toBe(false);
  });
});

describe('hostile / invalid context', () => {
  it.each([
    ['bigint', { n: 10n }],
    ['function', { f: () => 1 }],
    ['symbol', { s: Symbol('x') }],
    ['NaN', { n: Number.NaN }],
    ['Infinity', { n: Number.POSITIVE_INFINITY }],
  ])('rejects a %s value (INVALID_CONTEXT)', (_l, ctx) => {
    expect(codeOf(() => jl({ var: 'n' }, ctx as Record<string, unknown>))).toBe('INVALID_CONTEXT');
  });

  it('rejects a cyclic / too-deep context', () => {
    const a: Record<string, unknown> = {};
    a['self'] = a;
    expect(codeOf(() => jl({ var: 'self' }, a))).toBe('INVALID_CONTEXT');
  });

  it('rejects an oversize context (> 10 000 nodes)', () => {
    expect(codeOf(() => jl({ var: 'a' }, { a: Array.from({ length: 10_001 }, () => 1) }))).toBe(
      'INVALID_CONTEXT',
    );
  });

  it('does not mutate the caller context and ignores an own __proto__ key', () => {
    const ctx = JSON.parse('{"a":1,"__proto__":{"polluted":true}}') as Record<string, unknown>;
    const before = JSON.stringify(ctx);
    expect(jl({ var: 'polluted' }, ctx)).toBe(false);
    expect(JSON.stringify(ctx)).toBe(before);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('skips undefined-valued keys', () => {
    expect(jl({ missing: ['a'] }, { a: undefined })).toBe(true);
  });
});

describe('compile() — publish rule 8 (ConditionCompiler)', () => {
  const compile = (language: 'CEL' | 'JSONLOGIC', expression: string) =>
    ev.compile({ language, expression, subjectType: 'leave.request' });

  it('accepts valid expressions without evaluating them', () => {
    expect(compile('CEL', 'days > 3')).toEqual({ ok: true });
    expect(compile('CEL', 'missing_var_never_evaluated > 3')).toEqual({ ok: true });
    expect(compile('JSONLOGIC', JSON.stringify({ '>': [{ var: 'days' }, 3] }))).toEqual({
      ok: true,
    });
  });

  it('rejects forbidden, malformed, oversize and over-budget expressions with a message', () => {
    for (const [lang, expr] of [
      ['CEL', 'exec("x")'],
      ['CEL', 'items.exists(i, i > 1)'],
      ['CEL', 'days >'],
      ['CEL', 'true' + ' '.repeat(5000)],
      ['JSONLOGIC', JSON.stringify({ log: [1] })],
      ['JSONLOGIC', '{bad'],
      ['JSONLOGIC', JSON.stringify({ '+': Array.from({ length: 1001 }, () => 1) })],
    ] as const) {
      const r = compile(lang, expr);
      expect(r.ok, `${lang}: ${expr.slice(0, 40)}`).toBe(false);
      if (!r.ok) expect(r.message.length).toBeGreaterThan(0);
    }
  });

  it('validateConditionExpression throws typed errors', () => {
    expect(
      codeOf(() => validateConditionExpression('JSONLOGIC', JSON.stringify({ map: [] }))),
    ).toBe('FORBIDDEN');
    expect(codeOf(() => validateConditionExpression('CEL', 'days > 3'))).toBe('NO_THROW');
  });
});
