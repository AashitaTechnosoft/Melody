import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACESTEP_LINE_SYLLABLES, ACESTEP_LYRICS_MAX, AceStepClient, AceStepMusicProvider, caption, keyScale, lyricsText, DEFAULT_TAKES, LOCKED_MIN_TAKES, MAX_TAKES, parseJsonLenient, singableLines, songAudioPrefix, text2musicParams, wellSung } from '../src/music/acestep.ts';
import { lyricsUserPrompt, sectionUserPrompt } from '../src/ai/prompts.ts';
import { CreateSongInputSchema } from '../src/schemas.ts';
import { StemSplitClient } from '../src/music/split.ts';
import type { LineTimer } from '../src/music/timing.ts';
import { MemoryStorage } from '../src/storage/storage.ts';
import { loadConfig } from '../src/config.ts';
import { draftSong } from './mock-ai.ts';
import { GENRE_TEMPO, GENRES, mockSongs, MOODS, relayoutSong, syllableCount } from '../src/shared.ts';
import type { CreateSongInput, Song } from '../src/shared.ts';

const BASE = 'http://gpu.test:8001';
const wrap = (data: unknown, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ data, code: 200, error: null, timestamp: 1, extra: null, ...extra }), { headers: { 'content-type': 'application/json' } });

interface Call {
  url: string;
  method: string;
  headers: Headers;
  body: unknown;
}

/** A fake ACE-Step server: `handle` answers each request; every call is recorded. */
function fakeFetch(handle: (path: string, call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const body = init?.body instanceof FormData ? init.body : typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const call = { url, method: init?.method ?? 'GET', headers: new Headers(init?.headers), body };
    calls.push(call);
    const u = new URL(url);
    return handle(u.pathname, call);
  }) as typeof fetch;
  return { f, calls };
}

const noSleep = async () => {};

test('client: release → poll until done → download, with bearer auth', async () => {
  let polls = 0;
  const { f, calls } = fakeFetch((path) => {
    if (path === '/release_task') return wrap({ task_id: 't1', status: 'queued', queue_position: 1 });
    if (path === '/query_result') {
      polls++;
      if (polls < 3) return wrap([{ task_id: 't1', status: 0, result: '[]' }]);
      return wrap([{ task_id: 't1', status: 1, result: JSON.stringify([{ file: '/v1/audio?path=%2Ftmp%2Fa.mp3', metas: { bpm: 90 } }]) }]);
    }
    if (path === '/v1/audio') return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mpeg' } });
    return new Response('nope', { status: 404 });
  });
  const client = new AceStepClient({ baseUrl: `${BASE}/`, apiKey: 'sekret', fetch: f, sleep: noSleep });
  const ticks: number[] = [];
  const out = await client.run({ prompt: 'x' }, undefined, (ms) => void ticks.push(ms));

  assert.deepEqual([...out.bytes], [1, 2, 3]);
  assert.equal(out.contentType, 'audio/mpeg');
  assert.equal(out.result.metas?.bpm, 90);
  assert.equal(ticks.length, 2, 'onPoll runs once per unfinished poll');
  assert.deepEqual(calls[0].body, { prompt: 'x' });
  assert.deepEqual(calls[1].body, { task_id_list: ['t1'] });
  assert.equal(calls.at(-1)!.url, `${BASE}/v1/audio?path=%2Ftmp%2Fa.mp3`);
  for (const c of calls) assert.equal(c.headers.get('authorization'), 'Bearer sekret');
});

test('client: source audio goes up as a multipart src_audio file', async () => {
  const { f, calls } = fakeFetch(() => wrap({ task_id: 't2' }));
  const client = new AceStepClient({ baseUrl: BASE, fetch: f, sleep: noSleep });
  await client.release({ task_type: 'extract', track_name: 'vocals', batch_size: 1 }, { bytes: new Uint8Array([9, 9]), filename: 'mix.mp3', contentType: 'audio/mpeg' });
  const form = calls[0].body as FormData;
  assert.ok(form instanceof FormData);
  assert.equal(form.get('task_type'), 'extract');
  assert.equal(form.get('track_name'), 'vocals');
  assert.equal(form.get('batch_size'), '1');
  const file = form.get('src_audio') as File;
  assert.equal(file.name, 'mix.mp3');
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [9, 9]);
  assert.equal(calls[0].headers.get('content-type'), null, 'fetch sets the multipart boundary itself');
  assert.equal(calls[0].headers.get('authorization'), null, 'no auth header without a key');
});

test('client: failures, errors and timeouts are reported', async () => {
  const failed = fakeFetch((path) => (path === '/release_task' ? wrap({ task_id: 't3' }) : wrap([{ task_id: 't3', status: 2, result: JSON.stringify([{ error: 'CUDA out of memory' }]) }])));
  await assert.rejects(new AceStepClient({ baseUrl: BASE, fetch: failed.f, sleep: noSleep }).run({}), /t3 failed: CUDA out of memory/);

  const busy = fakeFetch(() => new Response(JSON.stringify({ detail: 'Server busy' }), { status: 429 }));
  await assert.rejects(new AceStepClient({ baseUrl: BASE, fetch: busy.f }).release({}), /HTTP 429.*Server busy/);

  const wrapped = fakeFetch(() => wrap(null, { code: 500, error: 'boom' }));
  await assert.rejects(new AceStepClient({ baseUrl: BASE, fetch: wrapped.f }).release({}), /boom/);

  const stuck = fakeFetch((path) => (path === '/release_task' ? wrap({ task_id: 't4' }) : wrap([{ task_id: 't4', status: 0 }])));
  await assert.rejects(new AceStepClient({ baseUrl: BASE, fetch: stuck.f, timeoutMs: -1, sleep: noSleep }).run({}), /timed out/);

  const elsewhere = fakeFetch(() => new Response('x'));
  await assert.rejects(new AceStepClient({ baseUrl: BASE, fetch: elsewhere.f }).download('http://evil.test/v1/audio?path=x'), /another host/);
  assert.equal(elsewhere.calls.length, 0);
});

