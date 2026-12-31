import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import {
  FallbackReciter,
  GeminiReciter,
  OpenAiReciter,
  RECITE_GAPS,
  gapsToFit,
  joinRecitation,
  reciteAll,
  spokenLanguage,
  type Pcm,
  type Reciter,
} from '../src/dedications/recite.ts';

const opts = { voice: 'male', language: 'hindi' } as const;
const clip = (n: number, rate = 1000, v = 1): Pcm => ({ samples: new Int16Array(n).fill(v), sampleRate: rate });

function wavOf(samples: Int16Array, rate = 24000): Buffer {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + samples.length * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(samples.length * 2, 40);
  Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).copy(b, 44);
  return b;
}

const geminiReply = (bytes: Buffer) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: bytes.toString('base64') } }] } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

test('joinRecitation times', () => {
  const r = joinRecitation([clip(1000), clip(2000), clip(500)], ['a', 'b', 'c']);
  assert.deepEqual(r.lines, [
    { text: 'a', startMs: 600, endMs: 1600 },
    { text: 'b', startMs: 2100, endMs: 4100 },
    { text: 'c', startMs: 5100, endMs: 5600 },
  ]);
  assert.equal(r.durationMs, 6800);
  assert.equal(r.wav.length, 44 + 2 * 6800);
  assert.equal(Buffer.from(r.wav.subarray(0, 4)).toString('ascii'), 'RIFF');
  assert.equal(RECITE_GAPS.tailMs, 1200);
});

test('gapsToFit shortens the pauses when the lines run long, and never stretches them', () => {
  const six = (ms: number) => Array.from({ length: 6 }, () => clip(ms));
  const lasts = (ms: number) => joinRecitation(six(ms), [], gapsToFit(six(ms), 30_000)).durationMs;
  assert.equal(lasts(4000), 24_000 + 5300); // well inside the time: the usual pauses
  assert.equal(lasts(4500), 30_000); // 27 s spoken: the pauses shorten to fit
  assert.equal(lasts(6000), 36_000 + 2650); // they at most halve
});

test('joinRecitation resamples clips to the first clip rate and places the audio', () => {
  const r = joinRecitation([clip(1000, 1000, 5), clip(1000, 2000, 7)], ['a', 'b']);
  const pcm = new Int16Array(r.wav.buffer, r.wav.byteOffset + 44, (r.wav.length - 44) / 2);
  assert.equal(pcm[0], 0); // lead silence
  assert.equal(pcm[600], 5); // first clip starts at 600 ms
  assert.equal(pcm[2100], 7); // line 0 is even, so a 500 ms gap: the second clip starts at 1600 + 500
  assert.equal(pcm[2599], 7);
  assert.equal(r.lines[1]?.startMs, 2100);
  assert.equal(r.lines[1]?.endMs, 2600); // 1000 samples at 2000 Hz = 500 ms
});

class Fake implements Reciter {
  calls: string[] = [];
  constructor(readonly name: string, private readonly failOn: string[] = [], private readonly samples = 3) {}
  async recite(line: string): Promise<Pcm> {
    this.calls.push(line);
    if (this.failOn.includes(line)) throw new Error(`${this.name} failed on ${line}`);
    return clip(this.samples, 24000, 1);
  }
}

test('FallbackReciter uses the next provider per line', async () => {
  const a = new Fake('a', ['two']);
  const b = new Fake('b');
  const f = new FallbackReciter([a, b]);
  mock.method(console, 'warn', () => {});
  await f.recite('one', opts);
  await f.recite('two', opts);
  await f.recite('three', opts);
  assert.deepEqual(a.calls, ['one', 'two', 'three']);
  assert.deepEqual(b.calls, ['two']);
});

test('FallbackReciter: a clip with no audio falls through to the next provider; all empty rejects', async () => {
  const empty = new Fake('a', [], 0);
  const good = new Fake('b');
  mock.method(console, 'warn', () => {});
  const pcm = await new FallbackReciter([empty, good]).recite('one', opts);
  assert.ok(pcm.samples.length > 0);
  assert.deepEqual(good.calls, ['one']);
  await assert.rejects(reciteAll(new FallbackReciter([new Fake('a', [], 0), new Fake('b', [], 0)]), ['one'], opts));
});

test('spokenLanguage is the language the lines are written in', () => {
  assert.equal(spokenLanguage(['mubarak ho aapko'], 'tamil'), 'hinglish');
  assert.equal(spokenLanguage(['जन्मदिन मुबारक'], 'tamil'), 'hindi');
  assert.equal(spokenLanguage(['سالگرہ مبارک'], 'hindi'), 'urdu');
  assert.equal(spokenLanguage(['Happy birthday'], 'english'), 'english');
});

test('reciteAll rejects when a line fails on every provider', async () => {
  const f = new FallbackReciter([new Fake('a', ['two']), new Fake('b', ['two'])]);
  mock.method(console, 'warn', () => {});
  await assert.rejects(reciteAll(f, ['one', 'two', 'three'], opts));
});

