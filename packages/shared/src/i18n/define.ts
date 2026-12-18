/**
 * The app's words, area by area (sign-in, nav, create, ...). Each area is one file in this folder with
 * English and Hindi written by hand; every other language in STORY_LANGS is translated from them by
 * OpenAI on the API (GET /api/i18n/app?lang=xx), once per area per language, and kept there.
 *
 * A value may hold `{name}` placeholders, filled in at run time (`fill`). Hindi must use the same
 * placeholders as English (app-i18n.test.ts checks every key and placeholder).
 *
 * Never put a person's own words here (songs, lyrics, shayari, names): only the app's own words.
 */

export type AreaWords = Record<string, string>;

export interface AreaDef<E extends AreaWords = AreaWords> {
  /** Where these words appear and anything the translator must know, in English. */
  about: string;
  en: E;
  hi: { [K in keyof E]: string };
}

/** Declares an area: Hindi must have exactly English's keys (the compiler checks it). */
export function defineArea<E extends AreaWords>(def: { about: string; en: E; hi: { [K in keyof E]: string } }): AreaDef<E> {
  return def;
}

const PLACEHOLDER = /\{(\w+)\}/g;

/** The placeholder names in a string, sorted, each once. */
export function placeholders(s: string): string[] {
  return [...new Set(Array.from(s.matchAll(PLACEHOLDER), (m) => m[1]!))].sort();
}

/** Puts `vars` into the placeholders; a placeholder with no value stays as it is. */
export function fill(s: string, vars?: Record<string, string | number>): string {
  if (!vars) return s;
  return s.replace(PLACEHOLDER, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

/** Splits a string at its placeholders: text and `{ name }` parts in order (for words with links or bold parts in them). */
export function splitPlaceholders(s: string): (string | { name: string })[] {
  const out: (string | { name: string })[] = [];
  let at = 0;
  for (const m of s.matchAll(PLACEHOLDER)) {
    if (m.index! > at) out.push(s.slice(at, m.index));
    out.push({ name: m[1]! });
    at = m.index! + m[0].length;
  }
  if (at < s.length) out.push(s.slice(at));
  return out;
}