test('mapping: language, key, duration and lyric tags', () => {
  assert.equal(keyScale('G major'), 'G Major');
  assert.equal(keyScale('f# minor'), 'F# Minor');
  assert.equal(keyScale('Dorian'), 'Dorian');

  const langs = { english: 'en', hindi: 'hi', hinglish: 'hi', punjabi: 'pa', urdu: 'ur', bengali: 'bn', tamil: 'ta', telugu: 'te', nepali: 'ne', spanish: 'es', french: 'fr' } as const;
  for (const [language, code] of Object.entries(langs)) {
    const song = draftSong({ thoughts: 'monsoon', mood: 'happy', genre: 'bollywood', language: language as keyof typeof langs, isDuet: false, tempo: 'medium' });
    const p = text2musicParams(song);
    assert.equal(p.vocal_language, code);
    assert.equal(p.batch_size, 1);
    assert.equal(p.thinking, false);
    assert.equal(p.audio_format, 'wav', 'mp3 needs ffmpeg on the GPU box');
    assert.ok((p.audio_duration as number) >= 10 && (p.audio_duration as number) <= 600);
  }

  const duet = mockSongs.find((s) => s.isDuet)!;
  const lyrics = lyricsText(duet);
  for (const l of duet.lines) assert.ok(lyrics.includes(l.text), l.text);
  assert.match(lyrics, /^\[Verse 1 - (male|female)\]/);
  assert.match(lyrics, /\[Chorus - male and female\]/);

  const solo = mockSongs.find((s) => !s.isDuet)!;
  assert.doesNotMatch(lyricsText(solo), / - (male|female)/);
});

test('mapping: the longest song a person can paste fits ACE-Step, voices in its tags while they fit', () => {
  const duet = mockSongs.find((s) => s.isDuet)!;
  // 80 lines, 3,600 characters (PASTE_LIMITS), the voice changing every line.
  const text = 'tera mera saath rahe har pal yahan, sun le zara'.slice(0, 45);
  const lines = Array.from({ length: 80 }, (_, i) => ({ ...duet.lines[0], id: `l${i}`, section: (i % 16 < 8 ? 'verse' : 'chorus') as 'verse' | 'chorus', part: (i % 2 ? 'female' : 'male') as 'male' | 'female', text }));
  const long = lyricsText({ ...duet, lines });
  assert.ok(long.length <= ACESTEP_LYRICS_MAX, `${long.length}`);
  assert.doesNotMatch(long, / - (male|female)\]/);
  assert.equal(long.split('\n').filter((l) => l === text).length, 80);
  // A short duet keeps who sings in its tags.
  assert.match(lyricsText({ ...duet, lines: lines.slice(0, 8) }), /\[Verse 1 - male\]/);
});

test('mapping: a long line reaches ACE-Step in halves, every word kept in order; the song keeps its lines', () => {
  const short = 'Tu hai to main hoon';
  assert.deepEqual(singableLines(short), [short]);
  // At the comma near the middle.
  const comma = 'Teri yaadon ki baarish mein, bheegta raha main saari raat';
  assert.deepEqual(singableLines(comma), ['Teri yaadon ki baarish mein,', 'bheegta raha main saari raat']);
  // No comma: between the words at the middle; very long lines more than once.
  const long = 'Dil ki galiyon mein ab bhi goonjti hai teri awaaz wahan aur main sunta rehta hoon har ek raat akela';
  const parts = singableLines(long);
  assert.ok(parts.length >= 3, `${parts.length}`);
  assert.equal(parts.join(' '), long);
  for (const p of parts) assert.ok(p.split(' ').reduce((n, w) => n + syllableCount(w), 0) <= ACESTEP_LINE_SYLLABLES, p);

  const solo = mockSongs.find((s) => !s.isDuet)!;
  const song = { ...solo, lines: [{ ...solo.lines[0], text: comma }] };
  assert.match(lyricsText(song), /Teri yaadon ki baarish mein,\nbheegta raha main saari raat/);
  assert.equal(song.lines.length, 1);
});

test('style: ghazal styles, rhythm and the light feel reach the caption and time signature', () => {
  const base = { thoughts: 'old letters', mood: 'nostalgic', language: 'hindi', isDuet: false, tempo: 'slow' } as const;
  const make = (extra: Partial<Song> & Pick<Song, 'genre'>) => ({ ...draftSong({ ...base, genre: extra.genre }), ...extra });

  // Plain genres: 4/4, no rhythm words, as before.
  const pop = text2musicParams(make({ genre: 'pop' }));
  assert.equal(pop.time_signature, '4');
  assert.equal(
    pop.prompt,
    'catchy modern pop, upbeat, bright synths, punchy drums, bass, steady pop groove, polished production, big hook, clear confident pop vocal, nostalgic mood, Hindi lyrics',
  );

  // Each ghazal style has its own arrangement; auto picks the style's taal.
  const classical = text2musicParams(make({ genre: 'ghazal' }));
  assert.match(String(classical.prompt), /^classical ghazal, slow and unhurried, harmonium, tabla, sarangi.*dadra taal/);
  assert.equal(classical.time_signature, '6');
  assert.match(caption(make({ genre: 'filmiGhazal' })), /Bollywood film ghazal.*dadra taal/);
  assert.match(caption(make({ genre: 'modernGhazal' })), /modern ghazal, mellow, piano.*keherwa taal/);
  assert.equal(text2musicParams(make({ genre: 'sufiGhazal' })).time_signature, '4');

  // A chosen rhythm wins over the genre default.
  assert.equal(text2musicParams(make({ genre: 'ghazal', rhythm: 'waltz' })).time_signature, '3');
  assert.equal(text2musicParams(make({ genre: 'pop', rhythm: 'dadra' })).time_signature, '6');
  assert.match(caption(make({ genre: 'rock', rhythm: 'swing' })), /^rock, high energy, distorted electric guitars, bass guitar, live drums, driving guitar riffs, hard-hitting drums, loud and powerful, swing feel/);
  // ACE-Step only takes 2/3/4/6: rupak's 7 beats live in the caption alone.
  const rupak = text2musicParams(make({ genre: 'ghazal', rhythm: 'rupak' }));
  assert.equal('time_signature' in rupak, false);
  assert.match(String(rupak.prompt), /rupak taal, 7-beat/);

  // Light works with any genre; a high-energy genre gets fewer layers, not a soft slow tune.
  assert.match(caption(make({ genre: 'acoustic', light: true })), /^acoustic, .*light and soft arrangement, gentle intimate vocal/);
  const lightEdm = caption(make({ genre: 'edm', light: true }));
  assert.match(lightEdm, /^EDM, .*lighter stripped-back arrangement, fewer layers, the beat keeps driving/);
  assert.doesNotMatch(lightEdm, /light and soft|gentle intimate|minimal percussion/);
  assert.doesNotMatch(caption(make({ genre: 'edm' })), /light and soft|lighter/);
});