test('reciteAll rejects an empty clip with recitation_empty', async () => {
  await assert.rejects(reciteAll(new Fake('a', [], 0), ['one'], opts), (e: { code?: string }) => e.code === 'recitation_empty');
});

test('reciteAll keeps order and runs at most 3 at once', async () => {
  let live = 0;
  let peak = 0;
  const r: Reciter = {
    name: 'slow',
    async recite(line) {
      live++;
      peak = Math.max(peak, live);
      await new Promise((res) => setTimeout(res, 5));
      live--;
      return clip(Number(line) + 1, 24000);
    },
  };
  const out = await reciteAll(r, ['0', '1', '2', '3', '4', '5', '6'], opts);
  assert.deepEqual(out.map((c) => c.samples.length), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(peak, 3);
});

test('GeminiReciter sends the voice and style apart from the verbatim line, and decodes a WAV', async () => {
  let url = '';
  let headers: Record<string, string> = {};
  let body: any;
  const g = new GeminiReciter({
    apiKey: 'k',
    model: 'gemini-3.8-flash-tts',
    fetch: (async (u: string, init: RequestInit) => {
      url = u;
      headers = init.headers as Record<string, string>;
      body = JSON.parse(String(init.body));
      return geminiReply(wavOf(Int16Array.from([100, -200, 300]), 24000));
    }) as unknown as typeof fetch,
  });
  const pcm = await g.recite('कुछ लोग उम्र से नहीं', opts);
  assert.deepEqual(Array.from(pcm.samples), [100, -200, 300]);
  assert.equal(pcm.sampleRate, 24000);
  assert.match(url, /models\/gemini-3\.8-flash-tts:generateContent$/);
  assert.equal(headers['x-goog-api-key'], 'k');
  const part = body.contents[0].parts[0];
  assert.equal(part.text, 'कुछ लोग उम्र से नहीं');
  assert.match(part.speech_metadata.style, /Hindi shayari/);
  assert.equal(body.generationConfig.speechConfig.voiceConfig.voice, 'Charon');
  assert.deepEqual(body.generationConfig.responseModalities, ['AUDIO']);
  assert.equal(body.systemInstruction, undefined);
  assert.equal(body.generationConfig.temperature, undefined);
});

test('GeminiReciter decodes raw 24 kHz PCM and picks the female voice', async () => {
  let body: any;
  const raw = Buffer.from(Int16Array.from([1, 2]).buffer);
  const g = new GeminiReciter({
    apiKey: 'k',
    model: 'm',
    fetch: (async (_u: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return geminiReply(raw);
    }) as unknown as typeof fetch,
  });
  const pcm = await g.recite('x', { voice: 'female', language: 'urdu' });
  assert.deepEqual(Array.from(pcm.samples), [1, 2]);
  assert.equal(pcm.sampleRate, 24000);
  assert.equal(body.generationConfig.speechConfig.voiceConfig.voice, 'Sulafat');
  assert.match(body.contents[0].parts[0].speech_metadata.style, /Urdu shayari/);
});

test('GeminiReciter fails on an HTTP error or a reply without audio', async () => {
  const bad = (res: Response) => new GeminiReciter({ apiKey: 'k', model: 'm', fetch: (async () => res) as unknown as typeof fetch });
  await assert.rejects(bad(new Response('no', { status: 500 })).recite('x', opts));
  await assert.rejects(bad(new Response('{"candidates":[]}', { status: 200 })).recite('x', opts));
});

test('OpenAiReciter sends the line as input and the style as instructions, reads raw PCM', async () => {
  let url = '';
  let headers: Record<string, string> = {};
  let body: any;
  const o = new OpenAiReciter({
    apiKey: 'sk',
    model: 'gpt-4o-mini-tts',
    fetch: (async (u: string, init: RequestInit) => {
      url = u;
      headers = init.headers as Record<string, string>;
      body = JSON.parse(String(init.body));
      return new Response(Buffer.from(Int16Array.from([5, 6, 7, 8]).buffer), { status: 200 });
    }) as unknown as typeof fetch,
  });
  const pcm = await o.recite('मेरी पंक्ति', { voice: 'female', language: 'hinglish' });
  assert.equal(url, 'https://api.openai.com/v1/audio/speech');
  assert.equal(headers.authorization, 'Bearer sk');
  assert.equal(body.input, 'मेरी पंक्ति');
  assert.equal(body.voice, 'nova');
  assert.equal(body.response_format, 'pcm');
  assert.equal(body.model, 'gpt-4o-mini-tts');
  assert.match(body.instructions, /Hindi shayari/);
  assert.deepEqual(Array.from(pcm.samples), [5, 6, 7, 8]);
  assert.equal(pcm.sampleRate, 24000);
});
