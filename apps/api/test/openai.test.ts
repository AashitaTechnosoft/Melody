/**
 * The live OpenAI path (AI_PROVIDER=openai), with `fetch` stubbed. No network calls are made.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { LiveAi } from '../src/ai/service.ts';
import { openAiCaller } from '../src/ai/openai.ts';
import { loadConfig } from '../src/config.ts';
import { draftInput, makeApp } from './helpers.ts';
import type { Song } from '../src/shared.ts';

type Reply = { status?: number; json: unknown; headers?: Record<string, string> };

function stubOpenAi(replies: Reply[]) {
  const requests: { url: string; headers: Headers; body: any }[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    requests.push({ url, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
    const r = replies.shift();
    if (!r) throw new Error('unexpected extra request');
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { 'content-type': 'application/json', ...r.headers } });
  };
  const ai = new LiveAi(openAiCaller({ apiKey: 'sk-test', model: 'gpt-test', fetch: fetch as typeof globalThis.fetch }), 'openai');
  return { ai, requests };
}

const reply = (data: unknown, extra: Record<string, unknown> = {}): Reply => ({
  json: {
    id: 'resp_test',
    model: 'gpt-test',
    status: 'completed',
    output: [
      { type: 'reasoning', summary: [] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(data) }] },
    ],
    ...extra,
  },
});

const lyrics = {
  title: 'City Lights',
  key: 'A minor',
  lines: [
    { section: 'verse', part: 'male', text: 'Headlights painting the wet road gold' },
    { section: 'verse', part: 'female', text: 'Radio low and the windows down' },
    { section: 'chorus', part: 'both', text: 'Drive with me under city lights' },
    { section: 'chorus', part: 'both', text: 'Stay with me through the endless nights' },
  ],
};

test('openai draft: sends a strict json_schema Responses request and builds the Song', async () => {
  const { ai, requests } = stubOpenAi([reply(lyrics)]);
  const { call } = makeApp({ ai });
  const r = await call('POST', '/api/songs/draft', draftInput);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const song = r.json as Song;
  assert.equal(song.title, 'City Lights');
  assert.equal(song.key, 'A minor');
  assert.deepEqual(song.lines.map((l) => l.part), lyrics.lines.map((l) => l.part));

  const req = requests[0];
  assert.equal(req.url, 'https://api.openai.com/v1/responses');
  assert.equal(req.headers.get('authorization'), 'Bearer sk-test');
  assert.equal(req.body.model, 'gpt-test');
  assert.equal(req.body.reasoning.effort, 'medium');
  assert.equal(req.body.store, false);
  assert.match(req.body.instructions, /mukhda = "chorus", antara = "verse"/);
  const fmt = req.body.text.format;
  assert.equal(fmt.type, 'json_schema');
  assert.equal(fmt.strict, true);
  assert.equal(fmt.schema.$schema, undefined);
  assert.equal(fmt.schema.additionalProperties, false);
  assert.deepEqual(fmt.schema.required, ['title', 'key', 'lines']);
});

test('openai: refusal → 422, incomplete → 502, bad JSON shape → 502', async () => {
  const refused = stubOpenAi([{ json: { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] } }]);
  assert.equal((await makeApp({ ai: refused.ai }).call('POST', '/api/songs/draft', draftInput)).status, 422);

  const cut = stubOpenAi([reply(lyrics, { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } })]);
  const r2 = await makeApp({ ai: cut.ai }).call('POST', '/api/songs/draft', draftInput);
  assert.equal(r2.status, 502);
  assert.equal((r2.json as any).error?.code ?? (r2.json as any).code, 'ai_bad_output');

  const wrong = stubOpenAi([reply({ title: 'x' })]);
  assert.equal((await makeApp({ ai: wrong.ai }).call('POST', '/api/songs/draft', draftInput)).status, 502);
});

test('openai: HTTP errors map to the same codes as Claude', async () => {
  const busy = stubOpenAi([{ status: 429, json: { error: { message: 'slow down' } }, headers: { 'retry-after': '7' } }]);
  const r = await makeApp({ ai: busy.ai }).call('POST', '/api/songs/draft', draftInput);
  assert.equal(r.status, 503);

  const auth = stubOpenAi([{ status: 401, json: { error: { message: 'bad key' } } }]);
  const r2 = await makeApp({ ai: auth.ai }).call('POST', '/api/songs/draft', draftInput);
  assert.equal(r2.status, 502);
  assert.equal((r2.json as any).error.code, 'ai_auth');
});

test('openai: a 429 for an empty account says so, not "busy", and is not tried again', async () => {
  const empty = { status: 429, json: { error: { code: 'credit_balance_exhausted', type: 'insufficient_quota', message: 'You have no credits remaining.' } } };
  const draft = stubOpenAi([empty]);
  const r = await makeApp({ ai: draft.ai }).call('POST', '/api/songs/draft', draftInput);
  assert.equal(r.status, 503);
  assert.equal((r.json as any).error.code, 'ai_no_credit');

  // A `fast` call normally falls back to the main model; with no credit that would only fail twice.
  const requests: unknown[] = [];
  const fetch = async () => {
    requests.push(1);
    return new Response(JSON.stringify(empty.json), { status: 429 });
  };
  const call = openAiCaller({ apiKey: 'sk-test', model: 'gpt-test', fastModel: 'gpt-fast', fetch: fetch as typeof globalThis.fetch });
  await assert.rejects(call({ label: 'x', system: 's', user: 'u', effort: 'low', fast: true, schema: z.object({ a: z.string() }) }), { code: 'ai_no_credit' });
  assert.equal(requests.length, 1);
});

test('openai: a model the key may not use is named in the error', async () => {
  for (const status of [403, 404]) {
    const { ai } = stubOpenAi([{ status, json: { error: { message: 'no access to model', code: 'model_not_found' } } }]);
    const r = await makeApp({ ai }).call('POST', '/api/songs/draft', draftInput);
    assert.equal(r.status, 502);
    assert.equal((r.json as any).error.code, 'ai_model');
    assert.match((r.json as any).error.message, /gpt-test/);
  }
});

test('hindi lyrics are asked for in Devanagari, and takes that differ only in vowel signs are kept', async () => {
  const take = (title: string, first: string) => ({ angle: 'a', title, lines: [first, 'दो', 'तीन', 'चार'].map((text) => ({ section: 'verse', part: 'both', text })) });
  const { ai, requests } = stubOpenAi([reply({ suggestions: [take('दिल', 'दिन'), take('दल', 'दान')] })]);
  const out = await ai.suggestLyrics({ thoughts: 'बचपन का दोस्त', mood: 'nostalgic', genre: 'bollywood', language: 'hindi', isDuet: false, count: 2 });
  assert.deepEqual(out.map((s) => s.title), ['दिल', 'दल']);
  assert.match(requests[0].body.input, /Devanagari/);
});

test('config: AI_PROVIDER=openai needs OPENAI_API_KEY for live mode', () => {
  const quiet = console.warn;
  console.warn = () => {};
  try {
    assert.equal(loadConfig({ AI_MODE: 'live', AI_PROVIDER: 'openai' }).aiMode, 'off');
    const cfg = loadConfig({ AI_MODE: 'live', AI_PROVIDER: 'openai', OPENAI_API_KEY: 'sk', OPENAI_MODEL: 'gpt-x' });
    assert.equal(cfg.aiMode, 'live');
    assert.equal(cfg.aiProvider, 'openai');
    assert.equal(cfg.openAiModel, 'gpt-x');
    assert.equal(loadConfig({}).aiProvider, 'anthropic');
  } finally {
    console.warn = quiet;
  }
});
