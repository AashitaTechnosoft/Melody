import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRepo } from '../src/repo.ts';
import { LiveAi, pickTribute } from '../src/ai/service.ts';
import type { StructuredCaller } from '../src/ai/service.ts';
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
  const out = pickTribute([take(['a1', 'b2', 'c3']), take(['  one ', '', long, 'three', 'four'])], { count: 1, person });
  assert.equal(out.length, 1);
  assert.equal(out[0].opening.length, 4);
  assert.equal(out[0].opening[0], 'one');
  assert.ok(out[0].opening[1].length <= 70 && out[0].opening[1].length > 40);
  assert.ok(!out[0].opening[1].endsWith(' ') && !out[0].opening[1].endsWith('wor'));
  assert.throws(() => pickTribute([take(['a1', 'b2', 'c3'])], { count: 1, person }), /ai_bad_output|only 0 of 1/);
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

const [D0, D1, D2] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];

const tribute: Tribute = { headline: 'Happy Birthday Archana', opening: ['one', 'two', 'three', 'four'], closing: ['five', 'six'] };

async function setupRoutes(opts: { reciter?: Reciter } = {}) {
  const mixes: string[][] = [];
  const videos: string[][] = [];
  const frames: string[][] = [];
  const ffmpeg: Ffmpeg = async (args) => {
    const out = args.at(-1)!;
    if (out.endsWith('.m4a')) mixes.push(args);
    // Only the videos: a story also makes its picture turn by turn (piece-*.mp4).
    if (out.endsWith('video.mp4')) videos.push(args);
    if (out.includes('framed-')) frames.push(args);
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
  return { ...ctx, mixes, videos, frames, signUp };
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

test('read: a guest is refused; a user gets the form from their words; too few words are refused', async () => {
  const ctx = await setupRoutes();
  const details = 'Meri maa Sunita ka 50th birthday hai. From Rahul';
  assert.equal((await ctx.call('POST', '/api/dedications/read', { details })).status, 403);
  const a = await ctx.signUp('a@example.test');
  const r = await a.call('POST', '/api/dedications/read', { details });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.reading, { name: 'Sunita', relation: 'maa', occasion: 'birthday', from: 'Rahul', language: 'hindi' });
  assert.equal((await a.call('POST', '/api/dedications/read', { details: 'short' })).status, 400);
});

test('readPerson asks the fast model, and takes a name only when the words hold it', async () => {
  const answers = [
    { name: 'Sunita', relation: 'maa', occasion: 'birthday', from: '', language: 'hindi' },
    { name: 'Priya', relation: 'maa', occasion: null, from: 'Rahul', language: null },
    { name: 'Maa', relation: 'maa', occasion: null, from: '', language: null },
  ];
  const calls: { label: string; fast?: boolean; user: string }[] = [];
  const ai = new LiveAi((async (c: { label: string; fast?: boolean; user: string }) => {
    calls.push(c);
    return answers[calls.length - 1];
  }) as unknown as StructuredCaller);
  const words = 'meri maa sunita ke liye kuch likho';
  assert.equal((await ai.readPerson(words)).name, 'Sunita');
  // Names that are not in the words, or are only the relation, are left out.
  assert.deepEqual(await ai.readPerson(words), { name: '', relation: 'maa', occasion: null, from: '', language: null });
  assert.equal((await ai.readPerson(words)).name, '');
  assert.equal(calls[0].label, 'person');
  assert.equal(calls[0].fast, true);
  assert.ok(calls[0].user.includes(`<words>\n${words}\n</words>`));
});

test('matchPhotos places each pick by the number of its pair, leaving a skipped pair without one', async () => {
  const calls: { label: string; user: string }[] = [];
  const ai = new LiveAi((async (c: { label: string; user: string }) => {
    calls.push(c);
    return { shots: [{ pair: 3, photo: 1 }, { pair: 1, photo: 2 }, { pair: 9, photo: 1 }] };
  }) as unknown as StructuredCaller);
  assert.deepEqual(await ai.matchPhotos({ photos: ['a scooter', 'a desk'], pairs: ['one / two', 'three / four', 'five'] }), [1, -1, 0]);
  assert.equal(calls[0].label, 'match');
  assert.ok(calls[0].user.includes('<pairs>\n1. one / two\n2. three / four\n3. five\n</pairs>'));
});

test('tribute checks the person', async () => {
  const ctx = await setupRoutes();
  const a = await ctx.signUp('a@example.test');
  const post = (body: Record<string, unknown>) => a.call('POST', '/api/dedications/tribute', { person, ...body });
  assert.equal((await post({ person: { ...person, name: 'x'.repeat(41) } })).status, 400);
  assert.equal((await post({ person: { ...person, details: 'x'.repeat(1501) } })).status, 400);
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
  assert.equal((await a.call('PUT', `/api/dedications/${D1}`, put([photo], { songId: 'nope' }))).status, 404);
  const saved = await a.call('PUT', `/api/dedications/${D1}`, put([photo]));
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.tribute, tribute);
  assert.equal(saved.json.recitation, null);
  assert.equal((await a.call('GET', `/api/dedications/${D1}`)).json.person.name, 'Archana');
  assert.equal((await a.call('GET', '/api/dedications')).json.length, 1);
  assert.equal((await b.call('GET', `/api/dedications/${D1}`)).status, 404);
  assert.equal((await b.call('GET', '/api/dedications')).json.length, 0);
  // Tribute lines are checked, never rewritten.
  assert.equal((await a.call('PUT', `/api/dedications/${D2}`, put([], { tribute: { ...tribute, opening: ['a', 'b', 'c'] } }))).status, 400);
  assert.equal((await a.call('PUT', `/api/dedications/${D2}`, put([], { tribute: { ...tribute, closing: ['x'.repeat(71), 'b'] } }))).status, 400);
});

