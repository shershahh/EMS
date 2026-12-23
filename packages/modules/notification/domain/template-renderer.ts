// Notification template rendering (R0 LLD §5.4.11 "Templates", §11.2; TEST-037).
//   * logic-less Mustache [LLD-DECISION], no helpers that execute code;
//   * variables whitelisted per template (`ref.notification_templates.variables`);
//   * HTML email is escaped by default;
//   * locale: recipient `persons.locale` → tenant default → `en`.
// [DERIVED, CONF-IMPL-R0-08] mechanical choices, owner to ratify:
//   * engine = mustache.js 4.2.0 (a Mustache implementation; no lambdas are ever passed in);
//   * allowed tags: variables `{{x}}`, sections `{{#x}}…{{/x}}` / `{{^x}}…{{/x}}` and comments;
//     partials `{{> x}}` and delimiter changes `{{=…=}}` are refused (no partial store, no syntax games);
//   * unescaped tags `{{{x}}}` / `{{& x}}` are refused in EMAIL bodies (escaping is the default and the
//     only mode for HTML email); EMAIL subjects, PUSH_WEB and IN_APP are plain text, rendered unescaped;
//   * a reference `a.b` is checked by its first segment `a`.
import Mustache from 'mustache';

export type Channel = 'EMAIL' | 'PUSH_WEB' | 'IN_APP';
export type Locale = 'en' | 'hi';
export const LOCALES: readonly Locale[] = ['en', 'hi'];

export class TemplateError extends Error {
  constructor(
    readonly reason:
      | 'SYNTAX'
      | 'FORBIDDEN_TAG'
      | 'UNDECLARED_VARIABLE'
      | 'UNKNOWN_VARIABLE'
      | 'BODY_TOO_LONG'
      | 'NO_LOCALE',
    message: string,
  ) {
    super(message);
    this.name = 'TemplateError';
  }
}

/** DB-044 `CHECK (length(body) <= 20000)`. */
export const MAX_BODY_LENGTH = 20_000;

type Token = [string, string, number, number, Token[]?, ...unknown[]];

function walk(
  tokens: Token[],
  visit: (type: string, value: string, depth: number) => void,
  depth = 0,
): void {
  for (const t of tokens) {
    visit(t[0], t[1], depth);
    if (Array.isArray(t[4])) walk(t[4], visit, depth + 1);
  }
}

/** Parses a template and returns the variable names it references (first path segment). */
export function referencedVariables(source: string, { email = false } = {}): Set<string> {
  let tokens: Token[];
  try {
    tokens = Mustache.parse(source) as unknown as Token[];
  } catch (e) {
    throw new TemplateError('SYNTAX', (e as Error).message);
  }
  const names = new Set<string>();
  // Names inside a section may be fields of the section item, so only top-level names are checked
  // against the whitelist; the render view holds whitelisted keys only, so nothing else is reachable.
  const note = (value: string, depth: number) => {
    if (depth === 0 && value !== '.') names.add(value.split('.')[0]!);
  };
  walk(tokens, (type, value, depth) => {
    switch (type) {
      case 'text':
      case '!':
        return;
      case 'name':
      case '#':
      case '^':
        note(value, depth);
        return;
      case '&':
      case '{':
        if (email)
          throw new TemplateError(
            'FORBIDDEN_TAG',
            'unescaped tags are not allowed in email bodies',
          );
        note(value, depth);
        return;
      default:
        throw new TemplateError('FORBIDDEN_TAG', `template tag "${type}" is not allowed`);
    }
  });
  return names;
}

export interface TemplateContent {
  channel: Channel;
  subject: string | null;
  body: string;
  /** Declared variables of the ref template (whitelist). */
  variables: readonly string[];
}

/** Publish / override-time check: syntax, allowed tags, every reference declared, body length. */
export function validateTemplate(t: TemplateContent): void {
  if (t.body.length > MAX_BODY_LENGTH)
    throw new TemplateError('BODY_TOO_LONG', `body exceeds ${MAX_BODY_LENGTH} characters`);
  const declared = new Set(t.variables);
  const refs = [
    ...referencedVariables(t.body, { email: t.channel === 'EMAIL' }),
    ...(t.subject === null ? [] : referencedVariables(t.subject)),
  ];
  for (const name of refs)
    if (!declared.has(name))
      throw new TemplateError('UNDECLARED_VARIABLE', `template uses undeclared variable "${name}"`);
}

/** Rejects request variables that the template does not declare (whitelist). */
export function assertWhitelisted(
  vars: Record<string, unknown>,
  declared: readonly string[],
): void {
  const allowed = new Set(declared);
  for (const [k, v] of Object.entries(vars)) {
    if (!allowed.has(k))
      throw new TemplateError('UNKNOWN_VARIABLE', `variable "${k}" is not declared`);
    // Mustache would CALL a function value (lambda): never allowed ("no helpers that execute code").
    if (!isPlainData(v))
      throw new TemplateError('UNKNOWN_VARIABLE', `variable "${k}" must be plain JSON data`);
  }
}

function isPlainData(v: unknown): boolean {
  if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) return true;
  if (Array.isArray(v)) return v.every(isPlainData);
  if (typeof v === 'object') {
    const proto = Object.getPrototypeOf(v) as unknown;
    return (proto === Object.prototype || proto === null) && Object.values(v).every(isPlainData);
  }
  return false;
}

const plain = (s: string) => s;

export interface Rendered {
  subject: string | null;
  body: string;
}

/** Renders a validated template. EMAIL bodies are HTML-escaped; everything else is plain text. */
export function renderTemplate(t: TemplateContent, vars: Record<string, unknown>): Rendered {
  validateTemplate(t);
  assertWhitelisted(vars, t.variables);
  // Own data object (no prototype) so a template can never reach inherited properties.
  const view = Object.assign(Object.create(null) as Record<string, unknown>, vars);
  const config = (escape: (s: string) => string) => ({
    escape,
    tags: ['{{', '}}'] as [string, string],
  });
  const body =
    t.channel === 'EMAIL'
      ? Mustache.render(t.body, view, {}, config(Mustache.escape))
      : Mustache.render(t.body, view, {}, config(plain));
  const subject = t.subject === null ? null : Mustache.render(t.subject, view, {}, config(plain));
  return { subject, body };
}

/** recipient locale → tenant default → `en`, restricted to the locales a template exists in. */
export function chooseLocale(
  available: readonly string[],
  recipient: string | null | undefined,
  tenantDefault: string | null | undefined,
): Locale {
  for (const l of [recipient, tenantDefault, 'en'])
    if (l && (LOCALES as readonly string[]).includes(l) && available.includes(l))
      return l as Locale;
  throw new TemplateError(
    'NO_LOCALE',
    'no template locale matches recipient, tenant default or en',
  );
}
