// Catalog songs, the pure parts: search mapping and title cleanup, LRC parsing, LRCLIB matching,
// line timing, part detection, melody notes and key. (PRIVATE TESTING ONLY feature; no network here.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RemoteYouTube, YtDlp, cleanTitle, guessArtist, hitFromEntry, searchQuery, singersIn, toFlac } from '../src/catalog/youtube.ts';
import type { ProcessRunner, RunResult } from '../src/catalog/process.ts';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StemSplitClient } from '../src/music/split.ts';
import { checkedWords, entriesFromAlignment, judgeAlignment } from '../src/catalog/align.ts';
import type { AlignResult } from '../src/catalog/align.ts';
import { LRCLIB_USER_AGENT, LrcLib, cleanLyricText, parseLrc, titleSimilarity, plainLines } from '../src/catalog/lrclib.ts';
import {
  PitchTrack,
  analyseCatalogSong,
  assignSections,
  bestOffset,
  detectParts,
  estimateKey,
  guessLanguage,
  guessMood,
  segmentNotes,
  timeLines,
} from '../src/catalog/analysis.ts';
import type { TimedText } from '../src/catalog/analysis.ts';
import type { VocalF0 } from '../src/music/split.ts';

// ---------- helpers ----------

const HOP = 10;
const midiHz = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** A pitch track `totalMs` long; each segment voices [startMs, endMs) at `midi` (a function allows vibrato or steps). */
function f0Of(totalMs: number, segments: { startMs: number; endMs: number; midi: number | ((tMs: number) => number) }[]): VocalF0 {
  const hz: (number | null)[] = new Array(Math.round(totalMs / HOP)).fill(null);
  for (const s of segments) {
    for (let t = s.startMs; t < s.endMs; t += HOP) {
      const m = typeof s.midi === 'function' ? s.midi(t) : s.midi;
      hz[Math.round(t / HOP)] = midiHz(m);
    }
  }
  return { hopMs: HOP, hz };
}

const ok = (stdout: string): RunResult => ({ code: 0, stdout, stderr: '', timedOut: false });

// ---------- search ----------

const SEARCH_JSON = {
  entries: [
    { id: 'BjL7AuPsmEk', title: 'Aashiqui 2: Tum Hi Ho 8K Full Song | Aditya Roy Kapur, Shraddha Kapoor | Arijit Singh | Mithoon', duration: 263, uploader: 'T-Series' },
    { id: 'Umqb9KENgmk', title: 'Bakhuda Tumhi Ho Lyrical - Kismat Konnection | Shahid Kapoor, Vidya Balan | Atif Aslam, Alka Yagnik', duration: 280, channel: 'Tips Official' },
    { id: 'aaaaaaaaaaa', title: 'Tum Hi Ho 1 hour loop', duration: 3600, uploader: 'Loops' },
    { id: 'bbbbbbbbbbb', title: 'Tum Hi Ho live now', duration: null, live_status: 'is_live', uploader: 'Someone' },
    { id: 'ccccccccccc', title: 'Tum Hi Ho #shorts', duration: 30, uploader: 'Shorts' },
    { id: 'BjL7AuPsmEk', title: 'duplicate', duration: 263, uploader: 'T-Series' },
    { id: 'bad id', title: 'Broken', duration: 200 },
    { id: 'ddddddddddd', title: 'TUM HI HO (OFFICIAL VIDEO)', duration: 250, uploader: 'Some Singer - Topic' },
  ],
};

test('search runs yt-dlp without a shell and maps entries to song hits', async () => {
  const calls: { cmd: string; args: string[] }[] = [];
  const runner: ProcessRunner = async (cmd, args) => {
    calls.push({ cmd, args });
    return ok(JSON.stringify(SEARCH_JSON));
  };
  const hits = await new YtDlp({ bin: '/opt/yt-dlp', runner }).search('tum hi ho');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, '/opt/yt-dlp');
  assert.ok(calls[0].args.includes('--flat-playlist') && calls[0].args.includes('-J'));
  assert.equal(calls[0].args.at(-1), 'ytsearch10:tum hi ho song');
  assert.equal(calls[0].args.at(-2), '--', 'the query comes after -- so it is never read as an option');

  assert.deepEqual(
    hits.map((h) => h.videoId),
    ['BjL7AuPsmEk', 'Umqb9KENgmk', 'ddddddddddd'],
    'long, live, short, duplicate and broken entries are skipped',
  );
  assert.deepEqual(hits[0], {
    videoId: 'BjL7AuPsmEk',
    title: 'Tum Hi Ho',
    artist: 'Arijit Singh',
    originalTitle: SEARCH_JSON.entries[0].title,
    durationMs: 263_000,
    thumbnailUrl: 'https://i.ytimg.com/vi/BjL7AuPsmEk/hqdefault.jpg',
  });
  assert.equal(hits[1].title, 'Bakhuda Tumhi Ho');
  assert.equal(hits[1].artist, 'Atif Aslam, Alka Yagnik');
  assert.equal(hits[2].title, 'Tum Hi Ho');
  assert.equal(hits[2].artist, 'Some Singer');
});

