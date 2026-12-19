import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRepo } from '../src/repo.ts';
import { pickTribute } from '../src/ai/service.ts';
import { tributeUserPrompt } from '../src/ai/prompts.ts';
import { writeFileSync } from 'node:fs';
import { makeApp } from './helpers.ts';
import { languageReciter } from '../src/dedications/recite.ts';
import type { Pcm, Reciter } from '../src/dedications/recite.ts';
import type { Ffmpeg } from '../src/tools/audio.ts';
import { mockSongs, tributeKey } from '../src/shared.ts';
import type { Dedication, DedicationPerson, Song, Tribute } from '../src/shared.ts';

const person: DedicationPerson = { name: 'Archana', relation: 'our senior', occasion: 'birthday', details: 'PEC 1987, loves dancing', from: 'Pankaj', language: 'hindi' };

function take(opening: string[], extra: Partial<{ headline: string; closing: string[] }> = {}) {
  return { angle: 'spirit', headline: 'Happy Birthday Archana', opening, closing: ['Keep smiling', 'Happy Birthday, Archana!'], ...extra };
}

function dedication(id: string, updatedAt: string): Dedication {
  return {
    id,
    person,
    photoIds: ['p1'],
    tribute: { headline: 'Happy Birthday Archana', opening: ['a', 'b', 'c', 'd'], closing: ['e', 'f'] },
    songId: null,
    recitation: null,
    videoId: null,
    credit: { show: true, creator: 'Pankaj' },
    createdAt: updatedAt,
    updatedAt,
  };
}

test('tributeUserPrompt carries the person as data and asks for N takes', () => {
  const p = tributeUserPrompt({ person, count: 2, photoNotes: ['green lehenga'] });
  assert.ok(p.includes('<person>'));
  assert.ok(p.includes('Archana'));
  assert.ok(p.includes('PEC 1987, loves dancing'));
  assert.ok(p.includes('Write exactly 2 different takes'));
  assert.ok(p.includes('Devanagari'));
});

test('pickTribute cleans and refuses short takes', () => {
  const long = 'word '.repeat(16).trim(); // 79 chars
  const out = pickTribute([take(['a1', 'b2', 'c3']), take(['  one ', '', long, 'three', 'four'])], { count: 1 });
  assert.equal(out.length, 1);
  assert.equal(out[0].opening.length, 4);
  assert.equal(out[0].opening[0], 'one');
  assert.ok(out[0].opening[1].length <= 70 && out[0].opening[1].length > 40);
  assert.ok(!out[0].opening[1].endsWith(' ') && !out[0].opening[1].endsWith('wor'));
  assert.throws(() => pickTribute([take(['a1', 'b2', 'c3'])], { count: 1 }), /ai_bad_output|only 0 of 1/);
});

test('repo saves, lists newest first, and deletes dedications', async () => {
  const repo = new MemoryRepo();
  const a = dedication('d1', '2026-12-19T10:00:00.000Z');
  const b = dedication('d2', '2026-12-19T11:00:00.000Z');
  await repo.saveDedication('u1', a);
  await repo.saveDedication('u1', b);
  assert.deepEqual((await repo.listDedications('u1')).map((d) => d.id), ['d2', 'd1']);
  await repo.saveDedication('u1', { ...a, updatedAt: '2026-12-19T12:00:00.000Z', songId: 's1' });
  assert.deepEqual((await repo.listDedications('u1')).map((d) => d.id), ['d1', 'd2']);
  assert.equal((await repo.getDedication('u1', 'd1'))?.songId, 's1');
  assert.equal(await repo.getDedication('u2', 'd1'), undefined);
  assert.deepEqual(await repo.listDedications('u2'), []);
  assert.equal(await repo.deleteDedication('u2', 'd1'), false);
  assert.equal(await repo.deleteDedication('u1', 'd1'), true);
  assert.equal(await repo.deleteDedication('u1', 'd1'), false);
  assert.deepEqual((await repo.listDedications('u1')).map((d) => d.id), ['d2']);
});


// ---------- /api/dedications ----------

