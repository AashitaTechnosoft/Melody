// Catalog import end to end through the API with fakes for yt-dlp, ffmpeg, LRCLIB and the stem
// splitter: POST /api/catalog/songs → import_catalog job → a ready song with stems, lines and parts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createApp } from '../src/app.ts';
import { GUEST_USER_ID, MemoryRepo } from '../src/repo.ts';
import type { Repo } from '../src/repo.ts';
import type { Job } from '../src/jobs.ts';
import { JobRunner } from '../src/jobs.ts';
import { MockAi } from './mock-ai.ts';
import { MockMusicProvider } from '../src/music/mock.ts';
import { MemoryStorage } from '../src/storage/storage.ts';
import type { SplitAudioResult, VocalF0 } from '../src/music/split.ts';
import type { PartGates } from '../src/duet.ts';
import { YtCatalogService } from '../src/catalog/index.ts';
import type { CatalogSearcher } from '../src/catalog/index.ts';
import { CatalogImporter } from '../src/catalog/importer.ts';
import type { AudioFetcher } from '../src/catalog/importer.ts';
import type { AlignResult, LyricsAligner } from '../src/catalog/align.ts';
import type { LrcCandidate, LyricsSource, PlainCandidate } from '../src/catalog/lrclib.ts';
import type { YtEntry } from '../src/catalog/youtube.ts';
import type { CatalogHit, Part, Song } from '../src/shared.ts';
import { cleanDuetParts, cleanVoicesGuess } from '../src/ai/service.ts';
import type { DuetLinesInput, SongVoicesGuess } from '../src/ai/service.ts';
import type { Hear } from '../src/music/timing.ts';
import { BASE, deviceGuest, sleep } from './helpers.ts';

const SOLO_ID = 'BjL7AuPsmEk';
const DUET_ID = 'Umqb9KENgmk';
const SONG_MS = 60_000;
const HOP = 10;
const midiHz = (m: number) => 440 * 2 ** ((m - 69) / 12);

const HITS: Record<string, CatalogHit> = {
  [SOLO_ID]: {
    videoId: SOLO_ID,
    title: 'Tum Hi Ho',
    artist: 'Arijit Singh',
    originalTitle: 'Aashiqui 2: Tum Hi Ho Full Song | Arijit Singh | Mithoon',
    durationMs: SONG_MS,
    thumbnailUrl: `https://i.ytimg.com/vi/${SOLO_ID}/hqdefault.jpg`,
  },
  [DUET_ID]: {
    videoId: DUET_ID,
    title: 'Bakhuda Tumhi Ho',
    artist: 'Atif Aslam, Alka Yagnik',
    originalTitle: 'Bakhuda Tumhi Ho Lyrical | Atif Aslam, Alka Yagnik',
    durationMs: SONG_MS,
    thumbnailUrl: `https://i.ytimg.com/vi/${DUET_ID}/hqdefault.jpg`,
  },
};

/** 10 lines, 5 s apart from 5 s, each sung for 3.5 s; `pitch(i)` gives line i's MIDI note. */
const LINE_STARTS = Array.from({ length: 10 }, (_, i) => 5000 + i * 5000);
function songF0(pitch: (i: number) => number): VocalF0 {
  const hz: (number | null)[] = new Array(SONG_MS / HOP).fill(null);
  LINE_STARTS.forEach((s, i) => {
    for (let t = s; t < s + 3500; t += HOP) hz[t / HOP] = midiHz(pitch(i) + (t - s < 1500 ? 0 : 2));
  });
  return { hopMs: HOP, hz };
}
const lrcFor = (texts: string[]) => LINE_STARTS.map((s, i) => `[00:${String(s / 1000).padStart(2, '0')}.00]${texts[i]}`).join('\n');
const TEXTS = ['Hum tere bin ab reh nahi sakte', 'Tere bina kya wajood mera', 'Tum hi ho', 'Ab tum hi ho', 'Zindagi ab tum hi ho', 'Chain bhi mera dard bhi', 'Tum hi ho', 'Ab tum hi ho', 'Meri aashiqui ab tum hi ho', 'Tum hi ho'];

interface Fakes {
  lyrics?: LrcCandidate[] | Error;
  /** Words without line times. */
  plain?: PlainCandidate[];
  /** Set: the importer has an aligner, which answers this. */
  align?: (texts: string[][]) => (AlignResult | null)[];
  f0?: VocalF0 | null;
  splitError?: Error;
  /** Fails downloads of this track. */
  badTrack?: string;
  /** Resolves when the splitter may answer (tests hold it to delete the song mid-import). */
  splitGate?: Promise<void>;
  info?: YtEntry | Error;
  /** What the song's details say about who sings it (the verification layer); unset: no answer. */
  voices?: SongVoicesGuess | null | 'never';
  /** What the AI says about whose each line of a duet is; unset: no answer. */
  duetParts?: Part[] | null | 'never';
  /** Whisper on the vocal; unset: the lines keep the LRC's times. */
  hear?: Hear;
}

