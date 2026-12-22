// i18n (R0 LLD §12 "i18n"): every UI string is a catalog key in EN and HI from day one. `hi.ts` is typed against
// `en.ts`, so a missing Hindi key is a compile error; `test/i18n.test.ts` additionally checks placeholder parity
// and that every `t('key')` used in src exists. Locale is UI state only (localStorage, not sensitive).
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { en, type MessageKey } from './en.js';
import { hi } from './hi.js';

export type Locale = 'en' | 'hi';
export const LOCALES: readonly Locale[] = ['en', 'hi'];
export type { MessageKey };

const CATALOGS: Record<Locale, Record<MessageKey, string>> = { en, hi };
const STORAGE_KEY = 'ems.locale';

export type Params = Record<string, string | number>;

/** Pure formatter: `{name}` placeholders, missing params are left visible rather than silently dropped. */
export function format(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
}

export function translate(locale: Locale, key: MessageKey, params?: Params): string {
  return format(CATALOGS[locale][key] ?? en[key], params);
}

/** Dynamic lookups (table headers, status values): the catalog entry if it exists, else the raw value. */
export function translateOr(locale: Locale, prefix: string, raw: string): string {
  const k = `${prefix}.${raw}` as MessageKey;
  return k in CATALOGS[locale] ? CATALOGS[locale][k] : raw;
}

function initialLocale(): Locale {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'hi') return saved;
  } catch {
    /* storage unavailable */
  }
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('hi')
    ? 'hi'
    : 'en';
}

/** Locale outside React (error text thrown from plain async code). */
export const currentLocale = (): Locale => initialLocale();

interface I18n {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: (key: MessageKey, params?: Params) => string;
  /** `tx('col', 'legalName')` -> catalog `col.legalName` or the raw value. */
  tx: (prefix: string, raw: string) => string;
}

const Ctx = createContext<I18n>({
  locale: 'en',
  setLocale: () => undefined,
  t: (k, p) => translate('en', k, p),
  tx: (_p, raw) => raw,
});
export const useI18n = (): I18n => useContext(Ctx);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const value = useMemo<I18n>(
    () => ({
      locale,
      setLocale: (l) => {
        try {
          window.localStorage.setItem(STORAGE_KEY, l);
        } catch {
          /* storage unavailable */
        }
        setLocaleState(l);
      },
      t: (k, p) => translate(locale, k, p),
      tx: (prefix, raw) => translateOr(locale, prefix, raw),
    }),
    [locale],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
