/**
 * GET /api/i18n/app?lang=xx: every word of the web app (all APP_AREAS) and of the landing page
 * (StoryStrings) in one of STORY_LANGS, in one answer.
 *
 * Hindi and English are written by hand (packages/shared/src/i18n). Every other language comes from the
 * app's language packs (i18n-packs), with a copy kept in app_settings. A translator that is not local
 * (OpenAI) translates one call per area and keeps the result there, keyed by a hash of that area's words:
 * editing one area re-translates only that area. The landing page's words come from storyTranslations.
 */
import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Env } from './app.ts';
import type { StructuredCall } from './ai/claude.ts';
import { HttpError } from './errors.ts';
import type { Repo } from './repo.ts';
import { databaseCopy } from './story-i18n.ts';
import { APP_AREA_NAMES, APP_AREAS, APP_TRANSLATION_VERSION, builtinAppStrings, isAppBuiltinLang, isStoryLang, placeholders, STORY_LANGS, storyLangInfo } from './shared.ts';
import type { AppArea, AppStrings, StoryLang, StoryStrings } from './shared.ts';

type Words = Record<string, string>;

/**
 * Translates one area's words into one language. `local` and `standsIn`: as in StoryTranslator; with no
 * area, `standsIn` asks about the whole language, the landing page's words too.
 */
export type AppTranslator = ((lang: StoryLang, area: AppArea) => Promise<Words>) & {
  local?: boolean;
  standsIn?: (lang: StoryLang, area?: AppArea) => boolean;
};

type Caller = <S extends z.ZodType>(call: StructuredCall<S>) => Promise<z.infer<S>>;

/** At most this many areas are translated at the same time (OpenAI calls of about a minute each). */
const MAX_AT_ONCE = 8;

/** How long a request waits for areas still being translated before it answers with stand-ins for them. */
const WAIT_MS = 4000;

const areaHash = (area: AppArea, v: number) => createHash('sha256').update(JSON.stringify({ v, area: APP_AREAS[area] })).digest('hex').slice(0, 16);
const hashes = (v: number) => Object.fromEntries(APP_AREA_NAMES.map((a) => [a, areaHash(a, v)])) as Record<AppArea, string>;
const HASHES = hashes(APP_TRANSLATION_VERSION);
/** The translation made with the previous prompt (for the same words): shown while the new one is made. */
const OLD_HASHES = hashes(APP_TRANSLATION_VERSION - 1);
const settingName = (area: AppArea, lang: StoryLang, hash: string) => `app-i18n:${area}:${lang}:${hash}`;
/** Where an area's translation made with prompt `version` is kept (app_settings). */
export const appI18nSettingName = (area: AppArea, lang: StoryLang, version = APP_TRANSLATION_VERSION) => settingName(area, lang, areaHash(area, version));

/** Written in Latin letters in every language: names, formats and the like. */
const KEEP_LATIN = [
  'Melody', 'Aashita', 'AI', 'Google', 'WhatsApp', 'YouTube', 'Instagram', 'Spotify', 'Reels', 'Chrome', 'Edge', 'Safari', 'Firefox', 'Brave',
  'iPhone', 'iPad', 'Android', 'BPM', 'MIDI', 'MPIN', 'MP3', 'MP4', 'M4A', 'WAV', 'FLAC', 'AAC', 'OGG', 'WebM', 'PNG', 'JPG', 'JPEG', 'EDM', '9:16',
];
const KEEP_LATIN_SET = new Set(KEEP_LATIN.map((w) => w.toLowerCase()));

const badOutput = () => new HttpError(502, 'ai_bad_output', 'The AI returned an incomplete translation. Please try again.');