function setup(fakes: Fakes = {}, opts: { catalog?: boolean; repo?: Repo } = {}) {
  const calls = { download: 0, flac: 0, split: 0, gate: [] as Pick<PartGates, 'male' | 'female'>[], downloads: [] as string[], progress: [] as number[], voices: [] as string[], duetLines: [] as DuetLinesInput[] };
  const repo = opts.repo ?? new MemoryRepo({ songs: [] });
  const saveJob = repo.saveJob.bind(repo);
  repo.saveJob = async (job: Job) => {
    calls.progress.push(job.progress);
    return saveJob(job);
  };
  const jobs = new JobRunner(repo, new MockMusicProvider(BASE, 120));
  const storage = new MemoryStorage(`${BASE}/api/media`);

  const ytdlp: CatalogSearcher = {
    search: async (q) => (q === 'boom' ? Promise.reject(new Error('yt-dlp exploded')) : Object.values(HITS)),
    info: async (id) => {
      if (fakes.info instanceof Error) throw fakes.info;
      return fakes.info ?? { id, title: 'Kabira (Official Video)', duration: 200, uploader: 'Some Singer - Topic' };
    },
  };
  const fetcher: AudioFetcher = {
    async downloadAudio(_id, dir, onProgress) {
      calls.download++;
      onProgress?.(0.5);
      onProgress?.(1);
      const p = join(dir, 'source.webm');
      await writeFile(p, 'webm');
      return p;
    },
    async toFlac(_src, dst) {
      calls.flac++;
      await writeFile(dst, 'fLaC fake');
    },
  };
  const lyrics: LyricsSource = {
    async find() {
      if (fakes.lyrics instanceof Error) throw fakes.lyrics;
      return fakes.lyrics ?? [{ id: 1, trackName: 'x', artistName: 'y', durationMs: SONG_MS, synced: lrcFor(TEXTS) }];
    },
    async findPlain() {
      return fakes.plain ?? [];
    },
  };
  const aligner: LyricsAligner | undefined = fakes.align && {
    async align(vocals, texts) {
      assert.equal(new TextDecoder().decode(vocals), 'mp3 /stems/stem1/vocals.mp3');
      return fakes.align!(texts);
    },
  };
  const splitter = {
    async splitAudio(bytes: Uint8Array, type: string, o: { f0?: boolean } = {}): Promise<SplitAudioResult> {
      calls.split++;
      assert.equal(type, 'audio/flac');
      assert.equal(o.f0, true);
      assert.equal(new TextDecoder().decode(bytes), 'fLaC fake');
      await fakes.splitGate;
      if (fakes.splitError) throw fakes.splitError;
      const res: SplitAudioResult = {
        id: 'stem1',
        sampleRate: 44100,
        durationMs: SONG_MS,
        tracks: { full: '/stems/stem1/full.mp3', instrumental: '/stems/stem1/instrumental.mp3', vocals: '/stems/stem1/vocals.mp3' },
      };
      if (fakes.f0 !== null) res.f0 = fakes.f0 ?? songF0((i) => 57 + (i % 3));
      return res;
    },
    async gate(id: string, gates: Pick<PartGates, 'male' | 'female'>) {
      assert.equal(id, 'stem1');
      calls.gate.push(gates);
      return { tracks: { male: '/stems/stem1/male.mp3', female: '/stems/stem1/female.mp3' } };
    },
    async download(url: string) {
      calls.downloads.push(url);
      if (fakes.badTrack && url.includes(fakes.badTrack)) throw new Error('Stem download failed (HTTP 500).');
      return new TextEncoder().encode(`mp3 ${url}`);
    },
  };
  const voices = async (song: Song) => {
    calls.voices.push(song.catalog!.videoId);
    if (fakes.voices === 'never') return new Promise<null>(() => {});
    return fakes.voices ?? null;
  };
  const duetLines = async (input: DuetLinesInput) => {
    calls.duetLines.push(input);
    if (fakes.duetParts === 'never') return new Promise<null>(() => {});
    return fakes.duetParts ?? null;
  };
  const importer = new CatalogImporter({ fetcher, splitter, lyrics, aligner, storage, voices, voicesWaitMs: 50, duetLines, duetLinesWaitMs: 50, hear: fakes.hear });
  const catalog = opts.catalog === false ? undefined : new YtCatalogService({ ytdlp, repo, jobs, importer });
  const app = createApp({ repo, ai: new MockAi(), jobs, config: { aiMode: 'off', musicProvider: 'mock' }, storage, catalog });

  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json', ...headers } : headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : undefined };
  };
  const waitJob = async (jobId: string, headers: Record<string, string> = {}) => {
    for (let i = 0; i < 300; i++) {
      const j = await call('GET', `/api/jobs/${jobId}`, undefined, headers);
      if (j.json.status === 'done' || j.json.status === 'failed') return j.json;
      await sleep(10);
    }
    throw new Error('job did not finish');
  };
  return { app, repo, storage, calls, call, waitJob };
}

test('catalog routes answer 503 when the catalog is not configured', async () => {
  const { call } = setup({}, { catalog: false });
  assert.deepEqual((await call('GET', '/api/catalog')).json, { search: false });
  assert.equal((await call('GET', '/api/catalog/search?q=tum%20hi%20ho')).status, 503);
  assert.equal((await call('POST', '/api/catalog/songs', { videoId: SOLO_ID })).status, 503);
});

