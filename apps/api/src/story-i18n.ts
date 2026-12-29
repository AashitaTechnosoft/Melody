/**
 * GET /api/i18n/story?lang=xx: the landing page's words (StoryStrings) in one of STORY_LANGS.
 * Hindi and English are written by hand (STORY_STRINGS). Every other language comes from the app's
 * language packs (i18n-packs), with a copy kept in app_settings. A translator that is not local (OpenAI)
 * translates once and keeps the result there, keyed by a hash of the source so editing it re-translates.
 */
import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Env } from './app.ts';
import type { StructuredCall } from './ai/claude.ts';
import { HttpError } from './errors.ts';
import type { Repo } from './repo.ts';
import { isStoryLang, STORY_BUILTIN_LANGS, STORY_LANGS, STORY_STRING_KEYS, STORY_STRINGS, storyLangInfo } from './shared.ts';
import type { StoryLang, StoryStrings } from './shared.ts';

/**
 * Translates the landing page's words into one language. `local`: read from the app's own language packs,
 * so it costs nothing: it comes before any copy kept in the database, and a copy is kept there too.
 * `standsIn`: some words are not translated yet (Hindi or English stands in); those are not copied.
 */
export type StoryTranslator = ((lang: StoryLang) => Promise<StoryStrings>) & { local?: boolean; standsIn?: (lang: StoryLang) => boolean };

/** Keeps a copy of words read from the packs in the database, once while the server runs; a failure never holds them back. */
export function databaseCopy(repo: Repo) {
  const copied = new Set<string>();
  return (name: string, words: unknown) => {
    if (copied.has(name)) return;
    copied.add(name);
    repo.initSetting(name, words).catch((err) => {
      copied.delete(name);
      console.warn(`[i18n] ${name}: not copied to the database (${(err as Error).message})`);
    });
  };
}

/** The structured-output caller `openAiCaller` returns. */
type Caller = <S extends z.ZodType>(call: StructuredCall<S>) => Promise<z.infer<S>>;

const QUOTE_PARTS = 3;
const RELS = STORY_STRINGS.en.rels.length;

/** Every key a string, except quoteParts and rels (lists; their lengths are checked after parsing). */
const StoryStringsSchema = z.object(
  Object.fromEntries(STORY_STRING_KEYS.map((k): [string, z.ZodType] => [k, k === 'quoteParts' || k === 'rels' ? z.array(z.string()) : z.string()])),
);

/** Raise when the prompt changes in a way that should re-translate every language. */
const PROMPT_VERSION = 2;

/** The source the translations are made from: a new hash when anyone edits the words or the prompt version. */
const SOURCE_HASH = createHash('sha256').update(JSON.stringify({ v: PROMPT_VERSION, words: STORY_STRINGS })).digest('hex').slice(0, 16);

const badOutput = () => new HttpError(502, 'ai_bad_output', 'The AI returned an incomplete translation. Please try again.');

function translatePrompt(lang: StoryLang) {
  const { english, native } = storyLangInfo(lang);
  const system = [
    'You translate the words of a song-making app\'s landing page (Melody, by Aashita) for Indian users.',
    `Translate the English strings into ${english} (${native}). The Hindi strings are given alongside as a reference for meaning and tone.`,
    `Write in ${english}'s own native script${lang === 'ur' ? ' (Urdu in Urdu script, Nastaliq/Arabic letters, never Devanagari or Latin)' : ''}.`,
    'Keep these exactly as they are, in Latin letters: Melody, Aashita, AI, WhatsApp, Reels, BPM, 9:16.',
    `The founder's name, Pankaj, is written in the ${english} script.`,
    'quoteParts: his Hindi quote translated faithfully, in the same three parts (heart / mind / far sight), each part one item.',
    `quoteNote: "Pankaj sir said this in Hindi. This is his line in ${english}." written in ${english}.`,
    'forBefore + a relation + forAfter must read as one natural phrase ("a song for your <relation>"); either forBefore or forAfter may be an empty string, as the grammar of the language needs.',
    'The relation is shown large on its own line between forBefore and forAfter and is swapped among all the rels, so it stays exactly as in rels: forBefore and forAfter are whole words, never a case ending or suffix to join to the relation (in Tamil, Telugu, Kannada, Malayalam and the like, use a separate word or reorder the phrase instead of a suffix such as -க்காக).',
    `rels: the same ${RELS} relations in the same order.`,
    'tapeBefore + a relation + tapeAfter is the name handwritten on a cassette, like "For Mom & Dad": the same rules as forBefore and forAfter.',
    'ly1 to ly4: short, singable song lines about an elder sister (Didi) as the first friend, natural in the language rather than word for word.',
    'Keep short UI labels short (buttons, menu items, chips): the usual wording apps use in that language.',
    'Return every key.',
  ].join('\n');
  const user = `English:\n${JSON.stringify(STORY_STRINGS.en, null, 1)}\n\nHindi (reference):\n${JSON.stringify(STORY_STRINGS.hi, null, 1)}`;
  return { system, user };
}