test('genre feel: the genre sets tempo, energy and singing; the mood does not slow it down', () => {
  const make = (genre: Song['genre'], over: Partial<CreateSongInput> = {}) =>
    draftSong({ thoughts: 'first love', mood: 'romantic', language: 'punjabi', isDuet: false, tempo: 'slow', genre, ...over });

  // "Punjabi rock", slow and romantic: still rock, at a rock tempo, with a belted vocal.
  const rock = text2musicParams(make('rock'));
  assert.equal(rock.bpm, 122);
  assert.match(String(rock.prompt), /^rock, high energy, distorted electric guitars, bass guitar, live drums, driving guitar riffs, hard-hitting drums, loud and powerful, powerful belted rock vocal, passionate mood, Punjabi lyrics$/);
  assert.doesNotMatch(String(rock.prompt), /romantic|ballad|soft|slow|gentle/);
  // Every mood keeps the band playing.
  for (const mood of MOODS) assert.doesNotMatch(caption(make('rock', { mood })), /\b(sad|calm|romantic) mood/);

  // A song saved at an old slow tempo is still made at a rock tempo; a catalog song keeps its own.
  assert.equal(text2musicParams({ ...make('rock'), bpm: 76 }).bpm, 116);
  assert.equal(text2musicParams({ ...make('rock'), bpm: 76, source: 'catalog' }).bpm, 76);

  // Bhangra counts in its double-time dhol feel; Punjabi pop bounces; the romantic ballad stays slow and tender.
  const bhangra = text2musicParams(make('bhangra', { tempo: 'fast', mood: 'happy' }));
  assert.equal(bhangra.bpm, 171);
  assert.match(String(bhangra.prompt), /^Punjabi bhangra, dhol, tumbi, hand claps, .*high-energy folk vocal.*joyful mood/);
  const punjabiPop = text2musicParams(make('punjabiPop', { tempo: 'medium' }));
  assert.equal(punjabiPop.bpm, 101);
  assert.match(String(punjabiPop.prompt), /^Punjabi pop, upbeat, tumbi hook, dhol, 808 bass, crisp drums, bouncy danceable groove, confident catchy Punjabi vocal, passionate mood/);
  const ballad = text2musicParams(make('bollywoodRomantic', { tempo: 'fast', language: 'hindi' }));
  assert.equal(ballad.bpm, 88);
  assert.match(String(ballad.prompt), /^romantic Bollywood ballad, slow and tender, .*soft breathy tender vocal, heartfelt, romantic mood, Hindi lyrics$/);

  // Every genre, every tempo: in the genre's range, slow < medium < fast, and a way of singing named.
  for (const genre of GENRES) {
    const { min, max } = GENRE_TEMPO[genre];
    const bpms = (['slow', 'medium', 'fast'] as const).map((tempo) => text2musicParams(make(genre, { tempo })).bpm as number);
    assert.ok(bpms.every((b) => b >= min && b <= max), `${genre}: ${bpms}`);
    assert.ok(bpms[0] < bpms[1] && bpms[1] < bpms[2], `${genre}: ${bpms}`);
    assert.match(caption(make(genre)), /vocal/, genre);
  }

  // Duets keep the genre's singing and add the two voices.
  assert.match(caption(make('rock', { isDuet: true })), /powerful belted rock vocal, passionate mood, male and female duet vocals, alternating lines/);
});