test('recite stores two parts with timed lines; 409 without a tribute and 503 without a reciter', async () => {
  const ctx = await setupRoutes({ reciter: fakeReciter });
  const a = await ctx.signUp('a@example.test');
  await a.call('PUT', `/api/dedications/${D0}`, put([], { tribute: null }));
  const noTribute = await a.call('POST', `/api/dedications/${D0}/recite`, {});
  assert.equal(noTribute.status, 409);
  assert.equal(noTribute.json.error.code, 'tribute_missing');
  await a.call('PUT', `/api/dedications/${D1}`, put([]));
  const r = await a.call('POST', `/api/dedications/${D1}/recite`, { voice: 'female' });
  assert.equal(r.status, 200);
  const rec = r.json.recitation;
  assert.equal(rec.voice, 'female');
  assert.equal(rec.tributeKey, tributeKey(tribute));
  assert.equal(rec.opening.lines.length, 4);
  // The opening is paced towards 35 s: with lines this short its pauses double.
  assert.deepEqual(rec.opening.lines[0], { text: 'one', startMs: 1200, endMs: 2200 });
  assert.equal(rec.closing.lines[0].startMs, 600);
  assert.equal(rec.closing.lines.length, 2);
  const openingKey = ctx.storage.keyForUrl(rec.opening.url)!;
  assert.match(openingKey, new RegExp(`^dedications/${a.id}/${D1}/opening-\\w+\\.wav$`));
  assert.ok(ctx.storage.objects.has(openingKey));
  assert.ok(ctx.storage.objects.has(ctx.storage.keyForUrl(rec.closing.url)!));
  assert.equal((await a.call('GET', `/api/dedications/${D1}`)).json.recitation.opening.url, rec.opening.url);

  const bare = await setupRoutes();
  const b = await bare.signUp('b@example.test');
  await b.call('PUT', `/api/dedications/${D1}`, put([]));
  const none = await b.call('POST', `/api/dedications/${D1}/recite`, {});
  assert.equal(none.status, 503);
});

test('recite stores nothing when a line fails', async () => {
  const failing: Reciter = { name: 'bad', recite: async (line) => (line === 'five' ? Promise.reject(new Error('down')) : { samples: new Int16Array(10).fill(1), sampleRate: 1000 }) };
  const ctx = await setupRoutes({ reciter: failing });
  const a = await ctx.signUp('a@example.test');
  await a.call('PUT', `/api/dedications/${D1}`, put([]));
  assert.equal((await a.call('POST', `/api/dedications/${D1}/recite`, {})).status, 502);
  assert.equal(ctx.storage.objects.size, 0);
  assert.equal((await a.call('GET', `/api/dedications/${D1}`)).json.recitation, null);
});