test('search returns hits; a broken yt-dlp is a 502', async () => {
  const { call } = setup();
  assert.deepEqual((await call('GET', '/api/catalog')).json, { search: true });
  const res = await call('GET', '/api/catalog/search?q=tum%20hi%20ho');
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.map((h: CatalogHit) => h.videoId), [SOLO_ID, DUET_ID]);
  const bad = await call('GET', '/api/catalog/search?q=boom');
  assert.equal(bad.status, 502);
});

test('importing a solo song: free, generating at once, then ready with stems, lines and notes', async () => {
  const { call, waitJob, calls, storage, repo } = setup();
  await call('GET', '/api/catalog/search?q=tum%20hi%20ho');
  const me = await call('GET', '/api/me');
  const res = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
  assert.equal(res.status, 201);
  const { song, jobId } = res.json;
  assert.equal(song.status, 'generating');
  assert.equal(song.source, 'catalog');
  assert.equal(song.genre, 'bollywood');
  assert.equal(song.title, 'Tum Hi Ho');
  assert.deepEqual(song.catalog, { videoId: SOLO_ID, artist: 'Arijit Singh', originalTitle: HITS[SOLO_ID].originalTitle, thumbnailUrl: HITS[SOLO_ID].thumbnailUrl });
  assert.deepEqual(song.lines, []);
  assert.deepEqual(song.instruments, []);
  assert.equal(song.ownVoice, false);

  const job = await waitJob(jobId);
  assert.equal(job.status, 'done', job.error);
  assert.equal(job.step, 'done');
  assert.equal(job.progress, 100);
  const ready = job.song;
  assert.equal(ready.status, 'ready');
  assert.equal(ready.isDuet, false);
  assert.equal(ready.durationMs, SONG_MS);
  assert.equal(ready.lines.length, 10);
  assert.equal(ready.lines[0].text, TEXTS[0]);
  assert.equal(ready.lines[0].startMs, 5000);
  assert.ok(ready.lines.every((l: any) => l.part === 'both' && l.notes.length >= 1 && l.endMs > l.startMs && l.endMs <= l.startMs + 5000));
  assert.ok(ready.lines.some((l: any) => l.section === 'chorus'));
  assert.equal(ready.language, 'hindi');
  assert.ok(ready.bpm >= 40 && ready.bpm <= 220);
  assert.match(ready.key, /^[A-G]#? (major|minor)$/);

  // No answer from the song's details: the pitch's answer stands, unverified; the singer is named in the title.
  assert.deepEqual(calls.voices, [SOLO_ID]);
  assert.deepEqual(ready.catalog.voices, { kind: 'male', singers: ['Arijit Singh'], verified: false });

  // Arijit Singh is named: the vocal is the male guide; no gating for a solo song.
  assert.deepEqual(Object.keys(ready.audio).sort(), ['full', 'instrumental', 'maleVocal']);
  assert.equal(calls.gate.length, 0);
  assert.deepEqual(calls.downloads.sort(), ['/stems/stem1/full.mp3', '/stems/stem1/instrumental.mp3', '/stems/stem1/vocals.mp3']);
  const prefix = `songs/${song.id}/`;
  for (const url of Object.values(ready.audio) as string[]) {
    const key = storage.keyForUrl(url);
    assert.ok(key?.startsWith(prefix), url);
    assert.ok(storage.objects.has(key!));
  }
  assert.equal(storage.objects.size, 3);
  assert.equal(calls.download, 1);
  assert.equal(calls.flac, 1);

  // Progress only rises, and the import cost nothing.
  for (let i = 1; i < calls.progress.length; i++) assert.ok(calls.progress[i] >= calls.progress[i - 1], `progress ${calls.progress.join(',')}`);
  assert.deepEqual((await call('GET', '/api/me')).json.credits ?? null, me.json.credits ?? null);
  assert.equal((await repo.getSong(GUEST_USER_ID, song.id))?.status, 'ready');

  // The lyrics of an imported song are locked.
  const patch = await call('PUT', `/api/songs/${song.id}`, { bpm: 120 });
  assert.equal(patch.status, 409);
});

test('with Whisper, every line and word is timed from the singing; the vocal is fetched once', async () => {
  // The LRC is timed to another release, later and later; Whisper hears each line where it is sung.
  const late = LINE_STARTS.map((s, i) => `[00:${((s + i * 80) / 1000).toFixed(2).padStart(5, '0')}]${TEXTS[i]}`).join('\n');
  const asked: { texts: string[]; audio: string }[] = [];
  const hear: Hear = async (path, texts) => {
    asked.push({ texts, audio: await readFile(path, 'utf8') });
    const lines = texts.map((text, i) => {
      const words = text.split(' ');
      const at = LINE_STARTS[i];
      return { startMs: at, endMs: at + 3400, score: 0.8, words: words.map((_, k) => ({ startMs: at + k * 300, endMs: at + k * 300 + 250, p: 0.9 })) };
    });
    return { lines, words: [] };
  };
  const { call, waitJob, calls } = setup({ lyrics: [{ id: 1, trackName: 'x', artistName: 'y', durationMs: SONG_MS, synced: late }], hear });
  await call('GET', '/api/catalog/search?q=tum%20hi%20ho');
  const job = await waitJob((await call('POST', '/api/catalog/songs', { videoId: SOLO_ID })).json.jobId);
  assert.equal(job.status, 'done', job.error);
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0], { texts: TEXTS, audio: 'mp3 /stems/stem1/vocals.mp3' });
  const lines = job.song.lines;
  assert.deepEqual(
    lines.map((l: any) => l.startMs),
    LINE_STARTS,
  );
  for (const l of lines) {
    assert.equal(l.words.length, l.text.split(' ').length);
    assert.equal(l.words[0].startMs, l.startMs);
    assert.ok(l.words.every((w: any, k: number) => w.endMs > w.startMs && (k === 0 || w.startMs >= l.words[k - 1].startMs)));
  }
  assert.deepEqual(calls.downloads.filter((u) => u.endsWith('vocals.mp3')), ['/stems/stem1/vocals.mp3']);
  for (let i = 1; i < calls.progress.length; i++) assert.ok(calls.progress[i] >= calls.progress[i - 1], `progress ${calls.progress.join(',')}`);
});

