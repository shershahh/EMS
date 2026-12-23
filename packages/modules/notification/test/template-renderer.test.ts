// Unit tests (no Docker): LLD-R0-TEST-037 — template escaping (HTML), variable whitelist,
// locale fallback hi → en (R0 LLD §11.2, §5.4.11).
import { describe, expect, it } from 'vitest';

import {
  chooseLocale,
  MAX_BODY_LENGTH,
  referencedVariables,
  renderTemplate,
  validateTemplate,
  type TemplateContent,
  type TemplateError,
} from '../public/index.js';

const email = (
  body: string,
  variables = ['name', 'link'],
  subject: string | null = 'Hi {{name}}',
) => ({ channel: 'EMAIL', subject, body, variables }) satisfies TemplateContent;
const reason = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as TemplateError).reason;
  }
  return 'OK';
};

describe('LLD-R0-TEST-037 template escaping (HTML email escaped by default)', () => {
  it('escapes variables in EMAIL bodies; subject and non-email channels stay plain text', () => {
    const vars = { name: '<script>alert(1)</script> & "Co"', link: 'https://x.invalid/?a=1&b=2' };
    const r = renderTemplate(email('<p>Hello {{name}}</p><a href="{{link}}">open</a>'), vars);
    expect(r.body).toBe(
      '<p>Hello &lt;script&gt;alert(1)&lt;&#x2F;script&gt; &amp; &quot;Co&quot;</p><a href="https:&#x2F;&#x2F;x.invalid&#x2F;?a&#x3D;1&amp;b&#x3D;2">open</a>',
    );
    expect(r.subject).toBe('Hi <script>alert(1)</script> & "Co"');
    const inApp = renderTemplate(
      { channel: 'IN_APP', subject: null, body: '{{name}} sent', variables: ['name'] },
      { name: 'A & B' },
    );
    expect(inApp).toEqual({ subject: null, body: 'A & B sent' });
  });

  it('refuses unescaped tags in EMAIL bodies, partials and delimiter changes anywhere', () => {
    expect(reason(() => validateTemplate(email('{{{name}}}')))).toBe('FORBIDDEN_TAG');
    expect(reason(() => validateTemplate(email('{{& name}}')))).toBe('FORBIDDEN_TAG');
    expect(reason(() => validateTemplate(email('{{> footer}}')))).toBe('FORBIDDEN_TAG');
    expect(reason(() => validateTemplate(email('{{=<% %>=}}<% name %>')))).toBe('FORBIDDEN_TAG');
    expect(reason(() => validateTemplate(email('{{#name}}unclosed')))).toBe('SYNTAX');
    // Plain-text channels may use unescaped tags (nothing to escape for).
    expect(
      reason(() =>
        validateTemplate({
          channel: 'PUSH_WEB',
          subject: null,
          body: '{{{name}}}',
          variables: ['name'],
        }),
      ),
    ).toBe('OK');
  });

  it('logic-less sections render; values are data, never code (functions refused)', () => {
    const t = email('{{#items}}[{{.}}]{{/items}}{{^items}}none{{/items}}', ['items'], null);
    expect(renderTemplate(t, { items: ['a<b', 'c'] }).body).toBe('[a&lt;b][c]');
    expect(renderTemplate(t, { items: [] }).body).toBe('none');
    expect(reason(() => renderTemplate(t, { items: () => 'x' }))).toBe('UNKNOWN_VARIABLE');
  });

  it('body length is capped at the DB-044 limit', () => {
    expect(reason(() => validateTemplate(email('x'.repeat(MAX_BODY_LENGTH + 1))))).toBe(
      'BODY_TOO_LONG',
    );
  });
});

describe('LLD-R0-TEST-037 variable whitelist', () => {
  it('a template may reference only declared variables (body and subject; dotted names by first segment)', () => {
    // Top-level names only: `d` inside the `c` section is a field of the section item.
    expect([...referencedVariables('{{a.b}} {{#c}}{{d}}{{/c}} {{! note }}')].sort()).toEqual([
      'a',
      'c',
    ]);
    // A section cannot reach an undeclared request value: the view holds whitelisted keys only.
    expect(
      renderTemplate(email('{{#name}}[{{link}}]{{/name}}', ['name'], null), { name: 'x' }).body,
    ).toBe('[]');
    expect(reason(() => validateTemplate(email('{{name}} {{secret}}')))).toBe(
      'UNDECLARED_VARIABLE',
    );
    expect(reason(() => validateTemplate(email('ok', ['link'], 'Hi {{name}}')))).toBe(
      'UNDECLARED_VARIABLE',
    );
  });

  it('a request may pass only declared variables', () => {
    expect(reason(() => renderTemplate(email('{{name}}'), { name: 'x', salary: '1' }))).toBe(
      'UNKNOWN_VARIABLE',
    );
    expect(renderTemplate(email('{{name}}|{{link}}'), { name: 'x' }).body).toBe('x|');
  });
});

describe('LLD-R0-TEST-037 locale fallback (recipient → tenant default → en)', () => {
  it('hi falls back to en when no hi template exists', () => {
    expect(chooseLocale(['en'], 'hi', null)).toBe('en');
    expect(chooseLocale(['en', 'hi'], 'hi', 'en')).toBe('hi');
    expect(chooseLocale(['en', 'hi'], null, 'hi')).toBe('hi');
    expect(chooseLocale(['en', 'hi'], 'fr', null)).toBe('en');
    expect(chooseLocale(['hi'], 'en', 'hi')).toBe('hi');
    expect(reason(() => chooseLocale(['hi'], 'en', null))).toBe('NO_LOCALE');
  });
});