function translatePrompt(lang: StoryLang, area: AppArea) {
  const { english, native } = storyLangInfo(lang);
  const { about, en, hi } = APP_AREAS[area] as { about: string; en: Words; hi: Words };
  const system = [
    'You translate the interface words of Melody (by Aashita), a song-making app for Indian users: make a song with AI, sing along, record your voice.',
    `Where these words appear: ${about}`,
    `Translate the English strings into ${english} (${native}). The Hindi strings are given alongside as a reference for meaning and tone.`,
    `Write in ${english}'s own native script${lang === 'ur' ? ' (Urdu in Urdu script, Nastaliq/Arabic letters, never Devanagari or Latin)' : ''}, in the everyday words people use in apps, not stiff formal ones.`,
    `Translate every word. Never leave an ordinary English word in English letters: words like Account, Sign in, Sign out, Privacy, Settings, Profile, Photo, Video, Lyrics, Song, Verse, Chorus, Share, Download, Upload, Save, Delete, Edit, Search, Help, Notifications, Password, Email and Language all get the word that phones and apps in ${english} use for them. Where ${english} speakers really do say the English word (as Hindi says फ़ोन for phone), write it in ${english} script, never in English letters.`,
    `Keep only these exactly as they are, in Latin letters: ${KEEP_LATIN.join(', ')}, web addresses and email examples like name@example.com. Unless "Where these words appear" above says otherwise, nothing else stays in Latin letters, even where the Hindi reference leaves a word in English.`,
    'The names of the app\'s own screens, tabs, lists and buttons (like Sing, Start, Shayari, My shayari, Shayari history, My songs) are ordinary words too: translate them, the same way each time.',
    'Keep every {placeholder} exactly as written (same name, in curly braces, in English letters), placed where the grammar needs it. They are filled in later with a number, a name or a link.',
    'Keep short labels short (buttons, menu items, tabs, chips). Same punctuation style: a sentence ends with the language\'s full stop; a label has none.',
    'Return every key, each with its translation.',
  ].join('\n');
  const user = `English:\n${JSON.stringify(en, null, 1)}\n\nHindi (reference):\n${JSON.stringify(hi, null, 1)}`;
  return { system, user };
}

/** Every key there, not empty, with the same placeholders as English. */
function complete(area: AppArea, words: unknown): words is Words {
  if (!words || typeof words !== 'object') return false;
  const en = APP_AREAS[area].en as Words;
  return Object.keys(en).every((k) => {
    const v = (words as Record<string, unknown>)[k];
    return typeof v === 'string' && !!v.trim() && placeholders(v).join() === placeholders(en[k]!).join();
  });
}