test('PUT with a changed tribute drops the recitation and its files; the same tribute keeps it', async () => {
  const ctx = await setupRoutes({ reciter: fakeReciter });
  const a = await ctx.signUp('a@example.test');
  await a.call('PUT', `/api/dedications/${D1}`, put([]));
  await a.call('POST', `/api/dedications/${D1}/recite`, {});
  const same = await a.call('PUT', `/api/dedications/${D1}`, put([], { tribute: { ...tribute, headline: 'A new title', opening: tribute.opening.map((l) => ` ${l} `) } }));
  assert.ok(same.json.recitation, 'trimming and the headline do not change what is spoken');
  const changed = await a.call('PUT', `/api/dedications/${D1}`, put([], { tribute: { ...tribute, opening: ['one', 'two', 'three', 'four changed'] } }));
  assert.equal(changed.json.recitation, null);
  assert.equal(ctx.storage.objects.size, 0);
  assert.equal((await a.call('GET', `/api/dedications/${D1}`)).json.recitation, null);
});

test('re-reciting gives new keys and deletes the old files', async () => {
  const ctx = await setupRoutes({ reciter: fakeReciter });
  const a = await ctx.signUp('a@example.test');
  await a.call('PUT', `/api/dedications/${D1}`, put([]));
  const first = (await a.call('POST', `/api/dedications/${D1}/recite`, {})).json.recitation;
  await new Promise((r) => setTimeout(r, 5));
  const second = (await a.call('POST', `/api/dedications/${D1}/recite`, { voice: 'male' })).json.recitation;
  assert.notEqual(second.opening.url, first.opening.url);
  assert.notEqual(second.closing.url, first.closing.url);
  assert.equal(ctx.storage.objects.size, 2);
  assert.ok(ctx.storage.objects.has(ctx.storage.keyForUrl(second.opening.url)!));
  assert.equal((await a.call('GET', `/api/dedications/${D1}`)).json.recitation.opening.url, second.opening.url);
});

/** A reciter that speaks only when `release()` is called, so a test can edit the dedication mid-recite. */
function gatedReciter() {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const reciter: Reciter = { name: 'gated', recite: async () => (await gate, { samples: new Int16Array(1000).fill(1000), sampleRate: 1000 }) };
  return { reciter, release };
}

test('a songId saved while reciting is kept, and the recitation is saved too', async () => {
  const g = gatedReciter();
  const ctx = await setupRoutes({ reciter: g.reciter });
  const a = await ctx.signUp('a@example.test');
  const song: Song = { ...structuredClone(mockSongs[0]), id: 'ded-song', status: 'generating' };
  await ctx.repo.saveSong(a.id, song);
  await a.call('PUT', `/api/dedications/${D1}`, put([]));
  const reciting = a.call('POST', `/api/dedications/${D1}/recite`, {});
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await a.call('PUT', `/api/dedications/${D1}`, put([], { songId: song.id }))).json.songId, song.id);
  g.release();
  assert.equal((await reciting).status, 200);
  const now = (await a.call('GET', `/api/dedications/${D1}`)).json;
  assert.equal(now.songId, song.id);
  assert.ok(now.recitation);
});

test('a tribute changed while reciting: 409, nothing stored, the new files are deleted', async () => {
  const g = gatedReciter();
  const ctx = await setupRoutes({ reciter: g.reciter });
  const a = await ctx.signUp('a@example.test');
  await a.call('PUT', `/api/dedications/${D1}`, put([]));
  const reciting = a.call('POST', `/api/dedications/${D1}/recite`, {});
  await new Promise((r) => setTimeout(r, 20));
  await a.call('PUT', `/api/dedications/${D1}`, put([], { tribute: { ...tribute, opening: ['one', 'two', 'three', 'four changed'] } }));
  g.release();
  const res = await reciting;
  assert.equal(res.status, 409);
  assert.equal(res.json.error.code, 'tribute_changed');
  assert.equal(ctx.storage.objects.size, 0);
  const now = (await a.call('GET', `/api/dedications/${D1}`)).json;
  assert.equal(now.recitation, null);
  assert.equal(now.tribute.opening[3], 'four changed');
});

test('a dedication deleted while reciting: 404 and the new files are deleted', async () => {
  const g = gatedReciter();
  const ctx = await setupRoutes({ reciter: g.reciter });
  const a = await ctx.signUp('a@example.test');
  await a.call('PUT', `/api/dedications/${D1}`, put([]));
  const reciting = a.call('POST', `/api/dedications/${D1}/recite`, {});
  await new Promise((r) => setTimeout(r, 20));
  await a.call('DELETE', `/api/dedications/${D1}`);
  g.release();
  assert.equal((await reciting).status, 404);
  assert.equal(ctx.storage.objects.size, 0);
});