test('search query bias and failures', async () => {
  assert.equal(searchQuery('  tum   hi ho '), 'tum hi ho song');
  assert.equal(searchQuery('tum hi ho lyrics'), 'tum hi ho lyrics');
  assert.equal(searchQuery('kesariya audio'), 'kesariya audio');

  const failing = new YtDlp({ runner: async () => ({ code: 1, stdout: '', stderr: 'WARNING: x\nERROR: network down\n', timedOut: false }) });
  await assert.rejects(failing.search('abc'), /network down/);
  const slow = new YtDlp({ runner: async () => ({ code: null, stdout: '', stderr: '', timedOut: true }) });
  await assert.rejects(slow.search('abc'), /too long/);
  const garbage = new YtDlp({ runner: async () => ok('not json') });
  await assert.rejects(garbage.search('abc'), /unreadable/);
});

test('CATALOG_DOWNLOAD=split: lookups and downloads go to the GPU box', async () => {
  const calls: { url: string; auth: string | null }[] = [];
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, auth: new Headers(init?.headers).get('authorization') });
    if (url.endsWith('/youtube/Umqb9KENgmk/info')) return Response.json({ id: 'Umqb9KENgmk', title: 'Tum Hi Ho', duration: 262, uploader: 'T-Series' });
    if (url.endsWith('/youtube/Umqb9KENgmk/audio')) return new Response(new Uint8Array([1, 2, 3]), { headers: { 'x-audio-ext': 'webm' } });
    if (url.endsWith('/youtube/gone0000000/info')) return Response.json({ error: 'ERROR: [youtube] gone0000000: Video unavailable' }, { status: 404 });
    if (url.endsWith('/youtube/blocked0000/audio')) return Response.json({ error: "ERROR: Sign in to confirm you're not a bot" }, { status: 502 });
    return new Response('nope', { status: 500 });
  }) as typeof fetch;
  const remote = new RemoteYouTube(new StemSplitClient({ baseUrl: 'http://gpu:8002/', apiKey: 'k', fetch: fakeFetch }));

  assert.deepEqual(await remote.info('Umqb9KENgmk'), { id: 'Umqb9KENgmk', title: 'Tum Hi Ho', duration: 262, uploader: 'T-Series' });
  assert.equal(calls[0].url, 'http://gpu:8002/youtube/Umqb9KENgmk/info');
  assert.equal(calls[0].auth, 'Bearer k');
  await assert.rejects(remote.info('gone0000000'), /HTTP 404.*Video unavailable/);

  const dir = await mkdtemp(join(tmpdir(), 'remote-yt-'));
  try {
    const progress: number[] = [];
    const file = await remote.downloadAudio('Umqb9KENgmk', dir, (f) => progress.push(f));
    assert.equal(file, join(dir, 'source.webm'));
    assert.deepEqual([...(await readFile(file))], [1, 2, 3]);
    assert.deepEqual(progress, [1]);
    await assert.rejects(remote.downloadAudio('blocked0000', dir), /Could not download the song: .*HTTP 502.*not a bot/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('title cleanup drops video noise, labels and film credits', () => {
  assert.equal(cleanTitle('Aashiqui 2: Tum Hi Ho 8K Full Song | Aditya Roy Kapur | Arijit Singh'), 'Tum Hi Ho');
  assert.equal(cleanTitle('Kesariya - Brahmastra | Ranbir Kapoor | Alia Bhatt | Pritam | Arijit Singh'), 'Kesariya');
  // Only the singer after the colon: the song is before it, not the actor in the next part.
  assert.equal(cleanTitle('Likhe Jo Khat Tujhe \u{1F48C} Full Song : Mohammed Rafi | Shashi Kapoor | Hindi Song \u{1F493} Old | Asha Parekh'), 'Likhe Jo Khat Tujhe');
  assert.equal(cleanTitle('Arijit Singh - Channa Mereya (Official Video)'), 'Channa Mereya');
  assert.equal(cleanTitle('TUM HI HO (OFFICIAL VIDEO)'), 'Tum Hi Ho');
  assert.equal(cleanTitle('Raabta (Lyrical) | Agent Vinod | T-Series'), 'Raabta');
  assert.equal(cleanTitle('"Tum Hi Ho" Aashiqui 2 Full Song With Lyrics | Aditya Roy Kapur, Shraddha Kapoor'), 'Tum Hi Ho');
  assert.equal(cleanTitle('तुम ही हो  आशिकी 2 पूरा गाना बोल के साथ  | आदित्य रॉय कपूर'), 'तुम ही हो आशिकी 2');
});

test('artist comes from singers named in the title, else the channel', () => {
  assert.equal(guessArtist('Tum Hi Ho | Arijit Singh | Mithoon', 'T-Series'), 'Arijit Singh');
  assert.equal(guessArtist('Some Song', 'Some Singer - Topic'), 'Some Singer');
  assert.equal(guessArtist('Some Song', undefined), 'Unknown artist');
  const s = singersIn('Atif Aslam, Shreya Ghoshal');
  assert.deepEqual([...s.genders].sort(), ['female', 'male']);
  assert.deepEqual(singersIn('Arijit Singh').genders, ['male']);
  assert.deepEqual(singersIn('Mithoon').genders, [], 'composers are not singers');
});

test('hitFromEntry rejects entries that are not songs', () => {
  assert.equal(hitFromEntry({ id: 'BjL7AuPsmEk', title: 'x', duration: 13 * 60 }), undefined);
  assert.equal(hitFromEntry({ id: 'BjL7AuPsmEk', title: 'x', duration: 200, live_status: 'is_upcoming' }), undefined);
  assert.ok(hitFromEntry({ id: 'BjL7AuPsmEk', title: 'x', duration: 200, live_status: 'was_live' }));
});

test('toFlac asks ffmpeg for 16-bit 44.1 kHz stereo FLAC', async () => {
  let seen: string[] = [];
  await toFlac('/in.webm', '/out.flac', {
    bin: 'ffmpeg',
    runner: async (_cmd, args) => {
      seen = args;
      return ok('');
    },
  });
  const after = (flag: string) => seen[seen.indexOf(flag) + 1];
  assert.equal(after('-i'), '/in.webm');
  assert.equal(after('-ar'), '44100');
  assert.equal(after('-ac'), '2');
  assert.equal(after('-c:a'), 'flac');
  assert.equal(seen.at(-1), '/out.flac');
  await assert.rejects(
    toFlac('/a', '/b', { runner: async () => ({ code: 1, stdout: '', stderr: 'Invalid data found', timedOut: false }) }),
    /Invalid data found/,
  );
});

// ---------- LRC ----------

test('parseLrc reads timestamps, offsets and word tags and skips metadata', () => {
  const lrc = [
    '[ar: Arijit Singh]',
    '[ti: Tum Hi Ho]',
    '[offset:+500]',
    '[00:11.20] Hum tere bin ab reh nahi sakte',
    '[00:15.5]Tere bina kya wajood mera',
    '[01:02.00][02:10.00]Tum hi ho, ab tum hi ho',
    '[00:20.00]<00:20.00>Zindagi <00:21.00>ab tum hi ho',
    '[00:25.00]',
    '[00:1555] broken stamp',
    '[00:30.00] ♪',
    '[00:40.000]   lots   of    spaces  ',
  ].join('\n');
  const { entries, malformed } = parseLrc(lrc);
  assert.equal(malformed, 1);
  assert.deepEqual(entries, [
    { startMs: 10_700, text: 'Hum tere bin ab reh nahi sakte' },
    { startMs: 15_000, text: 'Tere bina kya wajood mera' },
    { startMs: 19_500, text: 'Zindagi ab tum hi ho' },
    { startMs: 24_500, text: '' },
    { startMs: 29_500, text: '' },
    { startMs: 39_500, text: 'lots of spaces' },
    { startMs: 61_500, text: 'Tum hi ho, ab tum hi ho' },
    { startMs: 129_500, text: 'Tum hi ho, ab tum hi ho' },
  ]);
});

test('lyric text is capped at 200 characters on a word break', () => {
  const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
  const t = cleanLyricText(long);
  assert.ok(t.length <= 200 && t.length > 150);
  assert.ok(long.startsWith(t) && !t.endsWith(' '));
  assert.equal(cleanLyricText('(Music)'), '');
  assert.equal(cleanLyricText('Instrumental'), '');
});

test('title similarity treats spacing and brackets as the same title', () => {
  assert.equal(titleSimilarity('Tum Hi Ho (From "Aashiqui 2")', 'tum hi ho'), 1);
  assert.equal(titleSimilarity('Bakhuda Tumhi Ho', 'Bakhuda Tum Hi Ho'), 1);
  assert.ok(titleSimilarity('Kesariya', 'Tum Hi Ho') < 0.5);
});

// ---------- LRCLIB ----------

function fakeLrcFetch(records: unknown[] | ((url: URL) => unknown[] | Response), seen: { url: URL; ua: string | null }[] = []) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    seen.push({ url, ua: new Headers(init?.headers).get('user-agent') });
    const body = typeof records === 'function' ? records(url) : records;
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

const SYNCED = '[00:10.00]one\n[00:12.00]two\n[00:14.00]three\n[00:16.00]four\n[00:18.00]five';

test('LrcLib finds synced lyrics, best fit first, with a generic user agent', async () => {
  const seen: { url: URL; ua: string | null }[] = [];
  const records = [
    { id: 1, trackName: 'Tum Hi Ho', artistName: 'Arijit Singh', duration: 200, syncedLyrics: SYNCED },
    { id: 2, trackName: 'Tum Hi Ho', artistName: 'Arijit Singh', duration: 262, syncedLyrics: SYNCED },
    { id: 3, trackName: 'Tum Hi Ho', artistName: 'Arijit Singh', duration: 262, syncedLyrics: null },
    { id: 4, trackName: 'Tum Hi Ho', artistName: 'Arijit Singh', duration: 262, instrumental: true, syncedLyrics: SYNCED },
    { id: 5, trackName: 'Kesariya', artistName: 'Arijit Singh', duration: 262, syncedLyrics: SYNCED },
    { id: 6, trackName: 'Tum Hi Ho', artistName: 'Arijit Singh', duration: 262, syncedLyrics: '[00:01.00]too short' },
  ];
  const lib = new LrcLib({ baseUrl: 'https://lrc.test/', fetch: fakeLrcFetch(records, seen) });
  const found = await lib.find('Tum Hi Ho', 'Arijit Singh, Mithoon', 262_000);
  assert.deepEqual(
    found.map((c) => c.id),
    [2, 1],
  );
  assert.equal(found[0].durationMs, 262_000);
  assert.equal(seen[0].url.origin + seen[0].url.pathname, 'https://lrc.test/api/search');
  assert.equal(seen[0].url.searchParams.get('track_name'), 'Tum Hi Ho');
  assert.equal(seen[0].url.searchParams.get('artist_name'), 'Arijit Singh');
  assert.ok(seen.every((s) => s.ua === LRCLIB_USER_AGENT));
});

test('LrcLib: nothing found is empty; LRCLIB down is an error', async () => {
  assert.deepEqual(await new LrcLib({ fetch: fakeLrcFetch([]) }).find('Nope', 'Unknown artist', 200_000), []);
  const down = new LrcLib({ fetch: fakeLrcFetch(() => new Response('oops', { status: 503 })) });
  await assert.rejects(down.find('Tum Hi Ho', 'Arijit Singh', 200_000), /Could not reach LRCLIB/);
});

test('plainLines drops blanks, section headers and trailing dots', () => {
  assert.deepEqual(plainLines('[Verse 1]\nShy mora saiyaan...\n\n♪\n[Chorus] Aaja re…\r\n(x2)\n...'), ['Shy mora saiyaan', 'Aaja re', '(x2)']);
});

test('LrcLib.findPlain: untimed words, each text once, best fit first', async () => {
  const words = 'one\ntwo\nthree\nfour';
  const records = [
    { id: 1, trackName: 'Shy Mora Saiyaan', artistName: 'Someone', duration: 100, plainLyrics: words },
    { id: 2, trackName: 'Shy Mora Saiyaan', artistName: 'Monali Thakur, Meet Bros.', duration: 250, plainLyrics: `${words}\n` },
    { id: 3, trackName: 'Shy Mora Saiyaan', artistName: 'Other', duration: 250, plainLyrics: `${words}\nfive` },
    { id: 4, trackName: 'Shy Mora Saiyaan', artistName: 'Other', duration: 250, plainLyrics: 'too\nshort' },
    { id: 5, trackName: 'Kesariya', artistName: 'Other', duration: 250, plainLyrics: words },
    { id: 6, trackName: 'Shy Mora Saiyaan', artistName: 'Other', duration: 250, plainLyrics: null },
  ];
  const lib = new LrcLib({ fetch: fakeLrcFetch(records) });
  const found = await lib.findPlain('Shy Mora Saiyaan', 'Monali Thakur', 277_000);
  assert.deepEqual(found.map((c) => [c.id, c.lines.length]), [[2, 4], [3, 5]]);
  assert.deepEqual(await lib.find('Shy Mora Saiyaan', 'Monali Thakur', 277_000), []);
});

test('aligned lines become entries: gaps after lines that end early, lines with nothing to match dropped', () => {
  const line = (startMs: number, endMs: number, score = 0.6) => ({ startMs, endMs, score });
  assert.deepEqual(
    entriesFromAlignment(['a', 'b', '♪', 'faint', 'c'], { score: 0.6, lines: [line(1000, 3000), line(4000, 6000), null, line(7000, 7100, 0), line(30_000, 32_000)] }),
    [
      { startMs: 1000, text: 'a' },
      { startMs: 4000, text: 'b' },
      { startMs: 7000, text: 'faint' },
      { startMs: 9600, text: '' },
      { startMs: 30_000, text: 'c' },
      { startMs: 34_500, text: '' },
    ],
  );
});

test('aligned word times are kept only when there is one per word, in order, inside the line', () => {
  const line = { startMs: 1000, endMs: 3000, score: 0.6 };
  const w = (a: number, b: number) => ({ startMs: a, endMs: b });
  const good = [w(1000, 1500), w(1500, 1500), w(1600, 2900)];
  // "-" is a word to the client too (it splits on spaces), so it has its own (empty) time.
  assert.deepEqual(checkedWords('tum - ho', { ...line, words: good }), good);
  assert.equal(checkedWords('tum ho', { ...line, words: good }), undefined, 'count mismatch');
  assert.equal(checkedWords('tum  hi   ho', { ...line, words: [w(1000, 1200), w(1100, 1300), w(1400, 1500)] }), undefined, 'overlapping');
  assert.equal(checkedWords('tum hi ho', { ...line, words: [w(900, 1200), w(1200, 1300), w(1400, 1500)] }), undefined, 'before the line');
  assert.equal(checkedWords('tum hi ho', { ...line, words: [w(1000, 1200), w(1200, 1300), w(1400, 3100)] }), undefined, 'after the line');
  assert.equal(checkedWords('tum hi ho', line), undefined);
  assert.equal(checkedWords('tum - ho', { ...line, score: 0.05, words: good }), undefined, 'a line barely heard');
  const entries = entriesFromAlignment(['tum - ho', 'tum ho'], { score: 0.6, lines: [{ ...line, words: good }, { startMs: 3500, endMs: 5000, score: 0.6, words: good }] });
  assert.deepEqual(entries[0], { startMs: 1000, text: 'tum - ho', words: good });
  assert.deepEqual(entries[1], { startMs: 3500, text: 'tum ho' });
});

test('judgeAlignment trusts an alignment only when it fits the vocal', () => {
  const track = new PitchTrack(f0Of(60_000, [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ startMs: 5000 + i * 5000, endMs: 8500 + i * 5000, midi: 60 }))));
  const voiced = (a: number, b: number) => track.voicedFraction(a, b);
  const texts = Array.from({ length: 8 }, (_, i) => `line number ${i}`);
  const at = (starts: number[], score = 0.7, len = 3300): AlignResult => ({ score, lines: starts.map((s) => ({ startMs: s, endMs: s + len, score })) });
  const starts = texts.map((_, i) => 5000 + i * 5000);
  assert.deepEqual(judgeAlignment(texts, at(starts), voiced, 60_000), {
    ok: true,
    reason: '',
    stats: { score: 0.7, lines: 8, weak: 0, crammed: 0, silent: 0, backwards: 0, uncovered: 0, firstMs: 5000, lastMs: 43_300 },
  });
  const reason = (r: AlignResult, ms = 60_000) => judgeAlignment(texts, r, voiced, ms).reason;
  assert.match(reason(at(starts, 0.35)), /median score 0.35 < 0.4/);
  assert.match(reason(at(starts, 0.7, 200)), /8\/8 lines crammed/);
  assert.match(reason({ score: 0.7, lines: starts.map((s, i) => ({ startMs: s, endMs: s + 3300, score: i < 3 ? 0.05 : 0.7 })) }), /3\/8 lines barely heard/);
  assert.match(reason(at([...starts.slice(0, 7), 10_000])), /1 lines out of order/);
  // Half the song: the other half of the singing has no line.
  assert.match(reason(at(texts.map((_, i) => 25_000 + i * 2300), 0.7, 2000)), /4\d% of the singing is away from every line/);
  assert.match(reason(at(starts), 40_000), /outside the 40000 ms song/);
  assert.match(reason({ score: 0.7, lines: texts.map(() => null) }), /no line was placed/);
});

