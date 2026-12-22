// Unit: i18n key coverage (R0 LLD §12 / TEST-070 "i18n key coverage EN/HI"). Static checks over the catalogs and the
// source tree: parity, placeholders, every used key exists, and no hard-coded user-visible JSX text or attribute.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

import { en } from '../src/i18n/en.js';
import { hi } from '../src/i18n/hi.js';
import { format, translate, translateOr } from '../src/i18n/index.js';

const SRC = join(__dirname, '..', 'src');
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : [],
  );
const tsx = files(SRC).filter((f) => !relative(SRC, f).startsWith('i18n'));
const placeholders = (s: string): string[] =>
  [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

describe('catalogs', () => {
  it('EN and HI define exactly the same keys with non-empty text', () => {
    expect(Object.keys(hi).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) {
      expect(v.trim(), `en ${k}`).not.toBe('');
      expect(hi[k as keyof typeof hi].trim(), `hi ${k}`).not.toBe('');
    }
  });

  it('keep the same {placeholders} in both languages', () => {
    for (const [k, v] of Object.entries(en))
      expect(placeholders(hi[k as keyof typeof hi]), k).toEqual(placeholders(v));
  });

  it('Hindi text is not a copy of the English text (except product/technical terms)', () => {
    const same = Object.keys(en).filter(
      (k) =>
        en[k as keyof typeof en] === hi[k as keyof typeof hi] &&
        /[a-z]{4,}/.test(en[k as keyof typeof en]),
    );
    expect(same).toEqual([]);
  });
});

describe('formatting', () => {
  it('substitutes placeholders and leaves unknown ones visible', () => {
    expect(format('a {x} b {y}', { x: 1 })).toBe('a 1 b {y}');
  });
  it('falls back to the raw value for dynamic lookups without a key', () => {
    expect(translateOr('hi', 'status', 'NO_SUCH_STATUS')).toBe('NO_SUCH_STATUS');
    expect(translate('hi', 'common.none')).toBe(hi['common.none']);
  });
});

// Comments and TypeScript generics (`Promise<void>`, `useLoad<T>`) contain `<`/`>` but are not JSX text.
function stripNonJsx(src: string): string {
  let out = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  for (let i = 0; i < 3; i++) out = out.replace(/\b[A-Za-z_]\w*<[^<>()=]*>/g, 'X');
  return out;
}

describe('source', () => {
  it('only uses keys that exist in the catalog', () => {
    const missing: string[] = [];
    for (const f of tsx)
      for (const m of readFileSync(f, 'utf8').matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g))
        if (!(m[1]! in en)) missing.push(`${relative(SRC, f)}: ${m[1]}`);
    expect(missing).toEqual([]);
  });

  it('has no hard-coded user-visible text in JSX or label/title/placeholder attributes', () => {
    const offenders: string[] = [];
    for (const f of tsx) {
      const src = stripNonJsx(readFileSync(f, 'utf8'));
      // JSX text between tags that contains a letter and no `{`: `<p>Hello</p>`, `>\n  Hello\n</button>`.
      for (const m of src.matchAll(/>\s*([^<>{}\n][^<>{}]*[A-Za-z][^<>{}]*?)\s*</g)) {
        const text = m[1]!.trim();
        if (
          text.length < 2 ||
          /^[=-]?>?$/.test(text) ||
          /=>|&&|\|\||\?|;|\bconst\b|\breturn\b|\bas\b\s/.test(text)
        )
          continue; // code, not JSX
        offenders.push(`${relative(SRC, f)}: text "${text}"`);
      }
      for (const m of src.matchAll(
        /\b(label|title|placeholder|aria-label)="([^"{}]*[A-Za-z][^"{}]*)"/g,
      ))
        offenders.push(`${relative(SRC, f)}: ${m[1]}="${m[2]}"`);
    }
    expect(offenders).toEqual([]);
  });
});