test('DELETE removes the recitation files and is safe to repeat', async () => {
  const ctx = await setupRoutes({ reciter: fakeReciter });
  const a = await ctx.signUp('a@example.test');
  await a.call('PUT', `/api/dedications/${D1}`, put([]));
  await a.call('POST', `/api/dedications/${D1}/recite`, {});
  assert.equal((await a.call('DELETE', `/api/dedications/${D1}`)).status, 204);
  assert.equal((await a.call('DELETE', `/api/dedications/${D1}`)).status, 204);
  assert.equal(ctx.storage.objects.size, 0);
  assert.equal((await a.call('GET', `/api/dedications/${D1}`)).status, 404);
});

test('video: 409 recitation_missing, then song_not_ready while the song is generating, then it starts', async () => {
  const ctx = await setupRoutes({ reciter: fakeReciter });
  const a = await ctx.signUp('a@example.test');
  const photo = await a.photo();
  const audio = await ctx.storage.put('songs/ded/full.wav', new Uint8Array([1, 2, 3]), 'audio/wav');
  const base = structuredClone(mockSongs[0]);
  const song: Song = { ...base, id: 'ded-song', status: 'generating', durationMs: 20_000, audio: { full: audio } };
  await ctx.repo.saveSong(a.id, song);
  await a.call('PUT', `/api/dedications/${D1}`, put([photo], { songId: song.id }));

  const noRecitation = await a.call('POST', `/api/dedications/${D1}/video`, {});
  assert.equal(noRecitation.status, 409);
  assert.equal(noRecitation.json.error.code, 'recitation_missing');
  await a.call('POST', `/api/dedications/${D1}/recite`, {});
  const notReady = await a.call('POST', `/api/dedications/${D1}/video`, {});
  assert.equal(notReady.status, 409);
  assert.equal(notReady.json.error.code, 'song_not_ready');
  assert.equal(ctx.videos.length, 0);

  await ctx.repo.saveSong(a.id, { ...song, status: 'ready' });
  const started = await a.call('POST', `/api/dedications/${D1}/video`, {});
  assert.equal(started.status, 202);
  await ctx.photoVideos!.idle();
  const done = (await a.call('GET', `/api/photo-videos/${started.json.id}`)).json;
  assert.equal(done.status, 'done', done.error);
  // The mix delays the song by the recited opening (6.8 s here) less its fade-in; the video is the whole song, framed.
  assert.ok(ctx.mixes[0].join(' ').includes('adelay='));
  const graph = ctx.videos[0][ctx.videos[0].indexOf('-filter_complex') + 1];
  assert.doesNotMatch(graph, /boxblur/); // the photos were framed beforehand, one small call each
  assert.equal(ctx.frames.length, 1);
  assert.match(ctx.frames[0].join(' '), /boxblur=30:2/);
  assert.match(graph, /credit/);
  assert.equal((await a.call('GET', `/api/dedications/${D1}`)).json.videoId, started.json.id);

  // A video with the credit off has no credit card.
  await a.call('PUT', `/api/dedications/${D1}`, put([photo], { songId: song.id, credit: { show: false, creator: 'Pankaj' } }));
  const quiet = await a.call('POST', `/api/dedications/${D1}/video`, {});
  assert.equal(quiet.status, 202);
  await ctx.photoVideos!.idle();
  const quietGraph = ctx.videos[1][ctx.videos[1].indexOf('-filter_complex') + 1];
  assert.doesNotMatch(quietGraph, /credit/);

  // A recitation made before the tribute changed is refused too.
  await a.call('PUT', `/api/dedications/${D1}`, put([photo], { songId: song.id, tribute: { ...tribute, closing: ['five', 'six', 'seven'] } }));
  assert.equal((await a.call('POST', `/api/dedications/${D1}/video`, {})).json.error.code, 'recitation_missing');
});