/** A StoryTranslator on OpenAI (the `openAiCaller` structured call). */
export function openAiStoryTranslator(call: Caller): StoryTranslator {
  return async (lang) => {
    const { system, user } = translatePrompt(lang);
    const out = (await call({ label: `story-i18n-${lang}`, system, user, schema: StoryStringsSchema, effort: 'low' })) as Record<string, unknown>;
    const quoteParts = out.quoteParts as string[];
    const rels = out.rels as string[];
    if (quoteParts.length !== QUOTE_PARTS || rels.length !== RELS) {
      console.error(`[i18n] story ${lang}: ${quoteParts.length} quote parts, ${rels.length} relations`);
      throw badOutput();
    }
    return out as unknown as StoryStrings;
  };
}

/** Every key there and not empty (the words before or after a relation may be empty; the lists must have every item). */
const MAY_BE_EMPTY = new Set<keyof StoryStrings>(['forBefore', 'forAfter', 'tapeBefore', 'tapeAfter']);
function complete(s: StoryStrings | undefined): s is StoryStrings {
  if (!s || typeof s !== 'object') return false;
  return STORY_STRING_KEYS.every((k) => {
    const v = (s as unknown as Record<string, unknown>)[k];
    if (Array.isArray(v)) return v.length === (STORY_STRINGS.en[k] as string[]).length && v.every((x) => typeof x === 'string' && x.trim());
    return typeof v === 'string' && (MAY_BE_EMPTY.has(k) || !!v.trim());
  });
}

/**
 * The landing page's words in any language: built in for Hindi and English, otherwise kept in
 * app_settings or translated (once; two asks at the same time share one translation).
 *
 * `warm`: translate every language not yet kept for the current words, one at a time, as soon as this is
 * made. A translation takes about a minute, so without it the first visitor to pick a language waits that
 * long; with it they wait only if they come within minutes of the words changing (and then they join the
 * translation already running).
 */
export function storyTranslations(deps: { repo: Repo; translate?: StoryTranslator; warm?: boolean }) {
  const { repo, translate } = deps;
  const inFlight = new Map<StoryLang, Promise<StoryStrings>>();
  const copy = databaseCopy(repo);

  const translated = async (lang: StoryLang): Promise<StoryStrings> => {
    const name = `story-i18n:${lang}:${SOURCE_HASH}`;
    if (translate?.local) {
      const strings = await translate(lang);
      if (!translate.standsIn?.(lang)) copy(name, strings);
      return strings;
    }
    const saved = (await repo.getSetting(name)) as StoryStrings | undefined;
    if (complete(saved)) return saved;
    if (!translate) throw new HttpError(503, 'translate_off', 'Translation is not available on this server.');
    let job = inFlight.get(lang);
    if (!job) {
      job = (async () => {
        const strings = await translate(lang);
        if (!complete(strings)) {
          console.error(`[i18n] story ${lang}: translation is missing strings`);
          throw badOutput();
        }
        console.log(`[i18n] story ${lang}: translated and kept`);
        return (await repo.initSetting(name, strings)) as StoryStrings;
      })().finally(() => inFlight.delete(lang));
      inFlight.set(lang, job);
    }
    return job;
  };

  if (deps.warm && translate) {
    void (async () => {
      for (const { code } of STORY_LANGS) {
        if ((STORY_BUILTIN_LANGS as readonly string[]).includes(code)) continue;
        try {
          await translated(code);
        } catch (err) {
          console.warn(`[i18n] story ${code}: not translated at start (${(err as Error).message}); the first visitor to pick it will try again`);
        }
      }
    })();
  }

  return (lang: StoryLang): Promise<StoryStrings> => (lang === 'hi' || lang === 'en' ? Promise.resolve(STORY_STRINGS[lang]) : translated(lang));
}

/** GET /story?lang=xx (mounted under /api/i18n). */
export function storyI18nRoutes(story: (lang: StoryLang) => Promise<StoryStrings>) {
  const api = new Hono<Env>();
  api.get('/story', async (c) => {
    const lang = c.req.query('lang');
    if (!isStoryLang(lang)) throw new HttpError(400, 'bad_lang', `Unknown language "${lang ?? ''}".`);
    const strings = await story(lang);
    c.header('Cache-Control', 'public, max-age=3600');
    return c.json({ lang, strings });
  });
  return api;
}