// ---------- timing and sections ----------

test('line ends stop at the next line, the 12 s cap, or where the singing stops', () => {
  const track = new PitchTrack(f0Of(60_000, [
    { startMs: 1000, endMs: 3000, midi: 60 },
    { startMs: 4000, endMs: 6000, midi: 62 },
    { startMs: 30_000, endMs: 50_000, midi: 64 },
  ]));
  const lines = timeLines(
    [
      { startMs: 1000, text: 'a' },
      { startMs: 4000, text: 'b' },
      { startMs: 30_000, text: 'c' },
      { startMs: 59_800, text: 'too late' },
    ],
    track,
    60_000,
  );
  assert.deepEqual(lines, [
    { text: 'a', startMs: 1000, endMs: 3250 },
    { text: 'b', startMs: 4000, endMs: 6250 },
    { text: 'c', startMs: 30_000, endMs: 42_000 },
  ]);
});

test('word times stay with their line, cut to its end; shifted with it; dropped when they no longer fit', () => {
  const track = new PitchTrack(f0Of(60_000, [
    { startMs: 1000, endMs: 3000, midi: 60 },
    { startMs: 4000, endMs: 9000, midi: 62 },
  ]));
  const w = (a: number, b: number) => ({ startMs: a, endMs: b });
  const lines = timeLines(
    [
      { startMs: 1000, text: 'tum hi', words: [w(1000, 1400), w(1500, 2000)] },
      // The line is cut where the next starts: the last word is cut with it, and held to the end.
      { startMs: 4000, text: 'ab tum hi', words: [w(4000, 4500), w(4600, 5000), w(5100, 7000)] },
      { startMs: 6000, text: 'ho', words: [w(6000, 6500)] },
      // The singing stops at 9 s: a word that starts after that is not in the line any more.
      { startMs: 8000, text: 'ab ho', words: [w(8000, 8500), w(9900, 10_000)] },
    ],
    track,
    60_000,
  );
  assert.deepEqual(lines, [
    { text: 'tum hi', startMs: 1000, endMs: 3250, words: [w(1000, 1400), w(1500, 3250)] },
    { text: 'ab tum hi', startMs: 4000, endMs: 6000, words: [w(4000, 4500), w(4600, 5000), w(5100, 6000)] },
    { text: 'ho', startMs: 6000, endMs: 8000, words: [w(6000, 8000)] },
    { text: 'ab ho', startMs: 8000, endMs: 9250 },
  ]);
  // Shifted LRC times shift the words too.
  assert.deepEqual(timeLines([{ startMs: 500, text: 'tum hi', words: [w(500, 900), w(1000, 1500)] }], track, 60_000, 500)[0].words, [w(1000, 1400), w(1500, 9250)]);
  // Lines analysed into the song keep their words.
  const f0 = f0Of(40_000, [5000, 9000, 13_000, 17_000].map((s) => ({ startMs: s, endMs: s + 3000, midi: 60 })));
  const a = analyseCatalogSong({
    songId: 's',
    candidates: [[5000, 9000, 13_000, 17_000].map((s) => ({ startMs: s, text: 'tum hi', words: [w(s, s + 1000), w(s + 1000, s + 2000)] }))],
    f0,
    durationMs: 40_000,
    aligned: true,
  });
  assert.deepEqual(a.lines[1].words, [w(9000, 10_000), w(10_000, 12_250)]);
});

