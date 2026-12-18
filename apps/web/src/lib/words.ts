/**
 * The words in the language on screen, for code outside React (errorMessage, passkeyError). LangProvider
 * (lib/i18n.tsx) sets them whenever the shown language changes; inside components use `useT` instead,
 * which also re-renders when the language changes.
 */
import { APP_AREAS, builtinAppStrings, fill, STORY_STRINGS, type AppArea, type AppKey, type AppStrings, type StoryLang, type StoryStrings } from "@songmate/shared";

/** Everything one language says: the app's areas and the landing page. */
export type Words = { areas: AppStrings; story: StoryStrings };

/** The language a first visit shows (the server renders it too). */
export const DEFAULT_LANG: StoryLang = "hi";

export const LANG_KEY = "melody.lang";
/** Set on <html> by `langWaitScript` while a saved language other than the default is being put on screen. */
export const WAIT_CLASS = "lang-wait";

/**
 * Runs in <head> before the first paint: a visitor who chose a language other than the default would see
 * the default's words until the app starts, so the page stays hidden until then (at most 1.2 s, by CSS in
 * globals.css, even if the app never starts). LangProvider takes the class off.
 */
export const langWaitScript = `try{var l=localStorage.getItem(${JSON.stringify(LANG_KEY)});if(l&&l!==${JSON.stringify(DEFAULT_LANG)})document.documentElement.classList.add(${JSON.stringify(WAIT_CLASS)})}catch(e){}`;

export const builtinWords = (lang: "hi" | "en"): Words => ({ areas: builtinAppStrings(lang), story: STORY_STRINGS[lang] });

let current: { lang: StoryLang; words: Words } = { lang: DEFAULT_LANG, words: builtinWords(DEFAULT_LANG as "hi") };

export function setCurrentWords(lang: StoryLang, words: Words) {
  current = { lang, words };
}

/** The language on screen now. */
export const currentLang = () => current.lang;

/** One word from an area, English if this language lacks it. */
export function wordOf<A extends AppArea>(words: Words, area: A, key: AppKey<A>, vars?: Record<string, string | number>): string {
  const own = (words.areas[area] as Record<string, string> | undefined)?.[key];
  return fill(own ?? (APP_AREAS[area].en as Record<string, string>)[key] ?? key, vars);
}

/** One word in the language on screen. */
export function tr<A extends AppArea>(area: A, key: AppKey<A>, vars?: Record<string, string | number>): string {
  return wordOf(current.words, area, key, vars);
}

/** Whether an area has this key (for keys that come from outside, like an API error code). */
export function hasWord(area: AppArea, key: string): boolean {
  return key in APP_AREAS[area].en;
}