/** Words of a translation left in Latin letters that are not names or formats (logged, to see how the prompt does). */
function latinLeft(words: Words): string[] {
  const left = new Set<string>();
  for (const v of Object.values(words)) {
    const text = v.replace(/\{[^}]*\}/g, ' ').replace(/\S+@\S+|https?:\/\/\S+|\S+\.(com|in|ai)\b/g, ' ');
    for (const w of text.match(/[A-Za-z][A-Za-z0-9'+-]*/g) ?? []) if (!KEEP_LATIN_SET.has(w.toLowerCase())) left.add(w);
  }
  return [...left];
}

/** An AppTranslator on OpenAI (the `openAiCaller` structured call). */
export function openAiAppTranslator(call: Caller): AppTranslator {
  return async (lang, area) => {
    const { system, user } = translatePrompt(lang, area);
    const schema = z.object(Object.fromEntries(Object.keys(APP_AREAS[area].en).map((k) => [k, z.string()])));
    return (await call({ label: `app-i18n-${area}-${lang}`, system, user, schema, effort: 'low' })) as Words;
  };
}

/** Runs at most `max` jobs at once; the rest wait their turn, and `first` jobs go to the front of the line. */
function limiter(max: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(job: () => Promise<T>, first = false): Promise<T> => {
    if (running >= max) await new Promise<void>((go) => (first ? waiting.unshift(go) : waiting.push(go)));
    running++;
    try {
      return await job();
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
}

/**
 * `warm`: translate every area not yet kept for its current words into every language, one language at a
 * time, when the routes are made, so a visitor picking a language finds it ready. A language a visitor
 * asks for goes ahead of the warm-up's.
 */
export function appI18nRoutes(deps: {
  repo: Repo;
  translate?: AppTranslator;
  warm?: boolean;
  /** How long a request waits for areas being translated (default WAIT_MS). */
  waitMs?: number;
  /** The landing page's words in a language (storyTranslations). */
  story: (lang: StoryLang) => Promise<StoryStrings>;
}) {
  const { repo, translate, story } = deps;
  const waitMs = deps.waitMs ?? WAIT_MS;
  const inFlight = new Map<string, Promise<Words>>();
  const limit = limiter(MAX_AT_ONCE);
  const copy = databaseCopy(repo);

  const translated = async (lang: StoryLang, area: AppArea, first = false): Promise<Words> => {
    const name = settingName(area, lang, HASHES[area]);
    if (translate?.local) {
      const words = await translate(lang, area);
      if (!translate.standsIn?.(lang, area)) copy(name, words);
      return words;
    }
    const saved = await repo.getSetting(name);
    if (complete(area, saved)) return saved;
    if (!translate) throw new HttpError(503, 'translate_off', 'Translation is not available on this server.');
    let job = inFlight.get(name);
    if (!job) {
      job = limit(async () => {
        // One more try when the answer misses a key or a placeholder; then give up (nothing is kept).
        for (let tries = 1; ; tries++) {
          const words = await translate(lang, area);
          if (complete(area, words)) {
            const left = latinLeft(words);
            console.log(`[i18n] app ${area} ${lang}: translated and kept${left.length ? ` (left in Latin letters: ${left.join(', ')})` : ''}`);
            const en = APP_AREAS[area].en as Words;
            // Only the keys there are, in English's order.
            const clean = Object.fromEntries(Object.keys(en).map((k) => [k, words[k]!]));
            return (await repo.initSetting(name, clean)) as Words;
          }
          console.error(`[i18n] app ${area} ${lang}: translation is missing strings or placeholders (try ${tries})`);
          if (tries >= 2) throw badOutput();
        }
      }, first).finally(() => inFlight.delete(name));
      inFlight.set(name, job);
    }
    return job;
  };

  /**
   * Every area in `lang`. An area not translated yet is asked for (ahead of the warm-up) and waited for
   * up to `waitMs`; one still not there, or whose translation failed, comes as the translation made with
   * the previous prompt if there is one, else in English, and is named in `missing`, so a language never
   * waits on its slowest area and one bad area never keeps it away: the next request asks again. If every
   * area failed and none has a stand-in, the first failure is the answer.
   */
  const everything = async (lang: StoryLang): Promise<{ areas: AppStrings; story: StoryStrings; missing: AppArea[] }> => {
    if (isAppBuiltinLang(lang)) return { areas: builtinAppStrings(lang), story: await story(lang), missing: [] };
    // Each area's result as it comes; one still undefined after the wait is still being translated.
    const settled: (PromiseSettledResult<Words> | undefined)[] = APP_AREA_NAMES.map(() => undefined);
    const all = Promise.all(
      APP_AREA_NAMES.map((a, i) =>
        translated(lang, a, true).then(
          (value) => void (settled[i] = { status: 'fulfilled', value }),
          (reason: unknown) => void (settled[i] = { status: 'rejected', reason }),
        ),
      ),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<void>((go) => (timer = setTimeout(go, waitMs)));
    const [, storyWords] = await Promise.all([Promise.race([all, waited]).finally(() => clearTimeout(timer)), story(lang)]);
    const failures = settled.filter((r): r is PromiseRejectedResult => r?.status === 'rejected');
    const areas = {} as Record<AppArea, Words>;
    const missing: AppArea[] = [];
    await Promise.all(
      APP_AREA_NAMES.map(async (a, i) => {
        const r = settled[i];
        if (r?.status === 'fulfilled') return void (areas[a] = r.value);
        missing.push(a);
        const old = await repo.getSetting(settingName(a, lang, OLD_HASHES[a]));
        areas[a] = complete(a, old) ? old : (APP_AREAS[a].en as Words);
      }),
    );
    if (failures.length === APP_AREA_NAMES.length) {
      const anyOld = APP_AREA_NAMES.some((a) => areas[a] !== APP_AREAS[a].en);
      if (!anyOld) throw failures[0]!.reason;
    }
    missing.sort((x, y) => APP_AREA_NAMES.indexOf(x) - APP_AREA_NAMES.indexOf(y));
    return { areas: areas as AppStrings, story: storyWords, missing };
  };

  if (deps.warm && translate) {
    void (async () => {
      for (const { code } of STORY_LANGS) {
        if (isAppBuiltinLang(code)) continue;
        await Promise.all(
          APP_AREA_NAMES.map((a) =>
            translated(code, a).catch((err) => console.warn(`[i18n] app ${a} ${code}: not translated at start (${(err as Error).message}); the first visitor to pick it will try again`)),
          ),
        );
      }
    })();
  }

  const api = new Hono<Env>();
  api.get('/app', async (c) => {
    const lang = c.req.query('lang');
    if (!isStoryLang(lang)) throw new HttpError(400, 'bad_lang', `Unknown language "${lang ?? ''}".`);
    const { areas, story: storyWords, missing } = await everything(lang);
    // A language pack without some of the newest words: they come in Hindi or English, `partial`.
    const partial = !isAppBuiltinLang(lang) && !!translate?.standsIn?.(lang);
    // The client adds ?v=<hash of its words>, so a browser never keeps an hour-old answer for words that
    // changed. An answer with stand-ins is never kept: the next one may have them translated.
    c.header('Cache-Control', missing.length || partial ? 'no-store' : 'public, max-age=3600');
    return c.json({ lang, areas, story: storyWords, ...(missing.length ? { missing } : {}), ...(partial ? { partial } : {}) });
  });
  return api;
}