test('bestOffset finds the shift of a video with a longer intro', () => {
  const starts = [10_000, 16_000, 22_000, 28_000, 34_000, 40_000];
  const track = new PitchTrack(f0Of(60_000, starts.map((s) => ({ startMs: s + 3000, endMs: s + 7000, midi: 60 }))));
  const { offsetMs } = bestOffset(starts.map((s) => ({ startMs: s, text: 'x' })), track);
  assert.ok(Math.abs(offsetMs - 3000) <= 100, `offset ${offsetMs}`);
  assert.equal(bestOffset(starts.map((s) => ({ startMs: s + 3000, text: 'x' })), track).offsetMs, 0);
});

test('repeated lines are chorus; a lone first / last line set apart is intro / outro', () => {
  const t = (text: string, startMs: number): TimedText => ({ text, startMs, endMs: startMs + 3000 });
  assert.deepEqual(
    assignSections([t('aalap', 0), t('verse one', 20_000), t('Tum hi ho', 24_000), t('verse two', 28_000), t('tum hi ho!', 32_000), t('the end', 50_000)]),
    ['intro', 'verse', 'chorus', 'verse', 'chorus', 'outro'],
  );
});

// ---------- parts ----------

const MALE = 55; // G3, ~196 Hz
const FEMALE = 69; // A4, 440 Hz
const lineAt = (i: number): TimedText => ({ text: `line ${i}`, startMs: 1000 + i * 3000, endMs: 1000 + i * 3000 + 2500 });

