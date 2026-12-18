/**
 * GET /api/i18n/story: the landing page's words per language. Hindi and English are built in; the rest
 * are translated once (OpenAI, stubbed here) and kept.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openAiCaller } from '../src/ai/openai.ts';
import { openAiStoryTranslator } from '../src/story-i18n.ts';
import type { StoryTranslator } from '../src/story-i18n.ts';
import { mockSongs, STORY_LANGS, STORY_STRING_KEYS, STORY_STRINGS } from '../src/shared.ts';
import type { StoryLang, StoryStrings } from '../src/shared.ts';
import { mockAudioUrls } from '../src/music/mock.ts';
import { BASE, makeApp, sleep } from './helpers.ts';

/** English with a marker in front, standing in for a translation. */
const fake = (lang: string): StoryStrings => {
  const en = STORY_STRINGS.en;
  return Object.fromEntries(STORY_STRING_KEYS.map((k) => [k, Array.isArray(en[k]) ? (en[k] as string[]).map((s) => `${lang}:${s}`) : `${lang}:${en[k]}`])) as unknown as StoryStrings;
};

function stubTranslator(delayMs = 0) {
  const calls: StoryLang[] = [];
  const translate: StoryTranslator = async (lang) => {
    calls.push(lang);
    if (delayMs) await sleep(delayMs);
    return fake(lang);
  };
  return { translate, calls };
}

test('i18n story: Hindi and English are built in', async () => {
  const { call } = makeApp();
  for (const lang of ['hi', 'en'] as const) {
    const r = await call('GET', `/api/i18n/story?lang=${lang}`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { lang, strings: STORY_STRINGS[lang] });
    assert.equal(r.headers.get('cache-control'), 'public, max-age=3600');
  }
});

test('i18n story: an unknown or missing language is a 400', async () => {
  const { call } = makeApp();
  assert.equal((await call('GET', '/api/i18n/story?lang=xx')).json.error.code, 'bad_lang');
  const r = await call('GET', '/api/i18n/story');
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, 'bad_lang');
});

test('i18n story: without a translator other languages are a 503', async () => {
  const { call } = makeApp();
  const r = await call('GET', '/api/i18n/story?lang=ta');
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, 'translate_off');
});

test('i18n story: translated once, then kept', async () => {
  const { translate, calls } = stubTranslator();
  const { call } = makeApp({ storyTranslate: translate });
  const a = await call('GET', '/api/i18n/story?lang=ta');
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.deepEqual(a.json, { lang: 'ta', strings: fake('ta') });
  assert.equal(a.headers.get('cache-control'), 'public, max-age=3600');
  const b = await call('GET', '/api/i18n/story?lang=ta');
  assert.equal(b.status, 200);
  assert.deepEqual(b.json.strings, fake('ta'));
  assert.deepEqual(calls, ['ta']);
});

test('i18n story: two requests at once make one translation', async () => {
  const { translate, calls } = stubTranslator(20);
  const { call } = makeApp({ storyTranslate: translate });
  const [a, b] = await Promise.all([call('GET', '/api/i18n/story?lang=te'), call('GET', '/api/i18n/story?lang=te')]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.deepEqual(a.json, b.json);
  assert.deepEqual(calls, ['te']);
});

test('i18n story: storyWarm translates every other language once at start, one at a time', async () => {
  let running = 0;
  let most = 0;
  const calls: StoryLang[] = [];
  const translate: StoryTranslator = async (lang) => {
    calls.push(lang);
    most = Math.max(most, ++running);
    await sleep(2);
    running--;
    return fake(lang);
  };
  const { call } = makeApp({ storyTranslate: translate, storyWarm: true });
  const others = STORY_LANGS.map((l) => l.code).filter((c) => c !== 'hi' && c !== 'en');
  for (let i = 0; i < 200 && calls.length < others.length; i++) await sleep(5);
  await sleep(20);
  assert.deepEqual([...calls].sort(), [...others].sort());
  assert.equal(most, 1);
  const r = await call('GET', '/api/i18n/story?lang=ur');
  assert.deepEqual(r.json.strings, fake('ur'));
  assert.equal(calls.length, others.length);
});

test('i18n story: a translation missing a string is a 502 and is not kept', async () => {
  let n = 0;
  const translate: StoryTranslator = async (lang) => {
    n++;
    const s = fake(lang) as unknown as Record<string, unknown>;
    delete s.whoFor;
    return s as unknown as StoryStrings;
  };
  const { call } = makeApp({ storyTranslate: translate });
  const r = await call('GET', '/api/i18n/story?lang=mr');
  assert.equal(r.status, 502);
  assert.equal(r.json.error.code, 'ai_bad_output');
  assert.equal((await call('GET', '/api/i18n/story?lang=mr')).status, 502);
  assert.equal(n, 2);
});

test('i18n story: open on private-guest servers without a token', async () => {
  const privateGuests = { demoSongs: mockSongs, audioFor: (s: (typeof mockSongs)[number]) => mockAudioUrls(BASE, s) };
  const { translate } = stubTranslator();
  const { call } = makeApp({ privateGuests, storyTranslate: translate });
  assert.equal((await call('GET', '/api/i18n/story?lang=hi')).status, 200);
  assert.equal((await call('GET', '/api/i18n/story?lang=bn')).status, 200);
  assert.equal((await call('GET', '/api/songs')).status, 401);
});

test('openAiStoryTranslator: sends a json_schema with every key and returns the strings', async () => {
  const requests: any[] = [];
  const fetch = async (_input: string | URL | Request, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)));
    const json = {
      id: 'resp_test',
      model: 'gpt-test',
      status: 'completed',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(fake('ur')) }] }],
    };
    return new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const translate = openAiStoryTranslator(openAiCaller({ apiKey: 'sk-test', model: 'gpt-test', fetch: fetch as typeof globalThis.fetch }));
  const out = await translate('ur');
  assert.deepEqual(out, fake('ur'));

  assert.equal(requests.length, 1);
  const body = requests[0];
  assert.equal(body.reasoning.effort, 'low');
  assert.equal(body.text.format.type, 'json_schema');
  const schema = body.text.format.schema;
  assert.deepEqual(Object.keys(schema.properties).sort(), [...STORY_STRING_KEYS].sort());
  assert.deepEqual([...schema.required].sort(), [...STORY_STRING_KEYS].sort());
  assert.equal(schema.properties.rels.type, 'array');
  assert.match(body.instructions, /Urdu/);
  assert.match(body.input, /Didi/);
});

test('openAiStoryTranslator: the wrong number of relations is a 502', async () => {
  const bad = { ...fake('ta'), rels: ['one', 'two'] };
  const fetch = async () =>
    new Response(JSON.stringify({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(bad) }] }] }), { status: 200 });
  const translate = openAiStoryTranslator(openAiCaller({ apiKey: 'sk-test', model: 'gpt-test', fetch: fetch as typeof globalThis.fetch }));
  await assert.rejects(translate('ta'), (err: any) => err.status === 502 && err.code === 'ai_bad_output');
});