test('genre feel: the lyric prompt gets the genre tempo range', () => {
  const input = CreateSongInputSchema.parse({ thoughts: 'first love', mood: 'romantic', genre: 'rock', language: 'punjabi', isDuet: false, tempo: 'slow' });
  const rock = lyricsUserPrompt(input);
  assert.match(rock, /Tempo: about 122 bpm, the slower side of rock \(116–156 bpm\); write lines that ride that pulse\. The genre sets the groove and energy; the mood colours the words, not the tempo\./);
  assert.match(lyricsUserPrompt({ ...input, light: true }), /Feel: a lighter, stripped-back arrangement, but the genre's beat and tempo stay/);
  const ghazal = lyricsUserPrompt({ ...input, genre: 'ghazal', tempo: 'fast' });
  assert.match(ghazal, /Tempo: about 77 bpm, the faster side of classical ghazal \(58–80 bpm\)/);
  assert.doesNotMatch(ghazal, /not the tempo/);
});

test('style: create defaults, and the lyric prompts know the ghazal form, rhythm and feel', () => {
  const input = CreateSongInputSchema.parse({ ...{ thoughts: 'old letters', mood: 'sad', genre: 'sufiGhazal', language: 'hindi', isDuet: false, tempo: 'slow' } });
  assert.equal(input.rhythm, 'auto');
  assert.equal(input.light, false);
  assert.throws(() => CreateSongInputSchema.parse({ ...input, rhythm: 'bossa' }));
  const song = draftSong(input);
  assert.equal(song.rhythm, 'auto');
  assert.equal(song.light, false);

  const ghazal = lyricsUserPrompt({ ...input, rhythm: 'dadra', light: true });
  assert.match(ghazal, /Genre: sufi ghazal\./);
  assert.match(ghazal, /Rhythm: dadra taal/);
  assert.match(ghazal, /Feel: light and soft/);
  assert.match(ghazal, /radif/);
  const pop = lyricsUserPrompt({ ...input, genre: 'pop' });
  assert.doesNotMatch(pop, /radif|Rhythm:|Feel:/);
  assert.match(sectionUserPrompt({ ...song, genre: 'ghazal', light: true }, 'verse'), /classical ghazal, light and soft.*radif/);
});

test('client: a poll whose log line breaks JSON escaping is repaired, valid escapes are kept', async () => {
  assert.deepEqual(parseJsonLenient('{"a":"C:\\\\Dir \\n","b":"D:\\songs\\x"}'), { a: 'C:\\Dir \n', b: 'D:\\songs\\x' });
  assert.equal(parseJsonLenient('not json'), undefined);

  let polls = 0;
  const { f } = fakeFetch((path) => {
    if (path === '/release_task') return wrap({ task_id: 't5' });
    polls++;
    if (polls === 1) return new Response('{"data":[{"task_id":"t5","status":0,"progress_text":"loading D:\\ace\\model"}],"code":200,"error":null}');
    return wrap([{ task_id: 't5', status: 1, result: JSON.stringify([{ file: '/v1/audio?path=x' }]) }]);
  });
  const r = await new AceStepClient({ baseUrl: BASE, fetch: f, sleep: noSleep }).wait(await new AceStepClient({ baseUrl: BASE, fetch: f }).release({}));
  assert.equal(r.file, '/v1/audio?path=x');
});

const SPLIT = 'http://gpu.test:8002';
const MEDIA = 'http://api.test/api/media';

/** Fake ACE-Step + stem-split servers behind one fetch. */
function fakeGpu(gate?: () => Response) {
  const splitBodies: { acestep_path: string; gates: { male: unknown[]; female: unknown[] } | null }[] = [];
  const gateBodies: { male: { startMs: number }[]; female: unknown[] }[] = [];
  const { f, calls } = fakeFetch((path, call) => {
    if (call.url.startsWith(SPLIT)) {
      if (path === '/split') {
        splitBodies.push(call.body as (typeof splitBodies)[number]);
        const names = ['full', 'instrumental', 'vocals', ...((call.body as { gates: unknown }).gates ? ['male', 'female'] : [])];
        return Response.json({ id: 'abc', sampleRate: 44100, durationMs: 60000, tracks: Object.fromEntries(names.map((n) => [n, `/stems/abc/${n}.mp3`])) });
      }
      if (path === '/gate/abc') {
        gateBodies.push(call.body as (typeof gateBodies)[number]);
        return gate ? gate() : Response.json({ tracks: { male: '/stems/abc/male2.mp3', female: '/stems/abc/female2.mp3' } });
      }
      const name = /\/stems\/abc\/(\w+)\.mp3$/.exec(path)?.[1];
      return name ? new Response(new TextEncoder().encode(name), { headers: { 'content-type': 'audio/mpeg' } }) : new Response('no', { status: 404 });
    }
    if (path === '/release_task') return wrap({ task_id: 'g1' });
    if (path === '/query_result') return wrap([{ task_id: 'g1', status: 1, result: JSON.stringify([{ file: '/v1/audio?path=D%3A%5Ctmp%5Cg1.wav', metas: { duration: 60 } }]) }]);
    return new Response('no', { status: 404 });
  });
  return { f, calls, splitBodies, gateBodies };
}

function makeProvider(f: typeof fetch, storage = new MemoryStorage(MEDIA), timer?: LineTimer, maxTakes?: number) {
  const provider = new AceStepMusicProvider(
    new AceStepClient({ baseUrl: BASE, fetch: f, sleep: noSleep }),
    new StemSplitClient({ baseUrl: SPLIT, apiKey: 'split-key', fetch: f }),
    storage,
    undefined,
    undefined,
    timer,
    { maxTakes },
  );
  return { provider, storage };
}

const text = async (storage: MemoryStorage, url: string | undefined) => new TextDecoder().decode((await storage.get(storage.keyForUrl(url!)!))!.bytes);

test('provider: duet → ACE-Step WAV → gated split → stored MP3s; old audio removed', async () => {
  const gpu = fakeGpu();
  const { provider, storage } = makeProvider(gpu.f);
  await storage.put('songs/old/keep.mp3', new Uint8Array([1]), 'audio/mpeg');
  const base = mockSongs.find((s) => s.isDuet)!;
  const oldUrl = await storage.put(`songs/${base.id}/old-full.mp3`, new Uint8Array([1]), 'audio/mpeg');
  const song: Song = { ...base, audio: { full: oldUrl, instrumental: 'https://elsewhere.test/i.mp3' } };

  const steps: { step: string; progress: number }[] = [];
  const { audio } = await provider.generate(song, (p) => void steps.push(p));

  assert.equal(await text(storage, audio.full), 'full');
  assert.equal(await text(storage, audio.instrumental), 'instrumental');
  assert.equal(await text(storage, audio.maleVocal), 'male');
  assert.equal(await text(storage, audio.femaleVocal), 'female');
  for (const u of Object.values(audio)) assert.match(storage.keyForUrl(u!)!, new RegExp(`^songs/${base.id}/[a-z0-9]+-\\w+\\.mp3$`));
  assert.equal(storage.objects.has(`songs/${base.id}/old-full.mp3`), true, 'the music it had is kept as another tune');
  assert.equal(storage.objects.has('songs/old/keep.mp3'), true, "other songs' files untouched");

  const release = gpu.calls.find((c) => c.url.endsWith('/release_task'))!;
  assert.equal((release.body as Record<string, unknown>).audio_format, 'wav');
  const [body] = gpu.splitBodies;
  assert.equal(body.acestep_path, 'D:\\tmp\\g1.wav');
  assert.ok(body.gates && body.gates.male.length && body.gates.female.length, 'duet sends per-part gates');
  assert.deepEqual(Object.keys(body.gates.male[0] as object).sort(), ['endMs', 'fadeInMs', 'fadeOutMs', 'startMs']);
  for (const c of gpu.calls.filter((c) => c.url.startsWith(SPLIT))) assert.equal(c.headers.get('authorization'), 'Bearer split-key');

  assert.deepEqual([...new Set(steps.map((s) => s.step))], ['composing', 'splitting_parts']);
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i].progress >= steps[i - 1].progress, 'progress never goes back');
  assert.ok(steps.at(-1)!.progress <= 99);
});