test('video: 409 photos_missing without photos, before anything starts', async () => {
  const ctx = await setupRoutes({ reciter: fakeReciter });
  const a = await ctx.signUp('a@example.test');
  const audio = await ctx.storage.put('songs/ded/full.wav', new Uint8Array([1, 2, 3]), 'audio/wav');
  const song: Song = { ...structuredClone(mockSongs[0]), id: 'ded-song', status: 'ready', durationMs: 20_000, audio: { full: audio } };
  await ctx.repo.saveSong(a.id, song);
  await a.call('PUT', `/api/dedications/${D1}`, put([], { songId: song.id }));
  await a.call('POST', `/api/dedications/${D1}/recite`, {});
  const res = await a.call('POST', `/api/dedications/${D1}/video`, {});
  assert.equal(res.status, 409);
  assert.equal(res.json.error.code, 'photos_missing');
  assert.equal(ctx.videos.length, 0);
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
  const warn = console.warn;
  console.warn = () => {};
  after(() => (console.warn = warn));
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

/** Makes getDedication answer late (what it read is stale by then), the way a slow database does: `delays` is used up one per call, then 0. */
function slowReads(repo: MemoryRepo) {
  const state = { delays: [] as number[] };
  const read = repo.getDedication.bind(repo);
  repo.getDedication = async (userId, id) => {
    const at = state.delays.shift() ?? 0;
    const d = await read(userId, id);
    await new Promise((r) => setTimeout(r, at));
    return d;
  };
  return state;
}

test('PUT and recite at the same time lose nothing, whichever one reads first', async () => {
  const ctx = await setupRoutes({ reciter: fakeReciter });
  const a = await ctx.signUp('a@example.test');
  const song: Song = { ...structuredClone(mockSongs[0]), id: 'ded-song', status: 'generating' };
  await ctx.repo.saveSong(a.id, song);
  await a.call('PUT', `/api/dedications/${D1}`, put([]));
  const first = (await a.call('POST', `/api/dedications/${D1}/recite`, {})).json.recitation;
  assert.ok(first);
  const slow = slowReads(ctx.repo);
  const filesOf = (r: any) => [r.opening.url, r.closing?.url].map((u: string) => ctx.storage.keyForUrl(u)!);

  // The recite is slow: it speaks, then PUT saves the songId, then the recite saves. The songId must survive.
  slow.delays = [0, 150];
  const reciting = a.call('POST', `/api/dedications/${D1}/recite`, { voice: 'male' });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal((await a.call('PUT', `/api/dedications/${D1}`, put([], { songId: song.id }))).status, 200);
  assert.equal((await reciting).status, 200);
  const afterB = (await a.call('GET', `/api/dedications/${D1}`)).json;
  assert.equal(afterB.songId, song.id);
  assert.equal(afterB.recitation.voice, 'male');
  for (const key of filesOf(afterB.recitation)) assert.ok(await ctx.storage.get(key), 'the stored recitation has its files');

  // The PUT is the slow one: the recite saves first. The new recitation must stay, with its files.
  slow.delays = [150];
  const putting = a.call('PUT', `/api/dedications/${D1}`, put([], { songId: song.id }));
  await new Promise((r) => setTimeout(r, 30));
  slow.delays = [];
  const second = await a.call('POST', `/api/dedications/${D1}/recite`, { voice: 'female' });
  assert.equal(second.status, 200);
  assert.equal((await putting).status, 200);
  const afterA = (await a.call('GET', `/api/dedications/${D1}`)).json;
  assert.equal(afterA.recitation.voice, 'female');
  assert.deepEqual(afterA.recitation, second.json.recitation);
  for (const key of filesOf(afterA.recitation)) assert.ok(await ctx.storage.get(key), 'the stored recitation has its files');
});

test('video: what was saved while it started is kept, and the videoId is added', async () => {
  const ctx = await setupRoutes({ reciter: fakeReciter });
  const a = await ctx.signUp('a@example.test');
  const photo = await a.photo();
  const audio = await ctx.storage.put('songs/ded/full.wav', new Uint8Array([1, 2, 3]), 'audio/wav');
  const song: Song = { ...structuredClone(mockSongs[0]), id: 'ded-song', status: 'ready', durationMs: 20_000, audio: { full: audio } };
  await ctx.repo.saveSong(a.id, song);
  await a.call('PUT', `/api/dedications/${D1}`, put([photo], { songId: song.id }));
  await a.call('POST', `/api/dedications/${D1}/recite`, {});
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const start = ctx.photoVideos!.start.bind(ctx.photoVideos);
  ctx.photoVideos!.start = async (userId, input) => (await gate, start(userId, input));
  const making = a.call('POST', `/api/dedications/${D1}/video`, {});
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await a.call('PUT', `/api/dedications/${D1}`, put([photo], { songId: song.id, credit: { show: false, creator: 'Meera' } }))).status, 200);
  release();
  const started = await making;
  assert.equal(started.status, 202);
  await ctx.photoVideos!.idle();
  const now = (await a.call('GET', `/api/dedications/${D1}`)).json;
  assert.equal(now.videoId, started.json.id);
  assert.deepEqual(now.credit, { show: false, creator: 'Meera' });
  assert.ok(now.recitation);
});

