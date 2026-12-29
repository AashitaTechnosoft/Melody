/**
 * GET /api/i18n/app: every word of the app (all areas) plus the landing page's, per language. Hindi and
 * English are built in; the rest are translated once per area (OpenAI, stubbed here) and kept.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openAiCaller } from '../src/ai/openai.ts';
import { appI18nRoutes, appI18nSettingName, openAiAppTranslator } from '../src/app-i18n.ts';
import { MemoryRepo } from '../src/repo.ts';
import type { AppTranslator } from '../src/app-i18n.ts';
import type { StoryTranslator } from '../src/story-i18n.ts';
import { APP_AREA_NAMES, APP_AREAS, APP_TRANSLATION_VERSION, builtinAppStrings, mockSongs, STORY_LANGS, STORY_STRING_KEYS, STORY_STRINGS } from '../src/shared.ts';
import type { AppArea, StoryLang, StoryStrings } from '../src/shared.ts';
import { mockAudioUrls } from '../src/music/mock.ts';
import { BASE, makeApp, sleep } from './helpers.ts';

/** English with a marker in front (placeholders kept), standing in for a translation. */
const fakeArea = (lang: string, area: AppArea): Record<string, string> =>
  Object.fromEntries(Object.entries(APP_AREAS[area].en as Record<string, string>).map(([k, v]) => [k, `${lang}:${v}`]));

const fakeStory = (lang: string): StoryStrings => {
  const en = STORY_STRINGS.en;
  return Object.fromEntries(STORY_STRING_KEYS.map((k) => [k, Array.isArray(en[k]) ? (en[k] as string[]).map((s) => `${lang}:${s}`) : `${lang}:${en[k]}`])) as unknown as StoryStrings;
};
const storyTranslate: StoryTranslator = async (lang) => fakeStory(lang);

function stub(delayMs = 0) {
  const calls: string[] = [];
  const translate: AppTranslator = async (lang, area) => {
    calls.push(`${area}:${lang}`);
    if (delayMs) await sleep(delayMs);
    return fakeArea(lang, area);
  };
  return { translate, calls };
}

test('i18n app: Hindi and English are built in, with the landing page words', async () => {
  const { call } = makeApp();
  for (const lang of ['hi', 'en'] as const) {
    const r = await call('GET', `/api/i18n/app?lang=${lang}`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { lang, areas: builtinAppStrings(lang), story: STORY_STRINGS[lang] });
    assert.equal(r.headers.get('cache-control'), 'public, max-age=3600');
  }
});

test('i18n app: an unknown language is a 400; without a translator other languages are a 503', async () => {
  const { call } = makeApp({ storyTranslate });
  assert.equal((await call('GET', '/api/i18n/app?lang=xx')).json.error.code, 'bad_lang');
  const r = await call('GET', '/api/i18n/app?lang=ta');
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, 'translate_off');
});

test('i18n app: each area translated once, then kept; the landing page words come along', async () => {
  const { translate, calls } = stub();
  const { call } = makeApp({ appTranslate: translate, storyTranslate });
  const a = await call('GET', '/api/i18n/app?lang=ta&v=abc');
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.deepEqual(Object.keys(a.json.areas).sort(), [...APP_AREA_NAMES].sort());
  for (const area of APP_AREA_NAMES) assert.deepEqual(a.json.areas[area], fakeArea('ta', area));
  assert.deepEqual(a.json.story, fakeStory('ta'));
  const b = await call('GET', '/api/i18n/app?lang=ta');
  assert.deepEqual(b.json, a.json);
  assert.deepEqual([...calls].sort(), APP_AREA_NAMES.map((x) => `${x}:ta`).sort());
});

test('i18n app: two requests at once make one translation per area', async () => {
  const { translate, calls } = stub(20);
  const { call } = makeApp({ appTranslate: translate, storyTranslate });
  const [a, b] = await Promise.all([call('GET', '/api/i18n/app?lang=te'), call('GET', '/api/i18n/app?lang=te')]);
  assert.equal(a.status, 200);
  assert.deepEqual(a.json, b.json);
  assert.equal(calls.length, APP_AREA_NAMES.length);
});

test('i18n app: a lost placeholder is tried once more; then that area comes in English, named in missing, and is not kept', async () => {
  let n = 0;
  const translate: AppTranslator = async (lang, area) => {
    const words = fakeArea(lang, area);
    if (area === 'signin') {
      n++;
      words.worksFor = `${lang}: ten minutes`;
    }
    return words;
  };
  const { call } = makeApp({ appTranslate: translate, storyTranslate });
  const r = await call('GET', '/api/i18n/app?lang=mr');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.missing, ['signin']);
  assert.equal(r.json.areas.signin.title, 'Sign in to Melody');
  assert.equal(r.json.areas.errors.generic, `mr:${APP_AREAS.errors.en.generic}`);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(n, 2);
  assert.equal((await call('GET', '/api/i18n/app?lang=mr')).status, 200);
  assert.equal(n, 4);
});

test('i18n app: when every area fails the answer is the failure', async () => {
  const translate: AppTranslator = async () => ({});
  const { call } = makeApp({ appTranslate: translate, storyTranslate });
  const r = await call('GET', '/api/i18n/app?lang=mr');
  assert.equal(r.status, 502);
  assert.equal(r.json.error.code, 'ai_bad_output');
});

test('i18n app: a second try that comes back whole is kept', async () => {
  let n = 0;
  const translate: AppTranslator = async (lang, area) => {
    const words = fakeArea(lang, area);
    if (area === 'signin' && ++n === 1) delete words.title;
    return words;
  };
  const { call } = makeApp({ appTranslate: translate, storyTranslate });
  const r = await call('GET', '/api/i18n/app?lang=gu');
  assert.equal(r.status, 200);
  assert.equal(r.json.areas.signin.title, 'gu:Sign in to Melody');
  assert.equal(n, 2);
});