test('lyrics of another song (Whisper finds hardly a line of them sung) fail the job and store nothing', async () => {
  const hear: Hear = async (_path, texts) => ({
    lines: texts.map((_, i) => ({ startMs: LINE_STARTS[i], endMs: LINE_STARTS[i] + 3400, score: i === 0 ? 0.8 : 0.3, ...(i % 2 ? { unsung: true } : {}) })),
    words: [],
  });
  const { call, waitJob, storage } = setup({ hear });
  await call('GET', '/api/catalog/search?q=tum%20hi%20ho');
  const job = await waitJob((await call('POST', '/api/catalog/songs', { videoId: SOLO_ID })).json.jobId);
  assert.equal(job.status, 'failed');
  assert.match(job.error, /^The lyrics found for "Tum Hi Ho" by Arijit Singh don.t match what is sung in this video/);
  assert.equal(storage.objects.size, 0);
});

test('importing a duet marks the lines and keeps the whole vocal', async () => {
  // Odd lines low (male), even lines high (female).
  const f0 = songF0((i) => (i % 2 ? 55 : 69));
  const { call, waitJob, calls, storage } = setup({ f0 });
  await call('GET', '/api/catalog/search?q=bakhuda');
  const { json } = await call('POST', '/api/catalog/songs', { videoId: DUET_ID });
  const job = await waitJob(json.jobId);
  assert.equal(job.status, 'done', job.error);
  const song = job.song;
  assert.equal(song.isDuet, true);
  assert.deepEqual(
    song.lines.map((l: any) => l.part),
    LINE_STARTS.map((_, i) => (i % 2 ? 'male' : 'female')),
  );
  // The parts are a guess the user can correct, so the vocal is not cut into one track per singer.
  assert.equal(calls.gate.length, 0);
  assert.deepEqual(Object.keys(song.audio).sort(), ['full', 'instrumental', 'maleVocal']);
  assert.ok(calls.downloads.includes('/stems/stem1/vocals.mp3'));
  assert.equal(storage.objects.size, 3);
});

test('verification: the song\'s details agreeing with the pitch verify the song', async () => {
  const f0 = songF0((i) => (i % 2 ? 55 : 69));
  const { call, waitJob, calls } = setup({ f0, voices: { kind: 'duet', singers: [{ name: 'Atif Aslam', gender: 'male' }, { name: 'Alka Yagnik', gender: 'female' }] } });
  await call('GET', '/api/catalog/search?q=bakhuda');
  const { json } = await call('POST', '/api/catalog/songs', { videoId: DUET_ID });
  const song = (await waitJob(json.jobId)).song;
  assert.equal(song.isDuet, true);
  assert.deepEqual(song.catalog.voices, { kind: 'duet', singers: ['Atif Aslam', 'Alka Yagnik'], verified: true });
  assert.equal(calls.duetLines.length, 0, 'the pitch split the lines: the AI is not asked');
});

test('verification: a solo by the song\'s details wins over a duet heard in the pitch, unverified', async () => {
  // A man singing high and low reads as a duet from the pitch alone.
  const f0 = songF0((i) => (i % 2 ? 55 : 69));
  const { call, waitJob } = setup({ f0, voices: { kind: 'male', singers: [{ name: 'Atif Aslam', gender: 'male' }] } });
  await call('GET', '/api/catalog/search?q=bakhuda');
  const { json } = await call('POST', '/api/catalog/songs', { videoId: DUET_ID });
  const song = (await waitJob(json.jobId)).song;
  assert.equal(song.isDuet, false);
  assert.ok(song.lines.every((l: any) => l.part === 'both'));
  assert.deepEqual(Object.keys(song.audio).sort(), ['full', 'instrumental', 'maleVocal']);
  assert.deepEqual(song.catalog.voices, { kind: 'male', singers: ['Atif Aslam'], verified: false });
});