function partsTrack(pitches: (number | 'both')[]) {
  return new PitchTrack(
    f0Of(
      1000 + pitches.length * 3000,
      pitches.map((p, i) => {
        const l = lineAt(i);
        return { startMs: l.startMs, endMs: l.endMs, midi: p === 'both' ? (t: number) => (t < l.startMs + 1250 ? MALE : FEMALE) : (t: number) => p + 0.3 * Math.sin(t / 50) };
      }),
    ),
  );
}

test('duet: low lines are male, high lines female, mixed lines both', () => {
  const pitches: (number | 'both')[] = [MALE, MALE, FEMALE, FEMALE, MALE, FEMALE, 'both', 'both'];
  const lines = pitches.map((_, i) => lineAt(i));
  const r = detectParts(lines, partsTrack(pitches));
  assert.equal(r.isDuet, true);
  assert.deepEqual(r.parts, ['male', 'male', 'female', 'female', 'male', 'female', 'both', 'both']);
  // Named singers of both genders: a smaller gap still counts as a duet.
  const close = [60, 60, 65, 65, 60, 65];
  const r2 = detectParts(close.map((_, i) => lineAt(i)), partsTrack(close), { genders: ['male', 'female'] });
  assert.equal(r2.isDuet, true);
  assert.deepEqual(r2.parts, ['male', 'male', 'female', 'female', 'male', 'female']);
  // Without names the same small gap is just a melody moving around.
  assert.equal(detectParts(close.map((_, i) => lineAt(i)), partsTrack(close)).isDuet, false);
});

