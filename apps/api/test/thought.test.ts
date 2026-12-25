/** POST /api/thought/read, and the reading going back into the song and shayari writers. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.ts';
import { MockAi } from './mock-ai.ts';
import { LiveAi } from '../src/ai/service.ts';
import { openAiCaller } from '../src/ai/openai.ts';
import { lyricsUserPrompt, readingText, shayariUserPrompt, suggestUserPrompt } from '../src/ai/prompts.ts';
import type { ThoughtReading } from '../src/shared.ts';

const reading: ThoughtReading = {
  asksFor: 'shayari',
  occasion: 'his first death anniversary',
  speaker: 'a daughter',
  speakerGender: 'female',
  addressee: 'her late father',
  feeling: 'grief, tender',
  heart: 'The house still waits for the sound of him coming home.',
  meanings: [{ detail: 'unki purani chappal', meaning: 'his footsteps, him coming home' }],
  mood: 'sad',
  genre: 'acoustic',
  blend: [],
  tempo: 'slow',
  theme: 'missing',
  style: 'simple',
  summary: 'पापा की याद',
};

test('thought: read gives the reading, in the app language', async () => {
  const { call } = makeApp({ ai: new MockAi() });
  const r = await call('POST', '/api/thought/read', { thoughts: 'mere bete ka pehla birthday hai', uiLanguage: 'hi' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.reading.mood, 'happy');
  assert.equal(r.json.reading.genre, 'bollywoodDance');
  assert.equal(r.json.reading.summary, 'जन्मदिन की ख़ुशी');
});

test('thought: read refuses a thought too short to understand', async () => {
  const { call } = makeApp({ ai: new MockAi() });
  assert.equal((await call('POST', '/api/thought/read', { thoughts: 'hi' })).status, 400);
});

test('thought: the reading sent with a suggest request reaches the writer', async () => {
  const ai = new MockAi();
  const { call } = makeApp({ ai });
  const thoughts = 'papa ko gaye ek saal ho gaya';
  const s = await call('POST', '/api/shayari/suggest', { thoughts, lines: 2, theme: 'missing', reading });
  assert.equal(s.status, 200, JSON.stringify(s.json));
  const l = await call('POST', '/api/songs/suggest', { thoughts, mood: 'sad', genre: 'acoustic', language: 'hindi', isDuet: false, count: 2, reading });
  assert.equal(l.status, 200, JSON.stringify(l.json));
  assert.deepEqual(ai.readings, [reading, reading]);
});

test('thought: a reading out of bounds is refused, one left out is fine', async () => {
  const ai = new MockAi();
  const { call } = makeApp({ ai });
  const ask = { thoughts: 'papa ki yaad', lines: 2 };
  assert.equal((await call('POST', '/api/shayari/suggest', { ...ask, reading: { ...reading, mood: 'angry' } })).status, 400);
  assert.equal((await call('POST', '/api/shayari/suggest', { ...ask, reading: { ...reading, heart: 'x'.repeat(301) } })).status, 400);
  assert.equal((await call('POST', '/api/shayari/suggest', { ...ask, reading: { ...reading, theme: 'auto' } })).status, 400);
  assert.equal((await call('POST', '/api/shayari/suggest', ask)).status, 200);
  assert.deepEqual(ai.readings, [undefined]);
});

test('thought: the writers get the heart of it, what the details mean and the voice', () => {
  const text = readingText(reading, 'shayari');
  assert.match(text, /<reading>/);
  assert.match(text, /Heart of it: The house still waits/);
  assert.match(text, /"unki purani chappal" stands for his footsteps/);
  assert.match(text, /Voice: a daughter \(female\), to or about her late father/);
  assert.match(text, /female verb forms/);
  assert.equal(readingText(undefined, 'song'), '');

  const song = { thoughts: 'x', mood: 'sad', genre: 'acoustic', language: 'hindi', isDuet: false, reading } as const;
  assert.match(suggestUserPrompt({ ...song, count: 2 }), /<reading>/);
  assert.match(lyricsUserPrompt({ ...song, tempo: 'slow' }), /<reading>/);
  assert.match(shayariUserPrompt({ thoughts: 'x', lines: 2, theme: 'missing', style: 'simple', language: 'hindi', ghazal: false, penName: '', count: 3, reading }), /<reading>/);
  assert.doesNotMatch(shayariUserPrompt({ thoughts: 'x', lines: 2, theme: 'missing', style: 'simple', language: 'hindi', ghazal: false, penName: '', count: 3 }), /<reading>/);
});

// ---------- the live call, with fetch stubbed ----------

const reply = (data: unknown, status = 200) =>
  new Response(JSON.stringify(status === 200 ? { model: 'm', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(data) }] }] } : { error: { message: 'model_not_found' } }), {
    status,
    headers: { 'content-type': 'application/json' },
  });

function stub(replies: Response[]) {
  const models: string[] = [];
  const fetch = async (_: unknown, init?: RequestInit) => {
    models.push(JSON.parse(String(init?.body)).model);
    return replies.shift() ?? reply({}, 500);
  };
  return { models, ai: new LiveAi(openAiCaller({ apiKey: 'sk', model: 'main-model', fastModel: 'fast-model', fetch: fetch as typeof globalThis.fetch }), 'openai') };
}

const raw = { ...reading, heart: `  ${reading.heart}  `, blend: ['acoustic', 'lofi', 'pop'], meanings: [...reading.meanings, { detail: '', meaning: 'nothing' }] };

test('thought: reading runs on the fast model and is tidied', async () => {
  const { ai, models } = stub([reply(raw)]);
  const r = await ai.readThought('papa ki chappal', 'hi');
  assert.deepEqual(models, ['fast-model']);
  assert.equal(r.heart, reading.heart);
  // The main style is never blended with itself, and at most one more is mixed in.
  assert.deepEqual(r.blend, ['lofi']);
  assert.deepEqual(r.meanings, reading.meanings);
});

test('thought: when the key may not use the fast model, the main model reads it', async () => {
  const { ai, models } = stub([reply(null, 404), reply(raw)]);
  const r = await ai.readThought('papa ki chappal', 'en');
  assert.deepEqual(models, ['fast-model', 'main-model']);
  assert.equal(r.mood, 'sad');
});

test('thought: writing stays on the main model', async () => {
  const { ai, models } = stub([reply({ shayaris: [{ angle: 'a', title: 'आहट', lines: ['एक', 'दो'], glossary: [], highlights: ['एक'] }] })]);
  await ai.suggestShayari({ thoughts: 'x', lines: 2, theme: 'missing', style: 'simple', language: 'hindi', ghazal: false, penName: '', count: 1 });
  // Written, then proofread.
  assert.deepEqual(models, ['main-model', 'main-model']);
});