test('provider: solo song → ungated vocal in maleVocal, no gates', async () => {
  const gpu = fakeGpu();
  const { provider, storage } = makeProvider(gpu.f);
  const { audio } = await provider.generate(mockSongs.find((s) => !s.isDuet)!, () => {});
  assert.equal(gpu.splitBodies[0].gates, null);
  assert.equal(await text(storage, audio.maleVocal), 'vocals');
  assert.equal(audio.femaleVocal, undefined);
});

const shifted: LineTimer = { time: async (song) => song.lines.map((l) => ({ ...l, startMs: l.startMs + 700, endMs: l.endMs + 700, notes: [] })) };

test('provider: lines timed from the vocal re-cut the duet parts', async () => {
  const gpu = fakeGpu();
  const heard: string[] = [];
  const timer: LineTimer = {
    time: (song, vocals, language) => {
      heard.push(new TextDecoder().decode(vocals), language);
      return shifted.time(song, vocals, language);
    },
  };
  const { provider, storage } = makeProvider(gpu.f, undefined, timer);
  const song = { ...mockSongs.find((s) => s.isDuet)!, audio: undefined };
  const { audio, lines } = await provider.generate(song, () => {});
  assert.equal(heard[0], 'vocals');
  assert.deepEqual(lines!.map((l) => l.startMs), song.lines.map((l) => l.startMs + 700));
  assert.equal(await text(storage, audio.maleVocal), 'male2');
  assert.equal(await text(storage, audio.femaleVocal), 'female2');
  const firstMale = lines!.find((l) => l.part !== 'female')!;
  assert.ok(Math.abs(gpu.gateBodies[0].male[0].startMs - firstMale.startMs) <= 150, 'unscaled times');
});

test('provider: a failed re-cut or failed timing still makes the song', async () => {
  const gpu = fakeGpu(() => Response.json({ error: 'gone' }, { status: 404 }));
  const duet = mockSongs.find((s) => s.isDuet)!;
  const one = makeProvider(gpu.f, undefined, shifted);
  const out = await one.provider.generate({ ...duet, audio: undefined }, () => {});
  assert.equal(await text(one.storage, out.audio.maleVocal), 'male');
  assert.ok(out.lines);

  for (const timer of [{ time: async () => undefined }, { time: async () => Promise.reject(new Error('boom')) }] as LineTimer[]) {
    const { provider } = makeProvider(fakeGpu().f, undefined, timer);
    assert.equal((await provider.generate({ ...duet, audio: undefined }, () => {})).lines, undefined, 'first audio: the planned times stay');
    const old = duet.lines.map((l) => ({ ...l, startMs: l.startMs + 5000, endMs: l.endMs + 5000 }));
    const again = await provider.generate({ ...duet, lines: old, audio: { full: 'https://elsewhere.test/f.mp3' } }, () => {});
    assert.deepEqual(again.lines, relayoutSong(duet).lines, "the previous audio's times do not stay");
  }
});

/**
 * Fake ACE-Step + stem-split servers where every release is a new take (g1, g2, ...). A take's split
 * id is its task id and a track's bytes are "<take>/<track>"; `failTake` fails that take's render.
 */
function fakeTakes(failTake?: string) {
  let n = 0;
  const releases: Record<string, unknown>[] = [];
  const gated: string[] = [];
  const { f } = fakeFetch((path, call) => {
    if (call.url.startsWith(SPLIT)) {
      if (path === '/split') {
        const body = call.body as { acestep_path: string; gates: unknown };
        const id = /(g\d+)\.wav$/.exec(body.acestep_path)![1];
        const names = ['full', 'instrumental', 'vocals', ...(body.gates ? ['male', 'female'] : [])];
        return Response.json({ id, sampleRate: 44100, durationMs: 60000, tracks: Object.fromEntries(names.map((x) => [x, `/stems/${id}/${x}.mp3`])) });
      }
      const gate = /^\/gate\/(\w+)$/.exec(path);
      if (gate) {
        gated.push(gate[1]);
        return Response.json({ tracks: { male: `/stems/${gate[1]}/male2.mp3`, female: `/stems/${gate[1]}/female2.mp3` } });
      }
      const m = /^\/stems\/(\w+)\/(\w+)\.mp3$/.exec(path);
      return m ? new Response(new TextEncoder().encode(`${m[1]}/${m[2]}`)) : new Response('no', { status: 404 });
    }
    if (path === '/release_task') {
      releases.push(call.body as Record<string, unknown>);
      return wrap({ task_id: `g${++n}` });
    }
    if (path === '/query_result') {
      const id = (call.body as { task_id_list: string[] }).task_id_list[0];
      if (id === failTake) return wrap([{ task_id: id, status: 2, result: JSON.stringify([{ error: 'CUDA out of memory' }]) }]);
      return wrap([{ task_id: id, status: 1, result: JSON.stringify([{ file: `/v1/audio?path=D%3A%5Ctmp%5C${id}.wav`, metas: { duration: 60 } }]) }]);
    }
    return new Response('no', { status: 404 });
  });
  return { f, releases, gated };
}

/**
 * A timer that hears `heard[take]` of the lines of each take's vocal (and `words[take]` of its words)
 * and moves them by 700 ms per take.
 */
function judgingTimer(heard: Record<string, number | undefined>, words: Record<string, number> = {}, leftOut: Record<string, number[]> = {}) {
  const timed: string[] = [];
  const timer: LineTimer = {
    time: async () => assert.fail('timeTake is used when there is one'),
    timeTake: async (song, vocals) => {
      const take = new TextDecoder().decode(vocals).split('/')[0];
      timed.push(take);
      const k = Number(take.slice(1));
      const said = words[take] === undefined ? {} : { words: words[take] };
      const missed = leftOut[take] === undefined ? {} : { leftOut: leftOut[take] };
      return { lines: song.lines.map((l) => ({ ...l, startMs: l.startMs + 700 * k, endMs: l.endMs + 700 * k, notes: [] })), heard: heard[take], ...said, ...missed };
    },
  };
  return { timer, timed };
}

