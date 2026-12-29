/**
 * Every area of the app's words. Add an area: write <area>.ts with defineArea and list it here, and
 * `useT('<area>')` reads it in the web app. The other languages are in the API's language packs
 * (apps/api/src/i18n-packs); a word not there yet is shown in Hindi or English.
 */
import type { StoryLang } from '../story-strings.ts';
import { errors } from './errors.ts';
import { nav } from './nav.ts';
import { screensAreas } from './screens/index.ts';
import { makeAreas } from './make/index.ts';
import { practiceAreas } from './practice/index.ts';
import { moreAreas } from './more/index.ts';
import { signin } from './signin.ts';
import { front } from './front.ts';
import { footer } from './footer.ts';

export * from './define.ts';

export const APP_AREAS = { front, footer, signin, errors, nav,...screensAreas, ...makeAreas, ...practiceAreas, ...moreAreas } as const;

export type AppArea = keyof typeof APP_AREAS;
export type AppKey<A extends AppArea> = keyof (typeof APP_AREAS)[A]['en'] & string;
/** Every area's words in one language. */
export type AppStrings = { [A in AppArea]: Record<AppKey<A>, string> };

export const APP_AREA_NAMES = Object.keys(APP_AREAS) as AppArea[];

/**
 * Raise when a translation is corrected in the API's language packs (or its translation prompt changes):
 * browsers keep the words of a language, and drop them when this changes.
 */
export const APP_TRANSLATION_VERSION = 3;

/** Languages written by hand in this folder; the rest come from the API. */
export const APP_BUILTIN_LANGS = ['hi', 'en'] as const satisfies readonly StoryLang[];
export type AppBuiltinLang = (typeof APP_BUILTIN_LANGS)[number];

export function isAppBuiltinLang(lang: string): lang is AppBuiltinLang {
  return (APP_BUILTIN_LANGS as readonly string[]).includes(lang);
}

/** Every area in Hindi or English. */
export function builtinAppStrings(lang: AppBuiltinLang): AppStrings {
  return Object.fromEntries(APP_AREA_NAMES.map((a) => [a, APP_AREAS[a][lang]])) as AppStrings;
}