function png(): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, 100);
  new DataView(b.buffer).setUint32(20, 100);
  return b;
}

/** One second of audio (1000 samples at 1000 Hz) per line. */
const fakeReciter: Reciter & { lines: string[] } = {
  name: 'fake',
  lines: [],
  async recite(line) {
    this.lines.push(line);
    return { samples: new Int16Array(1000).fill(1000), sampleRate: 1000 };
  },
};

const tribute: Tribute = { headline: 'Happy Birthday Archana', opening: ['one', 'two', 'three', 'four'], closing: ['five', 'six'] };

async function setupRoutes(opts: { reciter?: Reciter } = {}) {
  const mixes: string[][] = [];
  const videos: string[][] = [];
  const ffmpeg: Ffmpeg = async (args) => {
    const out = args.at(-1)!;
    if (out.endsWith('.m4a')) mixes.push(args);
    if (out.endsWith('.mp4')) videos.push(args);
    if (out.endsWith('.m4a') || out.endsWith('.mp4')) writeFileSync(out, 'x');
    return '';
  };
  const ctx = makeApp({ ffmpeg, reciter: opts.reciter });
  const signUp = async (email: string) => {
    const r = await ctx.call('POST', '/api/auth/signup', { email, password: 'correct horse' });
    const headers = { Authorization: `Bearer ${r.json.token}` };
    const call = (method: string, path: string, body?: unknown) => ctx.call(method, path, body, headers);
    const photo = async () => {
      const res = await ctx.app.request('/api/photos', { method: 'POST', headers: { ...headers, 'Content-Type': 'image/png' }, body: new Blob([png() as Uint8Array<ArrayBuffer>]) });
      return ((await res.json()) as any).id as string;
    };
    return { id: r.json.user.id as string, call, photo };
  };
  return { ...ctx, mixes, videos, signUp };
}

const put = (photoIds: string[], extra: Record<string, unknown> = {}) => ({
  person,
  photoIds,
  tribute,
  songId: null,
  credit: { show: true, creator: 'Pankaj' },
  ...extra,
});

test('tribute: a guest is refused; a user gets 2 takes with the name', async () => {
  const ctx = await setupRoutes();
  assert.equal((await ctx.call('POST', '/api/dedications/tribute', { person })).status, 403);
  const a = await ctx.signUp('a@example.test');
  const r = await a.call('POST', '/api/dedications/tribute', { person });
  assert.equal(r.status, 200);
  assert.equal(r.json.takes.length, 2);
  assert.ok(r.json.takes[0].headline.includes('Archana'));
  assert.equal(r.json.generationId, undefined);
});

test('tribute checks the person', async () => {
  const ctx = await setupRoutes();
  const a = await ctx.signUp('a@example.test');
  const post = (body: Record<string, unknown>) => a.call('POST', '/api/dedications/tribute', { person, ...body });
  assert.equal((await post({ person: { ...person, name: 'x'.repeat(41) } })).status, 400);
  assert.equal((await post({ person: { ...person, details: 'short' } })).status, 400);
  assert.equal((await post({ person: { ...person, occasion: 'xmas' } })).status, 400);
  const many = Array.from({ length: 21 }, () => crypto.randomUUID());
  assert.equal((await post({ photoIds: many })).status, 400);
  assert.equal((await post({ count: 4 })).status, 400);
});

test('PUT then GET returns the dedication; another user gets 404; an unknown song is 404', async () => {
  const ctx = await setupRoutes();
  const a = await ctx.signUp('a@example.test');
  const b = await ctx.signUp('b@example.test');
  const photo = await a.photo();
  assert.equal((await a.call('PUT', '/api/dedications/d1', put([photo], { songId: 'nope' }))).status, 404);
  const saved = await a.call('PUT', '/api/dedications/d1', put([photo]));
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.tribute, tribute);
  assert.equal(saved.json.recitation, null);
  assert.equal((await a.call('GET', '/api/dedications/d1')).json.person.name, 'Archana');
  assert.equal((await a.call('GET', '/api/dedications')).json.length, 1);
  assert.equal((await b.call('GET', '/api/dedications/d1')).status, 404);
  assert.equal((await b.call('GET', '/api/dedications')).json.length, 0);
  // Tribute lines are checked, never rewritten.
  assert.equal((await a.call('PUT', '/api/dedications/d2', put([], { tribute: { ...tribute, opening: ['a', 'b', 'c'] } }))).status, 400);
  assert.equal((await a.call('PUT', '/api/dedications/d2', put([], { tribute: { ...tribute, closing: ['x'.repeat(71), 'b'] } }))).status, 400);
});