test('provider: one take by default when no line was left out, so a song is made in under 2 minutes', async () => {
  assert.equal(DEFAULT_TAKES, 1);
  const gpu = fakeTakes();
  const { timer, timed } = judgingTimer({ g1: 0.1, g2: 1 }, { g1: 0.2, g2: 1 });
  const { provider, storage } = makeProvider(gpu.f, undefined, timer);
  const song = { ...mockSongs.find((s) => !s.isDuet)!, audio: undefined };
  const { audio, lines } = await provider.generate(song, () => {});
  assert.equal(gpu.releases.length, 1);
  assert.deepEqual(timed, ['g1']);
  assert.equal(await text(storage, audio.full), 'g1/full');
  assert.deepEqual(lines!.map((l) => l.startMs), song.lines.map((l) => l.startMs + 700), "the take's own times");
});

test('provider: a poorly sung take is sung once more with another seed; the better heard take is kept', async () => {
  const gpu = fakeTakes();
  const { timer, timed } = judgingTimer({ g1: 0.25, g2: 0.75, g3: 1 });
  const { provider, storage } = makeProvider(gpu.f, undefined, timer, MAX_TAKES);
  const song = { ...mockSongs.find((s) => !s.isDuet)!, audio: undefined };
  const steps: { step: string; progress: number }[] = [];
  const { audio, lines } = await provider.generate(song, (p) => void steps.push(p));

  assert.equal(gpu.releases.length, 2, 'never more than one more take');
  assert.deepEqual(timed, ['g1', 'g2']);
  assert.equal(gpu.releases[0].use_random_seed, undefined, 'the first take keeps a random seed');
  assert.equal(gpu.releases[1].use_random_seed, false);
  assert.ok(Number.isInteger(gpu.releases[1].seed) && (gpu.releases[1].seed as number) > 0);
  assert.deepEqual({ ...gpu.releases[1], use_random_seed: undefined, seed: undefined }, { ...gpu.releases[0], use_random_seed: undefined, seed: undefined }, 'same song');

  assert.equal(await text(storage, audio.full), 'g2/full');
  assert.equal(await text(storage, audio.instrumental), 'g2/instrumental');
  assert.equal(await text(storage, audio.maleVocal), 'g2/vocals');
  assert.deepEqual(lines!.map((l) => l.startMs), song.lines.map((l) => l.startMs + 1400), "the kept take's times");
  assert.equal([...storage.objects.keys()].filter((k) => k.startsWith(songAudioPrefix(song.id))).length, 3, 'nothing of the other take stored');

  for (let i = 1; i < steps.length; i++) assert.ok(steps[i].progress >= steps[i - 1].progress, 'progress never goes back');
  assert.ok(steps.at(-1)!.progress <= 99);
  assert.ok(steps.some((s) => s.step === 'splitting_parts' && s.progress === 90), 'the second split moves the bar on');
});

test('provider: the first take stays when the others are heard no better or can not be judged; a failed take ends the tries', async () => {
  const solo = { ...mockSongs.find((s) => !s.isDuet)!, audio: undefined };
  for (const second of [0.25, 0.1, undefined]) {
    const gpu = fakeTakes();
    const { provider, storage } = makeProvider(gpu.f, undefined, judgingTimer({ g1: 0.25, g2: second, g3: 0.2 }).timer, MAX_TAKES);
    const { audio, lines } = await provider.generate(solo, () => {});
    assert.equal(gpu.releases.length, MAX_TAKES, 'still poorly sung: sung again up to MAX_TAKES');
    assert.equal(await text(storage, audio.full), 'g1/full', `second heard ${second}`);
    assert.deepEqual(lines!.map((l) => l.startMs), solo.lines.map((l) => l.startMs + 700));
  }

  const failing = fakeTakes('g2');
  const { provider, storage } = makeProvider(failing.f, undefined, judgingTimer({ g1: 0 }).timer, MAX_TAKES);
  const { audio } = await provider.generate(solo, () => {});
  assert.equal(failing.releases.length, 2);
  assert.equal(await text(storage, audio.maleVocal), 'g1/vocals', 'a failed second take does not fail the song');
});

test('provider: takes are judged by their words, against the bar for the language; the best of three is kept', async () => {
  const english = { ...mockSongs.find((s) => !s.isDuet)!, language: 'english' as const, audio: undefined };
  // English needs 90% of its words: 80% is sung again, and again; the best of the three is kept.
  const gpu = fakeTakes();
  const { timer, timed } = judgingTimer({ g1: 1, g2: 1, g3: 1 }, { g1: 0.8, g2: 0.86, g3: 0.7 });
  const { provider, storage } = makeProvider(gpu.f, undefined, timer, MAX_TAKES);
  const steps: { step: string; progress: number }[] = [];
  const { audio, lines } = await provider.generate(english, (p) => void steps.push(p));
  assert.equal(MAX_TAKES, 3);
  assert.deepEqual(timed, ['g1', 'g2', 'g3'], 'every line heard does not make it well sung when words were left out');
  assert.equal(await text(storage, audio.full), 'g2/full');
  assert.deepEqual(lines!.map((l) => l.startMs), english.lines.map((l) => l.startMs + 1400));
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i].progress >= steps[i - 1].progress, 'progress never goes back');
  assert.ok(steps.at(-1)!.progress <= 99);

  // A take that reaches the bar ends the tries.
  const enough = fakeTakes();
  const second = makeProvider(enough.f, undefined, judgingTimer({ g1: 1, g2: 1 }, { g1: 0.5, g2: 0.95 }).timer, MAX_TAKES);
  assert.equal(await text(second.storage, (await second.provider.generate(english, () => {})).audio.full), 'g2/full');
  assert.equal(enough.releases.length, 2);

  // Hindi is heard less well by Whisper: 80% of its words is sung well.
  const hindi = fakeTakes();
  const third = makeProvider(hindi.f, undefined, judgingTimer({ g1: 1 }, { g1: 0.8 }).timer, MAX_TAKES);
  await third.provider.generate({ ...english, language: 'hindi' }, () => {});
  assert.equal(hindi.releases.length, 1);
});