test('verification: a duet by the song\'s details that the pitch heard as one voice asks the user', async () => {
  const { call, waitJob } = setup({
    voices: { kind: 'duet', singers: [{ name: 'Kavita Seth', gender: 'female' }, { name: 'Neeraj Shridhar', gender: 'male' }] },
  });
  await call('GET', '/api/catalog/search?q=tum');
  const { json } = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
  const song = (await waitJob(json.jobId)).song;
  assert.equal(song.isDuet, false);
  assert.deepEqual(song.catalog.voices, { kind: 'male', singers: ['Kavita Seth', 'Neeraj Shridhar'], verified: false, expected: 'duet' });
});

const KAVITA_NEERAJ: SongVoicesGuess = { kind: 'duet', singers: [{ name: 'Kavita Seth', gender: 'female' }, { name: 'Neeraj Shridhar', gender: 'male' }] };
const GUESSED: Part[] = ['male', 'male', 'both', 'female', 'female', 'male', 'both', 'female', 'female', 'both'];

test('verification: such a duet gets each line\'s singer from the AI, left for the user to check', async () => {
  const { call, waitJob, calls } = setup({ voices: KAVITA_NEERAJ, duetParts: GUESSED });
  await call('GET', '/api/catalog/search?q=tum');
  const { json } = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
  const song = (await waitJob(json.jobId)).song;
  assert.equal(calls.duetLines.length, 1);
  assert.deepEqual(calls.duetLines[0].lines, TEXTS);
  assert.deepEqual(calls.duetLines[0].singers, KAVITA_NEERAJ.singers);
  assert.equal(song.isDuet, true);
  assert.deepEqual(song.lines.map((l: any) => l.part), GUESSED);
  assert.deepEqual(song.catalog.voices, { kind: 'duet', singers: ['Kavita Seth', 'Neeraj Shridhar'], verified: false });
});

test('verification: no usable line guess (one voice only, or none in time) keeps the duet unsplit', async () => {
  for (const duetParts of [GUESSED.map(() => 'male' as const), 'never' as const]) {
    const { call, waitJob } = setup({ voices: KAVITA_NEERAJ, duetParts });
    await call('GET', '/api/catalog/search?q=tum');
    const { json } = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
    const song = (await waitJob(json.jobId)).song;
    assert.equal(song.status, 'ready');
    assert.equal(song.isDuet, false);
    assert.ok(song.lines.every((l: any) => l.part === 'both'));
    assert.equal(song.catalog.voices.expected, 'duet');
  }
});

test('duet-lines answers that do not fit are dropped', () => {
  const by = (parts: (Part | 'unknown')[]) => parts.map((part, i) => ({ n: i + 1, part }));
  const three = ['Tum hi ho', 'Ab tum hi ho', 'Meri aashiqui'];
  assert.equal(cleanDuetParts(by(['male', 'male', 'both']), three), null, 'one voice only');
  assert.equal(cleanDuetParts(by(['male', 'female', 'unknown']), three), null, 'unsure');
  assert.equal(cleanDuetParts(by(['male', 'female']), three), null, 'a third of the lines missing');
  assert.deepEqual(cleanDuetParts(by(['male', 'female', 'both']), three), ['male', 'female', 'both']);
  // By number, not order; numbers out of range or repeated are ignored.
  assert.deepEqual(cleanDuetParts([{ n: 3, part: 'both' }, { n: 1, part: 'male' }, { n: 2, part: 'female' }, { n: 2, part: 'male' }, { n: 9, part: 'male' }], three), ['male', 'female', 'both']);
  // Lines with the same words get the part most of them got; ties go to the first.
  const lines = ['Tum hi ho!', 'Ab tum hi ho', 'tum hi ho', 'Meri aashiqui', 'Tum  hi ho', 'Ab tum hi ho'];
  assert.deepEqual(cleanDuetParts(by(['male', 'female', 'female', 'male', 'female', 'male']), lines), ['female', 'female', 'female', 'male', 'female', 'female']);
  // A few skipped lines take their copies' part, else "both".
  const twelve = [...lines, 'Ek', 'Do', 'Teen', 'Char', 'Paanch', 'Chhe'];
  const skipped = by(['male', 'female', 'female', 'male', 'female', 'male', 'male', 'female', 'male', 'female', 'male', 'female']).filter((e) => e.n !== 3 && e.n !== 12);
  assert.deepEqual(cleanDuetParts(skipped, twelve), ['male', 'female', 'male', 'male', 'male', 'female', 'male', 'female', 'male', 'female', 'male', 'both']);
  assert.equal(cleanDuetParts(skipped.filter((e) => e.n !== 11), twelve), null, 'two lines with no copies missing, more than a tenth');
});

test('verification: an answer that never comes does not hold up the import', async () => {
  const { call, waitJob } = setup({ voices: 'never' });
  await call('GET', '/api/catalog/search?q=tum');
  const { json } = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
  const song = (await waitJob(json.jobId)).song;
  assert.equal(song.status, 'ready');
  assert.deepEqual(song.catalog.voices, { kind: 'male', singers: ['Arijit Singh'], verified: false });
});