test('solo songs: every line both, the singer from the pitch or the named singer', () => {
  const male = [57, 59, 60, 62, 59, 57];
  const female = [69, 71, 72, 74, 71, 69];
  const lines = male.map((_, i) => lineAt(i));
  const rm = detectParts(lines, partsTrack(male));
  assert.deepEqual(rm, { parts: lines.map(() => 'both'), isDuet: false, singer: 'male' });
  const rf = detectParts(lines, partsTrack(female));
  assert.deepEqual(rf, { parts: lines.map(() => 'both'), isDuet: false, singer: 'female' });
  // A high male singer (Arijit at ~E4) is still male when named.
  const high = [64, 66, 67, 69, 66, 64];
  assert.equal(detectParts(lines, partsTrack(high), { genders: ['male'] }).singer, 'male');
  // One named singer means solo, even if the pitch jumps around.
  const jumpy = [MALE, MALE, FEMALE, FEMALE, MALE, FEMALE];
  assert.equal(detectParts(lines, partsTrack(jumpy), { genders: ['female'] }).isDuet, false);
});

// ---------- notes, key, language, mood ----------

test('segmentNotes keeps stable runs, bridges consonant gaps, drops octave blips and slides', () => {
  const f0 = f0Of(3000, [
    { startMs: 0, endMs: 400, midi: (t) => 60 + 0.2 * Math.sin(t / 30) },
    // 30 ms unvoiced at 400..430 is bridged
    { startMs: 430, endMs: 600, midi: 60 },
    // an octave error of 150 ms
    { startMs: 600, endMs: 750, midi: 72 },
    { startMs: 750, endMs: 1100, midi: 60 },
    // 80 ms slide: too short to be a note
    { startMs: 1100, endMs: 1180, midi: 62.5 },
    { startMs: 1180, endMs: 1600, midi: 64 },
    { startMs: 2000, endMs: 2500, midi: 67 },
  ]);
  const notes = segmentNotes(new PitchTrack(f0), 0, 3000);
  assert.deepEqual(notes, [
    { midi: 60, startMs: 0, durMs: 1100 },
    { midi: 64, startMs: 1180, durMs: 420 },
    { midi: 67, startMs: 2000, durMs: 500 },
  ]);
  assert.deepEqual(segmentNotes(new PitchTrack(f0), 1900, 3000), [{ midi: 67, startMs: 2000, durMs: 500 }], 'only notes inside the window');
});