test('takes: well sung by the words when they were written down, else by the lines', () => {
  assert.equal(wellSung({ words: 0.9 }, 'english'), true);
  assert.equal(wellSung({ words: 0.89, heard: 1 }, 'english'), false);
  assert.equal(wellSung({ words: 0.75 }, 'punjabi'), true);
  assert.equal(wellSung({ words: 0.74 }, 'hinglish'), false);
  assert.equal(wellSung({ heard: 0.5 }, 'english'), true, 'no words: the lines decide, as before');
  assert.equal(wellSung({ heard: 0.4 }, 'english'), false);
  assert.equal(wellSung({}, 'english'), true, 'a take nobody could judge is kept');
});

test('takes: locked lyrics must be heard to sing more of their words', () => {
  assert.equal(wellSung({ words: 0.92 }, 'english'), true);
  assert.equal(wellSung({ words: 0.92 }, 'english', true), false);
  assert.equal(wellSung({ words: 0.95 }, 'english', true), true);
  assert.equal(wellSung({ words: 0.78 }, 'hindi', true), false);
  assert.equal(wellSung({ words: 0.8 }, 'hindi', true), true);
  assert.equal(wellSung({ heard: 0.5 }, 'english', true), false);
  assert.equal(wellSung({}, 'english', true), true, 'a take nobody could judge is kept');
});

test('provider: locked lyrics are sung again when words were left out, even with one take set', async () => {
  const english = { ...mockSongs.find((s) => !s.isDuet)!, audio: undefined, language: 'english' as const, lyricsLocked: true };
  const gpu = fakeTakes();
  // Unlocked, one take: 92% of the words is kept.
  const plain = makeProvider(gpu.f, undefined, judgingTimer({ g1: 1 }, { g1: 0.92 }).timer, 1);
  await plain.provider.generate({ ...english, lyricsLocked: undefined }, () => {});
  assert.equal(gpu.releases.length, 1);
  // Locked: sung again, and the better take is kept.
  const again = fakeTakes();
  const locked = makeProvider(again.f, undefined, judgingTimer({ g1: 1, g2: 1 }, { g1: 0.92, g2: 0.98 }).timer, 1);
  assert.equal(await text(locked.storage, (await locked.provider.generate(english, () => {})).audio.full), 'g2/full');
  assert.equal(again.releases.length, LOCKED_MIN_TAKES);
});

test('provider: one take when it was sung well, could not be judged, or there is no timer', async () => {
  const solo = { ...mockSongs.find((s) => !s.isDuet)!, audio: undefined };
  for (const timer of [judgingTimer({ g1: 0.5 }).timer, judgingTimer({ g1: undefined }).timer, shifted, undefined]) {
    const gpu = fakeTakes();
    const { provider, storage } = makeProvider(gpu.f, undefined, timer, MAX_TAKES);
    const { audio } = await provider.generate(solo, () => {});
    assert.equal(gpu.releases.length, 1);
    assert.equal(await text(storage, audio.full), 'g1/full');
  }
});

test('provider: a duet sung again is cut into parts from the kept take', async () => {
  const gpu = fakeTakes();
  const { provider, storage } = makeProvider(gpu.f, undefined, judgingTimer({ g1: 0.2, g2: 0.9 }).timer, MAX_TAKES);
  const duet = { ...mockSongs.find((s) => s.isDuet)!, audio: undefined };
  const { audio, lines } = await provider.generate(duet, () => {});
  assert.deepEqual(gpu.gated, ['g2']);
  assert.equal(await text(storage, audio.maleVocal), 'g2/male2');
  assert.equal(await text(storage, audio.femaleVocal), 'g2/female2');
  assert.equal(await text(storage, audio.full), 'g2/full');
  assert.deepEqual(lines!.map((l) => l.startMs), duet.lines.map((l) => l.startMs + 1400));
});

test('provider: a take that left a line out is sung again by default, until every line is sung', async () => {
  const solo = { ...mockSongs.find((s) => !s.isDuet)!, audio: undefined };
  const gpu = fakeTakes();
  // The second take hears fewer words but every line: it is the one to keep.
  const { provider, storage } = makeProvider(gpu.f, undefined, judgingTimer({ g1: 0.9, g2: 1 }, { g1: 0.95, g2: 0.8 }, { g1: [2], g2: [] }).timer);
  const { audio, lines } = await provider.generate(solo, () => {});
  assert.equal(gpu.releases.length, 2);
  assert.equal(await text(storage, audio.full), 'g2/full');
  assert.deepEqual(lines!.map((l) => l.startMs), solo.lines.map((l) => l.startMs + 1400));
});

test('provider: when every take leaves lines out, MAX_TAKES are sung and the one with fewest left out is kept', async () => {
  const solo = { ...mockSongs.find((s) => !s.isDuet)!, audio: undefined };
  const gpu = fakeTakes();
  const { provider, storage } = makeProvider(gpu.f, undefined, judgingTimer({ g1: 1, g2: 1, g3: 1 }, {}, { g1: [1, 2], g2: [1], g3: [0, 1, 2] }).timer);
  const { audio } = await provider.generate(solo, () => {});
  assert.equal(gpu.releases.length, MAX_TAKES);
  assert.equal(await text(storage, audio.full), 'g2/full');

  // A take nobody could check does not replace one; a set number of takes is a limit.
  const blind = fakeTakes();
  const kept = makeProvider(blind.f, undefined, judgingTimer({ g1: 1 }, {}, { g1: [1] }).timer);
  assert.equal(await text(kept.storage, (await kept.provider.generate(solo, () => {})).audio.full), 'g1/full');
  const one = fakeTakes();
  await makeProvider(one.f, undefined, judgingTimer({ g1: 1 }, {}, { g1: [1] }).timer, 1).provider.generate(solo, () => {});
  assert.equal(one.releases.length, 1);
  assert.equal(wellSung({ words: 1, leftOut: [0] }, 'english'), false);
});