test('who-sings answers that do not hold together are dropped', () => {
  assert.equal(cleanVoicesGuess({ kind: 'unknown', singers: [] }), null);
  assert.equal(cleanVoicesGuess({ kind: 'male', singers: [{ name: 'Shreya Ghoshal', gender: 'female' }] }), null);
  assert.equal(cleanVoicesGuess({ kind: 'duet', singers: [{ name: 'A', gender: 'male' }, { name: 'B', gender: 'male' }] }), null);
  assert.deepEqual(cleanVoicesGuess({ kind: 'duet', singers: [] }), { kind: 'duet', singers: [] });
  assert.deepEqual(cleanVoicesGuess({ kind: 'female', singers: [{ name: ' Shreya  Ghoshal ', gender: 'female' }, { name: 'shreya ghoshal', gender: 'female' }] }), {
    kind: 'female',
    singers: [{ name: 'Shreya Ghoshal', gender: 'female' }],
  });
});

test('the parts of a song from search can be corrected, and only its parts change', async () => {
  const ctx = setup();
  // A guest of its own: the shared guest account's songs are everybody's, so it cannot set parts.
  const { call, headers } = await deviceGuest(ctx);
  await call('GET', '/api/catalog/search?q=tum');
  const { json } = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
  const song = (await ctx.waitJob(json.jobId, headers)).song;
  assert.equal(song.isDuet, false);
  const parts = song.lines.map((_: unknown, i: number) => (i % 3 === 0 ? 'male' : i % 3 === 1 ? 'female' : 'both'));

  const res = await call('PUT', `/api/songs/${song.id}/parts`, { parts });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.isDuet, true);
  assert.deepEqual(res.json.lines.map((l: any) => l.part), parts);
  assert.deepEqual(res.json.lines.map((l: any) => [l.text, l.startMs, l.endMs, l.notes.length]), song.lines.map((l: any) => [l.text, l.startMs, l.endMs, l.notes.length]));
  assert.deepEqual(res.json.audio, song.audio);
  assert.equal(res.json.status, 'ready');
  assert.deepEqual((await call('GET', `/api/songs/${song.id}`)).json.lines.map((l: any) => l.part), parts);

  // The user's word verifies it.
  assert.deepEqual(res.json.catalog.voices, { kind: 'duet', singers: ['Arijit Singh'], verified: true });

  // One singer only: a solo again.
  const solo = await call('PUT', `/api/songs/${song.id}/parts`, { parts: parts.map(() => 'female') });
  assert.equal(solo.json.isDuet, false);
  assert.equal(solo.json.catalog.voices.kind, 'female');
  // Every line "both": the solo singer stays.
  const both = await call('PUT', `/api/songs/${song.id}/parts`, { parts: parts.map(() => 'both') });
  assert.equal(both.json.catalog.voices.kind, 'female');

  assert.equal((await call('PUT', `/api/songs/${song.id}/parts`, { parts: parts.slice(1) })).status, 400);
  assert.equal((await call('PUT', `/api/songs/${song.id}/parts`, { parts: parts.map(() => 'him') })).status, 400);
  assert.equal((await call('PUT', '/api/songs/song-nope/parts', { parts })).status, 404);
});

test('the shared guest account cannot set the parts of a song', async () => {
  const { call, waitJob } = setup();
  await call('GET', '/api/catalog/search?q=tum');
  const { json } = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
  const song = (await waitJob(json.jobId)).song;
  const res = await call('PUT', `/api/songs/${song.id}/parts`, { parts: song.lines.map(() => 'female') });
  assert.equal(res.status, 403);
  assert.equal(res.json.error.code, 'sign_in_required');
  assert.deepEqual((await call('GET', `/api/songs/${song.id}`)).json.lines.map((l: any) => l.part), song.lines.map((l: any) => l.part));
});

test('a video looked up by id (not from a search) imports too', async () => {
  const { call, waitJob } = setup({ lyrics: [{ id: 9, trackName: 'Kabira', artistName: 'Some Singer', durationMs: 200_000, synced: lrcFor(TEXTS) }] });
  const res = await call('POST', '/api/catalog/songs', { videoId: 'abcdefghijk' });
  assert.equal(res.status, 201);
  assert.equal(res.json.song.title, 'Kabira');
  assert.equal(res.json.song.catalog.artist, 'Some Singer');
  assert.equal((await waitJob(res.json.jobId)).status, 'done');
});

test('a hit with a localised Devanagari title takes the romanised title of the video page', async () => {
  // The search hit's title localised the way YouTube does for viewers in India.
  HITS[SOLO_ID].title = 'तुम ही हो';
  try {
    const { call } = setup({ info: { id: 'x', title: '"Tum Hi Ho" Aashiqui 2 Full Song With Lyrics', duration: 267, uploader: 'T-Series' } });
    await call('GET', '/api/catalog/search?q=tum');
    const res = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
    assert.equal(res.status, 201);
    assert.equal(res.json.song.title, 'Tum Hi Ho');
  } finally {
    HITS[SOLO_ID].title = 'Tum Hi Ho';
  }
});