test('updateDedication: the change sees the stored row, may refuse, and saves nothing for undefined', async () => {
  const repo = new MemoryRepo();
  const d = dedication('d1', '2026-12-19T10:00:00.000Z');
  assert.deepEqual(await repo.updateDedication('u1', 'd1', (s) => (s ? undefined : d)), d);
  assert.deepEqual(await repo.getDedication('u1', 'd1'), d);
  assert.equal(await repo.updateDedication('u1', 'd1', () => undefined), undefined);
  await assert.rejects(repo.updateDedication('u1', 'd1', () => { throw new Error('no'); }), /no/);
  // Two at once: neither is lost (no await between the read and the write).
  await Promise.all([1, 2, 3].map((n) => repo.updateDedication('u1', 'd1', (s) => ({ ...s!, photoIds: [...s!.photoIds, `n${n}`] }))));
  assert.equal((await repo.getDedication('u1', 'd1'))!.photoIds.length, 4);
});

test('pickTribute skips takes the server would refuse, and keeps the name in the headline', () => {
  const ok = take(['a1', 'b2', 'c3', 'd4']);
  // A closing of one line cannot be saved (it needs 2): the take is skipped, the next one is used.
  assert.deepEqual(pickTribute([take(['a1', 'b2', 'c3', 'd4'], { closing: ['only one'] }), ok], { count: 1, person }).map((t) => t.closing.length), [2]);
  assert.throws(() => pickTribute([take(['a1', 'b2', 'c3', 'd4'], { closing: ['only one'] })], { count: 1, person }), /only 0 of 1/);
  // A headline is cut at 120, not 40, so the name stays; an empty one becomes the greeting for the person.
  const name = 'Archana Venkataraman-Subramaniam';
  const long = `Happy Birthday to the one and only ${name}`;
  assert.equal(pickTribute([{ ...ok, headline: long }], { count: 1, person })[0].headline, long);
  assert.equal(pickTribute([{ ...ok, headline: '   ' }], { count: 1, person })[0].headline, 'जन्मदिन मुबारक हो Archana!');
  assert.equal(pickTribute([{ ...ok, headline: '' }], { count: 1, person: { ...person, language: 'english' } })[0].headline, 'Happy Birthday, Archana!');
});

test('pickTribute trims a shayari longer than the video has time for, keeping the greeting at the end', () => {
  const long = take(['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7', 'h8'], { closing: ['x', 'y', 'z'] });
  const [t] = pickTribute([long], { count: 1, person });
  assert.deepEqual(t!.opening, ['a1', 'b2', 'c3', 'd4', 'g7', 'h8']);
  assert.deepEqual(t!.closing, ['y', 'z']);
});

test('pickTribute cuts a line at a word, never mid-word or mid-character', () => {
  // 70 characters then a space: the last word is whole and kept.
  const exact = `${'a'.repeat(34)} ${'b'.repeat(35)}`; // 70 chars
  assert.equal(exact.length, 70);
  const out = pickTribute([take([`${exact} tail`, 'x', 'y', 'z'])], { count: 1, person })[0];
  assert.equal(out.opening[0], exact);
  // A hard cut keeps whole characters (an emoji is one code point, two UTF-16 units).
  const emoji = '😀'.repeat(80);
  const cut = pickTribute([take([emoji, 'x', 'y', 'z'])], { count: 1, person })[0].opening[0];
  assert.equal(cut, '😀'.repeat(70));
});

test('recite tells the voice the language the shayari is written in, not the chosen song language', async () => {
  const seen: string[] = [];
  const reciter: Reciter = { name: 'spy', recite: async (_line, o) => (seen.push(o.language), { samples: new Int16Array(1000).fill(1000), sampleRate: 1000 }) };
  const ctx = await setupRoutes({ reciter });
  const a = await ctx.signUp('a@example.test');
  await a.call('PUT', `/api/dedications/${D1}`, put([], { person: { ...person, language: 'tamil' } }));
  assert.equal((await a.call('POST', `/api/dedications/${D1}/recite`, {})).status, 200);
  assert.deepEqual([...new Set(seen)], ['hinglish']);
});