test('provider: split failure fails the generation', async () => {
  const { f } = fakeFetch((path, call) => {
    if (call.url.startsWith(SPLIT)) return Response.json({ error: 'CUDA out of memory' }, { status: 500 });
    if (path === '/release_task') return wrap({ task_id: 'g2' });
    return wrap([{ task_id: 'g2', status: 1, result: JSON.stringify([{ file: '/v1/audio?path=x.wav' }]) }]);
  });
  const { provider, storage } = makeProvider(f);
  await assert.rejects(provider.generate(mockSongs[0], () => {}), /Stem split failed \(HTTP 500\): CUDA out of memory/);
  assert.equal(storage.objects.size, 0);
});

test('split client: a dropped connection is tried once more; HTTP errors and a second drop are not', async () => {
  const drop = () => Promise.reject(new TypeError('fetch failed'));
  const answers: Record<string, (() => Promise<Response>)[]> = {};
  const seen: string[] = [];
  const f = (async (input: string | URL) => {
    const path = new URL(String(input)).pathname;
    seen.push(path);
    const next = answers[path]?.shift();
    return next ? next() : new Response('no', { status: 404 });
  }) as typeof fetch;
  const client = new StemSplitClient({ baseUrl: SPLIT, fetch: f, retryDelayMs: 0 });
  const ok = () => Promise.resolve(Response.json({ id: 's1', sampleRate: 44100, durationMs: 1000, tracks: { full: '/stems/s1/full.mp3' } }));
  const mp3 = () => Promise.resolve(new Response(new Uint8Array([7])));

  answers['/split'] = [drop, ok];
  assert.equal((await client.split('x.wav')).id, 's1');
  answers['/stems/s1/full.mp3'] = [drop, mp3];
  assert.deepEqual([...(await client.download('/stems/s1/full.mp3'))], [7]);
  answers['/gate/s1'] = [drop, () => Promise.resolve(Response.json({ tracks: { male: '/m.mp3', female: '/f.mp3' } }))];
  assert.equal((await client.gate('s1', { male: [], female: [] })).tracks.male, '/m.mp3');
  assert.deepEqual(seen, ['/split', '/split', '/stems/s1/full.mp3', '/stems/s1/full.mp3', '/gate/s1', '/gate/s1']);

  seen.length = 0;
  answers['/split'] = [() => Promise.resolve(Response.json({ error: 'CUDA out of memory' }, { status: 500 })), ok];
  await assert.rejects(client.split('x.wav'), /HTTP 500/);
  answers['/split'] = [drop, drop, ok];
  await assert.rejects(client.split('x.wav'), /fetch failed/);
  assert.deepEqual(seen, ['/split', '/split', '/split']);
});

test('config: acestep needs both ACESTEP_URL and STEM_SPLIT_URL', () => {
  assert.equal(loadConfig({ MUSIC_PROVIDER: 'acestep', ACESTEP_URL: 'http://g:8001' }).musicProvider, 'mock');
  const cfg = loadConfig({ MUSIC_PROVIDER: 'acestep', ACESTEP_URL: 'http://g:8001/', STEM_SPLIT_URL: 'http://g:8002/', STEM_SPLIT_API_KEY: 'k' });
  assert.equal(cfg.musicProvider, 'acestep');
  assert.equal(cfg.stemSplitUrl, 'http://g:8002');
  assert.equal(cfg.stemSplitApiKey, 'k');
});

test('spoken lines: tagged "spoken word" for ACE-Step, said in its caption; sung lines as before', () => {
  const solo = mockSongs.find((s) => !s.isDuet)!;
  const lines = solo.lines.map((l, i) => (i < 2 ? { ...l, section: 'intro' as const, spoken: true } : l));
  lines[lines.length - 1] = { ...lines[lines.length - 1], section: 'outro', spoken: true };
  const song = { ...solo, lines };
  const lyrics = lyricsText(song);
  assert.match(lyrics, /^\[Intro - spoken word\]\n/);
  assert.match(lyrics, /\[Outro - spoken word\]\n[^\n]+$/);
  assert.equal((lyrics.match(/spoken word/g) ?? []).length, 2);
  assert.match(caption(song), /spoken word intro and outro over soft music/);
  assert.doesNotMatch(caption(solo), /spoken/);
});

test('own instructions: voice, emphasis and notes reach the caption; names are respelled only for the model', () => {
  const base = draftSong({ thoughts: 'for my son', mood: 'happy', genre: 'bollywood', language: 'hindi', isDuet: false, tempo: 'medium' });
  const lines = base.lines.map((l, i) => ({ ...l, text: i === 0 ? 'मेरे रेयान, मेरे अरमान' : i === 1 ? 'पर सबसे पहले अच्छा इंसान बन जाना।' : l.text }));
  const song: Song = {
    ...base,
    lines,
    instructions: 'VOICE: * Warm Indian female playback voice. NAME PRONUNCIATION: * The name is written as “रेयान”. * Pronounce it as “Ray-aan”. MUSIC: * Begin with soft piano and Indian flute. * Give special emotional emphasis to: “पर सबसे पहले अच्छा इंसान बन जाना।”',
  };
  const c = caption(song);
  assert.match(c, /female lead vocal/);
  assert.match(c, /Begin with soft piano and Indian flute\./);
  assert.match(c, /special emotional emphasis on the line "पर सबसे पहले अच्छा इंसान बन जाना।"/);
  assert.ok(c.indexOf('Bollywood') < c.indexOf('soft piano'), 'the genre leads');
  const lyrics = lyricsText(song);
  assert.match(lyrics, /मेरे Ray-aan, मेरे अरमान/);
  assert.ok(!lyrics.includes('रेयान'));
  assert.equal(song.lines[0].text, 'मेरे रेयान, मेरे अरमान');
  // A duet keeps its two voices; no instructions, no change.
  assert.doesNotMatch(caption({ ...song, isDuet: true }), /female lead vocal/);
  assert.equal(caption({ ...song, instructions: undefined }), caption(base));
  assert.equal(lyricsText({ ...song, instructions: undefined }).includes('रेयान'), true);
});