test('import rejects long, missing and malformed videos up front', async () => {
  assert.equal((await setup({ info: { id: 'x', title: 'Jukebox', duration: 3600 } }).call('POST', '/api/catalog/songs', { videoId: 'abcdefghijk' })).status, 422);
  assert.equal((await setup({ info: new Error('Looking up the video failed: ERROR: Video unavailable') }).call('POST', '/api/catalog/songs', { videoId: 'abcdefghijk' })).status, 404);
  assert.equal((await setup({ info: new Error('Looking up the video took too long.') }).call('POST', '/api/catalog/songs', { videoId: 'abcdefghijk' })).status, 502);
  assert.equal((await setup().call('POST', '/api/catalog/songs', { videoId: 'not-a-video-id!' })).status, 400);
});

test('no synced lyrics: the job fails with a clear message before downloading anything', async () => {
  const { call, waitJob, calls, storage } = setup({ lyrics: [] });
  await call('GET', '/api/catalog/search?q=tum');
  const { json } = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
  const job = await waitJob(json.jobId);
  assert.equal(job.status, 'failed');
  assert.match(job.error, /No synced lyrics were found for "Tum Hi Ho" by Arijit Singh/);
  assert.equal(calls.download, 0);
  const song = (await call('GET', `/api/songs/${json.song.id}`)).json;
  assert.equal(song.status, 'draft');
  assert.equal(song.audio, undefined);
  assert.equal(storage.objects.size, 0);
});

const plainOf = (id: number, lines: string[]): PlainCandidate => ({ id, trackName: 'x', artistName: 'y', lines });
/** An aligner answer that puts each line where songF0 sings it. */
const alignedAt = (score: number): AlignResult => ({ score, lines: LINE_STARTS.map((s) => ({ startMs: s, endMs: s + 3300, score })) });

test('no synced lyrics but the words are known: they are timed against the vocal, best fit wins', async () => {
  const wrong = TEXTS.map((t) => `not ${t}`);
  let asked: string[][] = [];
  const { call, waitJob } = setup({
    lyrics: [],
    plain: [plainOf(1, wrong), plainOf(2, TEXTS), plainOf(3, ['x'])],
    align: (texts) => {
      asked = texts;
      return [alignedAt(0.1), alignedAt(0.6), null];
    },
  });
  await call('GET', '/api/catalog/search?q=tum');
  const { json } = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
  const job = await waitJob(json.jobId);
  assert.equal(job.status, 'done', job.error);
  assert.deepEqual(asked, [wrong, TEXTS, ['x']]);
  const song = (await call('GET', `/api/songs/${json.song.id}`)).json;
  assert.equal(song.status, 'ready');
  const lines: { text: string; startMs: number }[] = song.lines;
  assert.deepEqual(lines.map((l) => l.text), TEXTS);
  assert.deepEqual(lines.map((l) => l.startMs), LINE_STARTS);
});