test('recite stores two parts with timed lines; 409 without a tribute and 503 without a reciter', async () => {
  const ctx = await setupRoutes({ reciter: fakeReciter });
  const a = await ctx.signUp('a@example.test');
  await a.call('PUT', '/api/dedications/d0', put([], { tribute: null }));
  const noTribute = await a.call('POST', '/api/dedications/d0/recite', {});
  assert.equal(noTribute.status, 409);
  assert.equal(noTribute.json.error.code, 'tribute_missing');
  await a.call('PUT', '/api/dedications/d1', put([]));
  const r = await a.call('POST', '/api/dedications/d1/recite', { voice: 'female' });
  assert.equal(r.status, 200);
  const rec = r.json.recitation;
  assert.equal(rec.voice, 'female');
  assert.equal(rec.tributeKey, tributeKey(tribute));
  assert.equal(rec.opening.lines.length, 4);
  assert.deepEqual(rec.opening.lines[0], { text: 'one', startMs: 600, endMs: 1600 });
  assert.equal(rec.closing.lines.length, 2);
  assert.ok(ctx.storage.objects.has('dedications/d1/opening.wav'));
  assert.ok(ctx.storage.objects.has('dedications/d1/closing.wav'));
  assert.equal(ctx.storage.keyForUrl(rec.opening.url), 'dedications/d1/opening.wav');
  assert.equal((await a.call('GET', '/api/dedications/d1')).json.recitation.opening.url, rec.opening.url);

  const bare = await setupRoutes();
  const b = await bare.signUp('b@example.test');
  await b.call('PUT', '/api/dedications/d1', put([]));
  const none = await b.call('POST', '/api/dedications/d1/recite', {});
  assert.equal(none.status, 503);
});

test('recite stores nothing when a line fails', async () => {
  const failing: Reciter = { name: 'bad', recite: async (line) => (line === 'five' ? Promise.reject(new Error('down')) : { samples: new Int16Array(10).fill(1), sampleRate: 1000 }) };
  const ctx = await setupRoutes({ reciter: failing });
  const a = await ctx.signUp('a@example.test');
  await a.call('PUT', '/api/dedications/d1', put([]));
  assert.equal((await a.call('POST', '/api/dedications/d1/recite', {})).status, 502);
  assert.equal(ctx.storage.objects.size, 0);
  assert.equal((await a.call('GET', '/api/dedications/d1')).json.recitation, null);
});

test('PUT with a changed tribute drops the recitation and its files; the same tribute keeps it', async () => {
  const ctx = await setupRoutes({ reciter: fakeReciter });
  const a = await ctx.signUp('a@example.test');
  await a.call('PUT', '/api/dedications/d1', put([]));
  await a.call('POST', '/api/dedications/d1/recite', {});
  const same = await a.call('PUT', '/api/dedications/d1', put([], { tribute: { ...tribute, headline: 'A new title', opening: tribute.opening.map((l) => ` ${l} `) } }));
  assert.ok(same.json.recitation, 'trimming and the headline do not change what is spoken');
  const changed = await a.call('PUT', '/api/dedications/d1', put([], { tribute: { ...tribute, opening: ['one', 'two', 'three', 'four changed'] } }));
  assert.equal(changed.json.recitation, null);
  assert.equal(ctx.storage.objects.size, 0);
  assert.equal((await a.call('GET', '/api/dedications/d1')).json.recitation, null);
});