test('i18n app: appWarm translates every other language at start, at most 8 areas at once', async () => {
  let running = 0;
  let most = 0;
  const calls: string[] = [];
  const translate: AppTranslator = async (lang, area) => {
    calls.push(`${area}:${lang}`);
    most = Math.max(most, ++running);
    await sleep(2);
    running--;
    return fakeArea(lang, area);
  };
  const { call } = makeApp({ appTranslate: translate, appWarm: true, storyTranslate });
  const others = STORY_LANGS.map((l) => l.code).filter((c) => c !== 'hi' && c !== 'en') as StoryLang[];
  const want = others.length * APP_AREA_NAMES.length;
  for (let i = 0; i < 400 && calls.length < want; i++) await sleep(5);
  await sleep(20);
  assert.equal(calls.length, want);
  assert.ok(most <= 8, `ran ${most} at once`);
  const r = await call('GET', '/api/i18n/app?lang=ur');
  assert.equal(r.status, 200);
  assert.equal(calls.length, want);
});

test('i18n app: open on private-guest servers without a token', async () => {
  const privateGuests = { demoSongs: mockSongs, audioFor: (s: (typeof mockSongs)[number]) => mockAudioUrls(BASE, s) };
  const { translate } = stub();
  const { call } = makeApp({ privateGuests, appTranslate: translate, storyTranslate });
  assert.equal((await call('GET', '/api/i18n/app?lang=hi')).status, 200);
  assert.equal((await call('GET', '/api/i18n/app?lang=bn')).status, 200);
});

/** The routes alone, on a memory repo, waiting `waitMs` for areas being translated. */
function routes(translate: AppTranslator, waitMs: number) {
  const repo = new MemoryRepo({ songs: [] });
  const api = appI18nRoutes({ repo, translate, waitMs, story: async (lang) => fakeStory(lang) });
  const get = async (lang: string) => {
    const r = await api.request(`/app?lang=${lang}`);
    return { status: r.status, cache: r.headers.get('cache-control'), json: (await r.json()) as any };
  };
  return { repo, get };
}

test('i18n app: areas still being translated after the wait come in English, named in missing; the next request has them', async () => {
  let release!: () => void;
  const gate = new Promise<void>((go) => (release = go));
  const translate: AppTranslator = async (lang, area) => {
    if (area === 'signin') await gate;
    return fakeArea(lang, area);
  };
  const { get } = routes(translate, 30);
  const a = await get('ta');
  assert.equal(a.status, 200);
  assert.deepEqual(a.json.missing, ['signin']);
  assert.equal(a.json.areas.signin.title, 'Sign in to Melody');
  assert.equal(a.json.areas.errors.generic, `ta:${APP_AREAS.errors.en.generic}`);
  assert.equal(a.cache, 'no-store');
  release();
  await sleep(5);
  const b = await get('ta');
  assert.equal(b.json.missing, undefined);
  assert.equal(b.json.areas.signin.title, 'ta:Sign in to Melody');
  assert.equal(b.cache, 'public, max-age=3600');
});

test('i18n app: while the new prompt translates, the previous prompt\'s translation is shown', async () => {
  const translate: AppTranslator = () => new Promise(() => {});
  const { repo, get } = routes(translate, 10);
  const old = { ...fakeArea('old', 'signin') };
  await repo.initSetting(appI18nSettingName('signin', 'ta', APP_TRANSLATION_VERSION - 1), old);
  const r = await get('ta');
  assert.equal(r.status, 200);
  assert.equal(r.json.areas.signin.title, 'old:Sign in to Melody');
  assert.equal(r.json.areas.errors.generic, APP_AREAS.errors.en.generic);
  assert.equal(r.json.missing.length, APP_AREA_NAMES.length);
});

test('i18n app: a language a visitor asks for goes ahead of the warm-up', async () => {
  const order: string[] = [];
  const translate: AppTranslator = async (lang, area) => {
    order.push(lang);
    await sleep(5);
    return fakeArea(lang, area);
  };
  const { call } = makeApp({ appTranslate: translate, appWarm: true, storyTranslate });
  await sleep(2);
  const warming = order[0]!;
  assert.notEqual(warming, 'ur');
  const r = await call('GET', '/api/i18n/app?lang=ur');
  assert.equal(r.status, 200);
  assert.equal(r.json.missing, undefined);
  // Every Urdu area started before the rest of the language being warmed up.
  assert.ok(order.lastIndexOf('ur') < order.lastIndexOf(warming), order.join(' '));
});

test('openAiAppTranslator: sends a json_schema with every key of the area', async () => {
  const requests: any[] = [];
  const fetch = async (_input: string | URL | Request, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)));
    const json = {
      id: 'resp_test',
      model: 'gpt-test',
      status: 'completed',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(fakeArea('ur', 'signin')) }] }],
    };
    return new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const translate = openAiAppTranslator(openAiCaller({ apiKey: 'sk-test', model: 'gpt-test', fetch: fetch as typeof globalThis.fetch }));
  assert.deepEqual(await translate('ur', 'signin'), fakeArea('ur', 'signin'));
  const req = requests[0];
  assert.deepEqual(Object.keys(req.text.format.schema.properties).sort(), Object.keys(APP_AREAS.signin.en).sort());
  assert.match(req.instructions, /Urdu/);
  assert.match(req.instructions, /\{placeholder\}/);
  assert.match(req.instructions, /Never leave an ordinary English word in English letters/);
  assert.match(req.input, /Sign in to Melody/);
});
