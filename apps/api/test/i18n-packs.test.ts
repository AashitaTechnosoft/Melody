/**
 * The language packs: every language besides Hindi and English is served from files in the code, with no
 * AI, and a copy is kept in the database.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appI18nSettingName } from '../src/app-i18n.ts';
import { LANGUAGE_PACKS, packAppTranslator, packArea, packStory, packStoryTranslator } from '../src/i18n-packs/index.ts';
import { APP_AREA_NAMES, APP_AREAS, isAppBuiltinLang, placeholders, STORY_LANGS, STORY_STRING_KEYS, STORY_STRINGS } from '../src/shared.ts';
import type { AppArea, StoryLang } from '../src/shared.ts';
import { makeApp, sleep } from './helpers.ts';

const PACKED = STORY_LANGS.map((l) => l.code).filter((code) => !isAppBuiltinLang(code));

/** The script each language is written in. */
const SCRIPT: Record<string, RegExp> = {
  ta: /\p{Script=Tamil}/u,
  te: /\p{Script=Telugu}/u,
  mr: /\p{Script=Devanagari}/u,
  bn: /\p{Script=Bengali}/u,
  gu: /\p{Script=Gujarati}/u,
  kn: /\p{Script=Kannada}/u,
  ml: /\p{Script=Malayalam}/u,
  pa: /\p{Script=Gurmukhi}/u,
  or: /\p{Script=Oriya}/u,
  ur: /\p{Script=Arabic}/u,
  bho: /\p{Script=Devanagari}/u,
  raj: /\p{Script=Devanagari}/u,
  hne: /\p{Script=Devanagari}/u,
  as: /\p{Script=Bengali}/u,
  mai: /\p{Script=Devanagari}/u,
  bgc: /\p{Script=Devanagari}/u,
  ne: /\p{Script=Devanagari}/u,
  kok: /\p{Script=Devanagari}/u,
};

const english = (area: AppArea) => APP_AREAS[area].en as Record<string, string>;

test('language packs: one for each of the 18 languages besides Hindi and English, in its own script', () => {
  assert.equal(PACKED.length, 18);
  assert.deepEqual(Object.keys(LANGUAGE_PACKS).sort(), [...PACKED].sort());
  for (const lang of PACKED) {
    const story = packStory(lang)!;
    for (const key of ['create', 'home', 'heart', 'mind', 'endQuote'] as const) assert.match(story[key], SCRIPT[lang]!, `${lang} ${key}`);
  }
  // Assamese has its own ra (ৰ), never the Bengali one.
  assert.doesNotMatch(JSON.stringify(LANGUAGE_PACKS.as), /র/);
});

test('language packs: every word of every area is there, with the same placeholders as English', () => {
  for (const lang of PACKED) {
    let all = 0;
    let own = 0;
    for (const area of APP_AREA_NAMES) {
      const en = english(area);
      const words = packArea(lang, area)!;
      assert.deepEqual(Object.keys(words), Object.keys(en), `${lang} ${area}`);
      for (const [key, word] of Object.entries(words)) {
        assert.ok(word.trim(), `${lang} ${area}.${key} is empty`);
        assert.deepEqual(placeholders(word), placeholders(en[key]!), `${lang} ${area}.${key}`);
        all++;
        if (SCRIPT[lang]!.test(word)) own++;
      }
    }
    // Not only stand-ins: words added since the packs were made are few, and so are names kept in Latin letters.
    assert.ok(own > all * 0.8, `${lang}: only ${own} of ${all} words are in its script`);
  }
});

test("language packs: the landing page's words are all there", () => {
  for (const lang of PACKED) {
    const story = packStory(lang)!;
    assert.deepEqual(Object.keys(story), STORY_STRING_KEYS, lang);
    assert.equal(story.quoteParts.length, 3, lang);
    assert.equal(story.rels.length, STORY_STRINGS.en.rels.length, lang);
    for (const rel of [...story.quoteParts, ...story.rels]) assert.ok(rel.trim(), lang);
  }
});

test('language packs: a word whose English has changed since is shown in Hindi or English, and that answer is never kept', async () => {
  const words = english('nav');
  const was = words.langTitle!;
  words.langTitle = 'Pick a language';
  try {
    assert.equal(packArea('ta', 'nav')!.langTitle, 'Pick a language');
    assert.equal(packArea('mr', 'nav')!.langTitle, (APP_AREAS.nav.hi as Record<string, string>).langTitle);
    const { call, repo } = makeApp({ appTranslate: packAppTranslator, storyTranslate: packStoryTranslator });
    const r = await call('GET', '/api/i18n/app?lang=ta');
    assert.equal(r.status, 200);
    assert.equal(r.json.partial, true);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    await sleep(10);
    assert.equal(await repo.getSetting(appI18nSettingName('nav', 'ta')), undefined);
  } finally {
    words.langTitle = was;
  }
  assert.match(packArea('ta', 'nav')!.langTitle!, SCRIPT.ta!);
});

test('language packs: a pack with no words in it is no language, rather than one in English', async () => {
  const pack = LANGUAGE_PACKS.ta!;
  LANGUAGE_PACKS.ta = { areas: {}, story: {} };
  try {
    assert.equal(packArea('ta', 'nav'), undefined);
    const { call } = makeApp({ appTranslate: packAppTranslator, storyTranslate: packStoryTranslator });
    const r = await call('GET', '/api/i18n/app?lang=ta');
    assert.equal(r.status, 503);
    assert.equal(r.json.error.code, 'translate_off');
  } finally {
    LANGUAGE_PACKS.ta = pack;
  }
});

test('language packs: the API serves every language with no AI and keeps a copy in the database', async () => {
  const { call, repo } = makeApp({ appTranslate: packAppTranslator, storyTranslate: packStoryTranslator });
  for (const lang of PACKED) {
    const r = await call('GET', `/api/i18n/app?lang=${lang}`);
    assert.equal(r.status, 200, `${lang}: ${JSON.stringify(r.json)}`);
    assert.equal(r.json.missing, undefined, lang);
    assert.equal(r.json.partial, packAppTranslator.standsIn!(lang) || undefined, lang);
    assert.deepEqual(r.json.story, packStory(lang));
    assert.deepEqual(r.json.areas.nav, packArea(lang, 'nav'));
    const story = await call('GET', `/api/i18n/story?lang=${lang}`);
    assert.deepEqual(story.json.strings, packStory(lang));
  }
  await sleep(10);
  assert.deepEqual(await repo.getSetting(appI18nSettingName('nav', 'bho' as StoryLang)), packArea('bho', 'nav'));
});

test('language packs: a copy that cannot be saved never holds the words back', async () => {
  const { call, repo } = makeApp({ appTranslate: packAppTranslator, storyTranslate: packStoryTranslator });
  repo.initSetting = async () => {
    throw new Error('database is read only');
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    const r = await call('GET', '/api/i18n/app?lang=kok');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.story, packStory('kok'));
    await sleep(10);
  } finally {
    console.warn = warn;
  }
});
