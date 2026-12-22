// Client UI state (R0 LLD §12): Zustand for the shell only (locale, theme). Server state lives in TanStack Query
// (`query.tsx`); nothing here is tenant data or a secret, so it persists in localStorage.
import { create } from 'zustand';

export type Locale = 'en' | 'hi';
export type Theme = 'system' | 'light' | 'dark';
export const LOCALES: readonly Locale[] = ['en', 'hi'];
export const THEMES: readonly Theme[] = ['system', 'light', 'dark'];

export const LOCALE_KEY = 'ems.locale';
export const THEME_KEY = 'ems.theme';

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // storage unavailable
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

export function readLocale(): Locale {
  const saved = read(LOCALE_KEY);
  if (saved === 'en' || saved === 'hi') return saved;
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('hi')
    ? 'hi'
    : 'en';
}

export function readTheme(): Theme {
  const saved = read(THEME_KEY);
  return saved === 'light' || saved === 'dark' ? saved : 'system';
}

interface ShellState {
  locale: Locale;
  theme: Theme;
  setLocale: (l: Locale) => void;
  setTheme: (t: Theme) => void;
}

export const useShell = create<ShellState>((set) => ({
  locale: readLocale(),
  theme: readTheme(),
  setLocale: (locale) => {
    write(LOCALE_KEY, locale);
    set({ locale });
  },
  setTheme: (theme) => {
    write(THEME_KEY, theme);
    set({ theme });
  },
}));
