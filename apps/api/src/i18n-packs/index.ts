/**
 * Melody's words in every language besides Hindi and English (those two are written in packages/shared).
 * They ship with the code, so no language needs an AI call or an account with credit.
 *
 * `<lang>.json` holds every area's words and the landing page's; `source.json` the English they were made
 * from. A word added since, or whose English has changed, is shown in Hindi (for the languages written in
 * Devanagari) or in English until its translation is added to the packs (and its English to source.json).
 *
 * To correct a translation, edit it here and raise APP_TRANSLATION_VERSION (packages/shared/src/i18n), so
 * browsers that kept the old words fetch them again.
 */
import type { AppTranslator } from '../app-i18n.ts';
import { HttpError } from '../errors.ts';
import { APP_AREA_NAMES, APP_AREAS, placeholders, STORY_STRING_KEYS, STORY_STRINGS } from '../shared.ts';
import type { AppArea, StoryLang, StoryStrings } from '../shared.ts';
import type { StoryTranslator } from '../story-i18n.ts';
import assamese from './as.json' with { type: 'json' };
import haryanvi from './bgc.json' with { type: 'json' };
import bhojpuri from './bho.json' with { type: 'json' };
import bangla from './bn.json' with { type: 'json' };
import gujarati from './gu.json' with { type: 'json' };
import chhattisgarhi from './hne.json' with { type: 'json' };
import kannada from './kn.json' with { type: 'json' };
import konkani from './kok.json' with { type: 'json' };
import maithili from './mai.json' with { type: 'json' };
import malayalam from './ml.json' with { type: 'json' };
import marathi from './mr.json' with { type: 'json' };
import nepali from './ne.json' with { type: 'json' };
import odia from './or.json' with { type: 'json' };
import punjabi from './pa.json' with { type: 'json' };
import rajasthani from './raj.json' with { type: 'json' };
import source from './source.json' with { type: 'json' };
import tamil from './ta.json' with { type: 'json' };
import telugu from './te.json' with { type: 'json' };
import urdu from './ur.json' with { type: 'json' };

type Words = Record<string, string>;
type StoryWords = Record<string, string | string[]>;

export interface LanguagePack {
  areas: Record<string, Words>;
  story: StoryWords;
}

export const LANGUAGE_PACKS: Partial<Record<StoryLang, LanguagePack>> = {
  ta: tamil,
  te: telugu,
  mr: marathi,
  bn: bangla,
  gu: gujarati,
  kn: kannada,
  ml: malayalam,
  pa: punjabi,
  or: odia,
  ur: urdu,
  bho: bhojpuri,
  raj: rajasthani,
  hne: chhattisgarhi,
  as: assamese,
  mai: maithili,
  bgc: haryanvi,
  ne: nepali,
  kok: konkani,
};

/** The English the packs were made from. */
const MADE_FROM: { areas: Record<string, Words>; story: StoryWords } = source;

/** Written in Devanagari: their readers know Hindi, so it stands in for a missing word. */
const IN_DEVANAGARI = new Set<StoryLang>(['mr', 'bho', 'raj', 'hne', 'mai', 'bgc', 'ne', 'kok']);

/** A language's pack; one with no words in it is no pack. */
function packOf(lang: StoryLang): LanguagePack | undefined {
  const pack = LANGUAGE_PACKS[lang];
  return pack && Object.keys(pack.areas).length ? pack : undefined;
}

/** The pack's translation of one word of an area, if it has one made from the English of today. */
function areaWord(pack: LanguagePack, area: AppArea, key: string): string | undefined {
  const english = (APP_AREAS[area].en as Words)[key]!;
  const word = pack.areas[area]?.[key];
  return MADE_FROM.areas[area]?.[key] === english && !!word?.trim() && placeholders(word).join() === placeholders(english).join() ? word : undefined;
}

/** Every word of `area` in `lang`; undefined when there is no pack for the language. */
export function packArea(lang: StoryLang, area: AppArea): Words | undefined {
  const pack = packOf(lang);
  if (!pack) return undefined;
  const { en, hi } = APP_AREAS[area] as { en: Words; hi: Words };
  const standIn = IN_DEVANAGARI.has(lang) ? hi : en;
  return Object.fromEntries(Object.keys(en).map((key) => [key, areaWord(pack, area, key) ?? standIn[key]!]));
}

/** The words around a relation on the landing page: a language may need only one side of it. */
const MAY_BE_EMPTY = new Set(['forBefore', 'forAfter', 'tapeBefore', 'tapeAfter']);

/** Like areaWord, for the landing page. */
function storyWord(pack: LanguagePack, key: string): string | string[] | undefined {
  const english = (STORY_STRINGS.en as unknown as StoryWords)[key]!;
  const word = pack.story[key];
  const shaped = Array.isArray(english)
    ? Array.isArray(word) && word.length === english.length && word.every((w) => !!w.trim())
    : typeof word === 'string' && (MAY_BE_EMPTY.has(key) || !!word.trim());
  return shaped && JSON.stringify(MADE_FROM.story[key]) === JSON.stringify(english) ? word : undefined;
}

/** The landing page's words in `lang`; undefined when there is no pack for the language. */
export function packStory(lang: StoryLang): StoryStrings | undefined {
  const pack = packOf(lang);
  if (!pack) return undefined;
  // Hindi writes no note about the quote (it is in Hindi), so that one stands in from English.
  const standIn = (IN_DEVANAGARI.has(lang) ? { ...STORY_STRINGS.hi, quoteNote: STORY_STRINGS.en.quoteNote } : STORY_STRINGS.en) as unknown as StoryWords;
  return Object.fromEntries(STORY_STRING_KEYS.map((key) => [key, storyWord(pack, key) ?? standIn[key]])) as unknown as StoryStrings;
}

/** Are some words of `area` in `lang` still the Hindi or English ones? With no area: the landing page's or any area's. */
export function standsIn(lang: StoryLang, area?: AppArea): boolean {
  const pack = packOf(lang);
  if (!pack) return true;
  const inArea = (a: AppArea) => Object.keys(APP_AREAS[a].en).some((key) => areaWord(pack, a, key) === undefined);
  return area ? inArea(area) : STORY_STRING_KEYS.some((key) => storyWord(pack, key) === undefined) || APP_AREA_NAMES.some(inArea);
}

const noPack = () => new HttpError(503, 'translate_off', 'Translation is not available on this server.');

/** The app's words from the packs. */
export const packAppTranslator: AppTranslator = Object.assign(
  async (lang: StoryLang, area: AppArea) => {
    const words = packArea(lang, area);
    if (!words) throw noPack();
    return words;
  },
  { local: true, standsIn },
);

/** The landing page's words from the packs. */
export const packStoryTranslator: StoryTranslator = Object.assign(
  async (lang: StoryLang) => {
    const words = packStory(lang);
    if (!words) throw noPack();
    return words;
  },
  {
    local: true,
    standsIn: (lang: StoryLang) => {
      const pack = packOf(lang);
      return !pack || STORY_STRING_KEYS.some((key) => storyWord(pack, key) === undefined);
    },
  },
);