test('estimateKey finds major and minor keys from a melody', () => {
  const scale = (root: number, steps: number[]) => steps.map((s, i) => ({ midi: root + s, startMs: i * 500, durMs: s === 0 || s === 7 ? 900 : 400 }));
  assert.equal(estimateKey(scale(67, [0, 2, 4, 5, 7, 9, 11, 12, 7, 4, 0, 7, 0])), 'G major');
  assert.equal(estimateKey(scale(57, [0, 2, 3, 5, 7, 8, 10, 12, 7, 3, 0, 7, 0])), 'A minor');
  assert.equal(estimateKey([]), 'C major');
});

test('language and mood guesses from the lyrics', () => {
  assert.equal(guessLanguage(['Hum tere bin ab reh nahi sakte', 'Tere bina kya wajood mera', 'Tum hi ho, ab tum hi ho']), 'hindi');
  assert.equal(guessLanguage(['तुम ही हो', 'अब तुम ही हो']), 'hindi');
  assert.equal(guessLanguage(['I know you love me tonight', 'baby you are my heart']), 'english');
  assert.equal(guessLanguage(['Tenu menu kudiye ve', 'mainu tenu vich nal', 'sohneya ve tenu']), 'punjabi');
  assert.equal(guessMood(['dard hai', 'tanha hoon', 'aansu bin'], 90), 'sad');
  assert.equal(guessMood(['la la la'], 130), 'energetic');
  assert.equal(guessMood(['la la la'], 90), 'romantic');
});