test('DELETE removes the recitation files and is safe to repeat', async () => {
  const ctx = await setupRoutes({ reciter: fakeReciter });
  const a = await ctx.signUp('a@example.test');
  await a.call('PUT', '/api/dedications/d1', put([]));
  await a.call('POST', '/api/dedications/d1/recite', {});
  assert.equal((await a.call('DELETE', '/api/dedications/d1')).status, 204);
  assert.equal((await a.call('DELETE', '/api/dedications/d1')).status, 204);
  assert.equal(ctx.storage.objects.size, 0);
  assert.equal((await a.call('GET', '/api/dedications/d1')).status, 404);
});

test('video: 409 recitation_missing, then song_not_ready while the song is generating, then it starts', async () => {
  const ctx = await setupRoutes({ reciter: fakeReciter });
  const a = await ctx.signUp('a@example.test');
  const photo = await a.photo();
  const audio = await ctx.storage.put('songs/ded/full.wav', new Uint8Array([1, 2, 3]), 'audio/wav');
  const base = structuredClone(mockSongs[0]);
  const song: Song = { ...base, id: 'ded-song', status: 'generating', durationMs: 20_000, audio: { full: audio } };
  await ctx.repo.saveSong(a.id, song);
  await a.call('PUT', '/api/dedications/d1', put([photo], { songId: song.id }));

  const noRecitation = await a.call('POST', '/api/dedications/d1/video', {});
  assert.equal(noRecitation.status, 409);
  assert.equal(noRecitation.json.error.code, 'recitation_missing');
  await a.call('POST', '/api/dedications/d1/recite', {});
  const notReady = await a.call('POST', '/api/dedications/d1/video', {});
  assert.equal(notReady.status, 409);
  assert.equal(notReady.json.error.code, 'song_not_ready');
  assert.equal(ctx.videos.length, 0);

  await ctx.repo.saveSong(a.id, { ...song, status: 'ready' });
  const started = await a.call('POST', '/api/dedications/d1/video', {});
  assert.equal(started.status, 202);
  await ctx.photoVideos!.idle();
  const done = (await a.call('GET', `/api/photo-videos/${started.json.id}`)).json;
  assert.equal(done.status, 'done', done.error);
  // The mix delays the song by the recited opening (6.8 s here) less its fade-in; the video is the whole song, framed.
  assert.ok(ctx.mixes[0].join(' ').includes('adelay='));
  const graph = ctx.videos[0][ctx.videos[0].indexOf('-filter_complex') + 1];
  assert.match(graph, /boxblur/);
  assert.match(graph, /credit/);
  assert.equal((await a.call('GET', '/api/dedications/d1')).json.videoId, started.json.id);

  // A recitation made before the tribute changed is refused too.
  await a.call('PUT', '/api/dedications/d1', put([photo], { songId: song.id, tribute: { ...tribute, closing: ['five', 'six', 'seven'] } }));
  assert.equal((await a.call('POST', '/api/dedications/d1/video', {})).json.error.code, 'recitation_missing');
});

test('languageReciter: Gemini first, OpenAI first for Urdu, and only the providers that are set', async () => {
  const calls: string[] = [];
  const fake = (name: string, ok = true): Reciter => ({
    name,
    recite: async () => {
      calls.push(name);
      if (!ok) throw new Error(`${name} down`);
      return { samples: new Int16Array(1), sampleRate: 1000 } satisfies Pcm;
    },
  });
  const both = languageReciter({ gemini: fake('gemini'), openai: fake('openai') });
  await both.recite('x', { voice: 'male', language: 'hindi' });
  await both.recite('x', { voice: 'male', language: 'urdu' });
  assert.deepEqual(calls, ['gemini', 'openai']);
  calls.length = 0;
  await languageReciter({ gemini: fake('gemini', false), openai: fake('openai') }).recite('x', { voice: 'male', language: 'english' });
  assert.deepEqual(calls, ['gemini', 'openai']);
  calls.length = 0;
  await languageReciter({ openai: fake('openai') }).recite('x', { voice: 'male', language: 'hindi' });
  assert.deepEqual(calls, ['openai']);
  await assert.rejects(languageReciter({}).recite('x', { voice: 'male', language: 'hindi' }), /No speech provider/);
});