test('words that are not what is sung, or an aligner that breaks, fail the job and store nothing', async () => {
  const boom = () => {
    throw new Error('Traceback: no module named torch');
  };
  for (const [align, message] of [
    [() => [alignedAt(0.1)], /don't match what is sung in this video/],
    [() => [null], /don't match what is sung in this video/],
    [boom, /^Could not match the words of "Tum Hi Ho" to the singing/],
  ] as [Fakes['align'], RegExp][]) {
    const { call, waitJob, storage } = setup({ lyrics: [], plain: [plainOf(1, TEXTS)], align });
    await call('GET', '/api/catalog/search?q=tum');
    const { json } = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
    const job = await waitJob(json.jobId);
    assert.equal(job.status, 'failed');
    assert.match(job.error, message);
    assert.equal(storage.objects.size, 0);
  }
});

test('no words at all, or no aligner for untimed words: fails before downloading', async () => {
  for (const [fakes, message] of [
    [{ lyrics: [], align: () => [] }, /^No lyrics were found for "Tum Hi Ho"/],
    [{ lyrics: [], plain: [plainOf(1, TEXTS)] }, /^No synced lyrics were found for "Tum Hi Ho"/],
  ] as [Fakes, RegExp][]) {
    const { call, waitJob, calls } = setup(fakes);
    await call('GET', '/api/catalog/search?q=tum');
    const { json } = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
    const job = await waitJob(json.jobId);
    assert.equal(job.status, 'failed');
    assert.match(job.error, message);
    assert.equal(calls.download, 0);
  }
});

test('split failures fail the job, leave a draft and store nothing', async () => {
  for (const fakes of [{ splitError: new Error('Stem split failed (HTTP 500).') }, { f0: null }, { badTrack: 'vocals' }] as Fakes[]) {
    const { call, waitJob, storage } = setup(fakes);
    await call('GET', '/api/catalog/search?q=tum');
    const { json } = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
    const job = await waitJob(json.jobId);
    assert.equal(job.status, 'failed');
    assert.ok(job.error.length > 10, job.error);
    const song = (await call('GET', `/api/songs/${json.song.id}`)).json;
    assert.equal(song.status, 'draft');
    assert.equal(song.audio, undefined);
    assert.equal(storage.objects.size, 0, `stored objects left after: ${job.error}`);
  }
});

test('deleting the song mid-import throws the finished audio away', async () => {
  let release!: () => void;
  const splitGate = new Promise<void>((r) => (release = r));
  const { call, calls, storage, repo } = setup({ splitGate });
  await call('GET', '/api/catalog/search?q=tum');
  const { json } = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
  while (calls.split === 0) await sleep(5);
  assert.equal((await call('DELETE', `/api/songs/${json.song.id}`)).status, 204);
  release();
  for (let i = 0; i < 100 && (calls.downloads.length < 3 || storage.objects.size > 0); i++) await sleep(10);
  await sleep(20);
  assert.equal(storage.objects.size, 0);
  assert.equal(await repo.getSongById(json.song.id), undefined);
});

test('one library song per video: importing again follows the running job, retries a failed one in place, then refuses', async () => {
  let release!: () => void;
  const fakes: Fakes = { splitError: new Error('Stem split failed (HTTP 500).') };
  const { call, waitJob, calls } = setup(fakes);
  await call('GET', '/api/catalog/search?q=tum');
  const first = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
  assert.equal((await waitJob(first.json.jobId)).status, 'failed');

  delete fakes.splitError;
  fakes.splitGate = new Promise<void>((r) => (release = r));
  const retry = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
  assert.equal(retry.status, 201);
  assert.equal(retry.json.song.id, first.json.song.id);
  assert.equal(retry.json.song.createdAt, first.json.song.createdAt);
  assert.equal(retry.json.song.status, 'generating');
  assert.notEqual(retry.json.jobId, first.json.jobId);

  while (calls.split < 2) await sleep(5);
  const again = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
  assert.equal(again.json.song.id, first.json.song.id);
  assert.equal(again.json.jobId, retry.json.jobId);
  release();
  assert.equal((await waitJob(retry.json.jobId)).status, 'done');

  const done = await call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
  assert.equal(done.status, 409);
  assert.equal(done.json.error.code, 'already_imported');
  const mine = (await call('GET', '/api/songs')).json.filter((s: { catalog?: { videoId: string } }) => s.catalog?.videoId === SOLO_ID);
  assert.equal(mine.length, 1);
});

/**
 * The same import against Postgres (job kind import_catalog, step downloading, catalog columns).
 * Uses its own database next to TEST_DATABASE_URL's (`<name>_catalog_import`, created if missing,
 * wiped) because pg-repo.test.ts drops the public schema of TEST_DATABASE_URL while running.
 */
test('import with Postgres', { skip: process.env.TEST_DATABASE_URL ? false : 'TEST_DATABASE_URL not set' }, async (t) => {
  const pg = (await import('pg')).default;
  const { migrate } = await import('../src/db/migrate.ts');
  const { PgRepo } = await import('../src/db/pg-repo.ts');
  const base = new URL(process.env.TEST_DATABASE_URL!);
  const name = `${base.pathname.slice(1)}_catalog_import`;
  const admin = new pg.Client({ connectionString: base.toString() });
  await admin.connect();
  try {
    const exists = await admin.query('select 1 from pg_database where datname = $1', [name]);
    if (!exists.rowCount) await admin.query(`create database "${name.replace(/"/g, '')}"`);
  } catch (err) {
    t.skip(`cannot create ${name}: ${err instanceof Error ? err.message : err}`);
    return;
  } finally {
    await admin.end();
  }
  const url = new URL(base);
  url.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: url.toString() });
  try {
    await pool.query('drop schema public cascade; create schema public;');
    await migrate(pool, () => {});
    const repo = new PgRepo(pool);
    const { call, waitJob } = setup({ f0: songF0((i) => (i % 2 ? 55 : 69)) }, { repo });
    await call('GET', '/api/catalog/search?q=bakhuda');
    const res = await call('POST', '/api/catalog/songs', { videoId: DUET_ID });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    const job = await waitJob(res.json.jobId);
    assert.equal(job.status, 'done', job.error);
    const stored = await repo.getSong(GUEST_USER_ID, res.json.song.id);
    assert.equal(stored?.source, 'catalog');
    assert.equal(stored?.catalog?.videoId, DUET_ID);
    assert.equal(stored?.isDuet, true);
    assert.equal(stored?.lines.length, 10);
    assert.ok(stored?.lines.every((l) => l.notes.length > 0));
    assert.ok(stored?.audio?.maleVocal && stored.audio.instrumental && !stored.audio.femaleVocal);
    const row = await pool.query('select kind, status, step from jobs where id = $1', [res.json.jobId]);
    assert.deepEqual(row.rows[0], { kind: 'import_catalog', status: 'done', step: 'done' });

    const failing = setup({ lyrics: [] }, { repo });
    await failing.call('GET', '/api/catalog/search?q=tum');
    const f = await failing.call('POST', '/api/catalog/songs', { videoId: SOLO_ID });
    const fj = await failing.waitJob(f.json.jobId);
    assert.equal(fj.status, 'failed');
    assert.equal((await repo.getSong(GUEST_USER_ID, f.json.song.id))?.status, 'draft');
  } finally {
    await pool.end();
  }
});