test('analyseCatalogSong picks the lyrics that fit, and builds lines with notes', () => {
  const starts = [5000, 9000, 13_000, 17_000, 21_000, 25_000];
  const f0 = f0Of(40_000, starts.map((s, i) => ({ startMs: s, endMs: s + 3000, midi: (t: number) => (t < s + 1500 ? 60 + (i % 3) : 64) })));
  const good = starts.map((s, i) => ({ startMs: s, text: i % 2 ? 'Tum hi ho' : `verse ${i}` }));
  const bad = [5000, 6000, 7000, 8000, 9500, 10_500].map((s, i) => ({ startMs: s, text: `off ${i}` }));
  const a = analyseCatalogSong({ songId: 's1', candidates: [bad, good], f0, durationMs: 40_000, hint: { genders: ['male'] } });
  assert.equal(a.candidate, 1);
  assert.equal(a.lines.length, 6);
  assert.equal(a.lines[0].id, 's1-l0');
  assert.deepEqual(
    a.lines.map((l) => l.section),
    ['verse', 'chorus', 'verse', 'chorus', 'verse', 'chorus'],
  );
  assert.ok(a.lines.every((l) => l.part === 'both' && l.notes.length >= 2 && l.endMs > l.startMs));
  assert.equal(a.singer, 'male');
  assert.ok(a.bpm >= 40 && a.bpm <= 220);
  assert.throws(() => analyseCatalogSong({ songId: 's1', candidates: [good.slice(0, 2)], f0, durationMs: 40_000 }), /too short/);
});
