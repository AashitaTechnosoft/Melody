// Catalog audio from more than one place: JioSaavn matching and download, the retrying fallback
// chain, video lookups that survive YouTube's bot check, and yt-dlp's second try as other clients.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JioSaavn, bitrateUrls, decryptMediaUrl, pickSong, queriesFor, songFromResult } from '../src/catalog/saavn.ts';
import type { SaavnSong, WantedSong } from '../src/catalog/saavn.ts';
import { FallbackAudio, FallbackInfo, isPassing, withRetries } from '../src/catalog/fallback.ts';
import type { AudioSource } from '../src/catalog/fallback.ts';
import { YtDlp } from '../src/catalog/youtube.ts';
import type { RunResult } from '../src/catalog/process.ts';

// Real search answers from JioSaavn (5 Dec 2026), trimmed to the fields used.
const KESARIYA = [
  { id: 'rjkrTnma', title: 'Kesariya', type: 'song', more_info: { album: 'Brahmastra', duration: '268', encrypted_media_url: 'ID2ieOjCrwfgWvL5sXl4B1ImC5QfbsDyryhkSYK5IH2E7FCO52VR6yhNbcEbes5iCcja4+W8xhE0SwtCJToN4Bw7tS9a8Gtq', '320kbps': 'true', artistMap: { primary_artists: [{ name: 'Pritam' }, { name: 'Arijit Singh' }, { name: 'Amitabh Bhattacharya' }] } } },
  { id: '7I9urT8B', title: 'Kesariya (Lofi Flip)', type: 'song', more_info: { album: 'Kesariya (Lofi Flip)', duration: '240', encrypted_media_url: 'ID2ieOjCrwfgWvL5sXl4B1ImC5QfbsDydF2lcCDz9KQXyHYbklXuM0sRfiHHs1HCJdCh1OQXREaTzdYcN8dAchw7tS9a8Gtq', '320kbps': 'true', artistMap: { primary_artists: [{ name: 'VIBIE' }, { name: 'Arijit Singh' }, { name: 'Pritam' }, { name: 'Bollywood Lofi' }] } } },
  { id: 'p-IVNEqy', title: 'Kesariya (Dance Mix)', type: 'song', more_info: { album: 'Brahmastra', duration: '197', encrypted_media_url: 'ID2ieOjCrwfgWvL5sXl4B1ImC5QfbsDylKO0VMdSpKhlJ/6SgDhIyE/bRzwgQmqw8B/tNELez4chFke3d16/ohw7tS9a8Gtq', '320kbps': 'true', artistMap: { primary_artists: [{ name: 'Pritam' }, { name: 'Shashwat Singh' }, { name: 'Antara Mitra' }, { name: 'Arijit Singh' }] } } },
  { id: 't7RHHpF5', title: 'Kesariya (Remix) (From &quot;Brahmastra&quot;)', type: 'song', more_info: { album: 'Kesariya (Remix) (From &quot;Brahmastra&quot;)', duration: '228', encrypted_media_url: 'ID2ieOjCrwfgWvL5sXl4B1ImC5QfbsDy74nm37TdiLgyyQGtr5uSaRHggn+Vt7JLL8CkngRfkywRv+fjNhNGAxw7tS9a8Gtq', '320kbps': 'true', artistMap: { primary_artists: [{ name: 'Pritam' }, { name: 'Arijit Singh' }, { name: 'Dj Chetas' }] } } },
];
const KHAIRIYAT = [
  { id: 'cEJfJJTy', title: 'Khairiyat (From &quot;Chhichhore&quot;)', type: 'song', more_info: { album: 'World Music Day - Best Of Bollywood Hits', duration: '280', encrypted_media_url: 'x', '320kbps': 'true', artistMap: { primary_artists: [{ name: 'Amitabh Bhattacharya' }, { name: 'Pritam' }, { name: 'Arijit Singh' }] } } },
  { id: 'OhnxgY6_', title: 'Khairiyat', type: 'song', more_info: { album: 'Chhichhore', duration: '280', encrypted_media_url: 'x', '320kbps': 'true', artistMap: { primary_artists: [{ name: 'Pritam' }, { name: 'Arijit Singh' }] } } },
  { id: 'Bk-xQdbV', title: 'Khairiyat (Bonus Track)', type: 'song', more_info: { album: 'Chhichhore', duration: '270', encrypted_media_url: 'x', '320kbps': 'true', artistMap: { primary_artists: [{ name: 'Pritam' }, { name: 'Arijit Singh' }] } } },
  { id: 'CUyOt2--', title: 'Khairiyat', type: 'song', more_info: { album: 'Gadar 2', duration: '231', encrypted_media_url: 'x', '320kbps': 'true', artistMap: { primary_artists: [{ name: 'Mithoon' }, { name: 'Arijit Singh' }] } } },
];
const songs = (raw: unknown[]) => raw.map((r) => songFromResult(r as never)).filter((s): s is SaavnSong => !!s);

const KESARIYA_WANT: WantedSong = {
  title: 'Kesariya',
  artist: 'Arijit Singh',
  originalTitle: 'Kesariya - Brahmāstra | Ranbir Kapoor, Alia Bhatt | Pritam | Arijit Singh | Amitabh Bhattacharya| 4K',
  durationMs: 173_000, // the video is a cut of the 268 s song
};

test('decryptMediaUrl reads JioSaavn media links (DES as triple DES) and bitrateUrls asks for 320 first', () => {
  const url = decryptMediaUrl(KESARIYA[0].more_info.encrypted_media_url);
  assert.equal(url, 'https://aac.saavncdn.com/871/c2febd353f3a076a406fa37510f31f9f_96.mp4');
  assert.deepEqual(bitrateUrls(url, true), [
    'https://aac.saavncdn.com/871/c2febd353f3a076a406fa37510f31f9f_320.mp4',
    'https://aac.saavncdn.com/871/c2febd353f3a076a406fa37510f31f9f_160.mp4',
    'https://aac.saavncdn.com/871/c2febd353f3a076a406fa37510f31f9f_96.mp4',
  ]);
  assert.equal(bitrateUrls(url, false)[0], 'https://aac.saavncdn.com/871/c2febd353f3a076a406fa37510f31f9f_160.mp4');
});

test('songFromResult unescapes titles and collects the artists', () => {
  const s = songFromResult(KESARIYA[3] as never)!;
  assert.equal(s.title, 'Kesariya (Remix) (From "Brahmastra")');
  assert.deepEqual(s.artists, ['Pritam', 'Arijit Singh', 'Dj Chetas']);
  assert.equal(s.durationMs, 228_000);
  assert.equal(s.has320, true);
  assert.equal(songFromResult({ id: 'a', title: 'Album', type: 'album', more_info: { encrypted_media_url: 'x' } }), undefined);
});

test('pickSong takes the film version, not the lofi, dance mix or remix, even when the video is shorter', () => {
  assert.equal(pickSong(KESARIYA_WANT, songs(KESARIYA))?.id, 'rjkrTnma');
  // Without the film version only other takes are left: none of them is the song.
  assert.equal(pickSong(KESARIYA_WANT, songs(KESARIYA.slice(1))), undefined);
  // A video that is the lofi version gets the lofi version.
  assert.equal(pickSong({ ...KESARIYA_WANT, originalTitle: 'Kesariya (Lofi Flip) | VIBIE | Arijit Singh' }, songs(KESARIYA))?.id, '7I9urT8B');
});

test('pickSong tells two songs of the same name apart by film and credits', () => {
  const chhichhore: WantedSong = {
    title: 'Khairiyat',
    artist: 'Arijit Singh',
    originalTitle: 'Full Song: KHAIRIYAT (BONUS TRACK) | CHHICHHORE | Sushant, Shraddha | Pritam, Amitabh B|Arijit Singh',
    durationMs: 239_000, // closer to Gadar 2's 231 s than to the 270 s bonus track
  };
  assert.equal(pickSong(chhichhore, songs(KHAIRIYAT))?.id, 'Bk-xQdbV');
  const gadar: WantedSong = { title: 'Khairiyat', artist: 'Arijit Singh', originalTitle: 'Khairiyat | Gadar 2 | Mithoon | Arijit Singh', durationMs: 232_000 };
  assert.equal(pickSong(gadar, songs(KHAIRIYAT))?.id, 'CUyOt2--');
});

test('pickSong refuses other songs: wrong singer, unrelated title, unknown singer without an exact title', () => {
  const s = songs(KESARIYA);
  assert.equal(pickSong({ title: 'Kesariya', artist: 'Lata Mangeshkar', originalTitle: 'Kesariya Balam | Lata Mangeshkar' }, s), undefined);
  assert.equal(pickSong({ title: 'Tum Hi Ho', artist: 'Arijit Singh' }, s), undefined);
  assert.equal(pickSong({ title: 'Kesar', artist: 'Unknown artist' }, s), undefined);
  assert.equal(pickSong({ title: 'Kesariyaa', artist: 'Unknown artist' }, s)?.id, 'rjkrTnma');
  assert.equal(pickSong({ title: 'Kesariya', artist: 'Unknown artist' }, s)?.id, 'rjkrTnma');
  assert.deepEqual(queriesFor({ title: 'Kesariya', artist: 'Arijit Singh, Pritam' }), ['Kesariya Arijit Singh', 'Kesariya']);
});

/** A fetch that answers JioSaavn's API from `search`, and audio URLs from `files` (status or bytes). */
function fakeSaavnFetch(search: Record<string, unknown[]>, files: Record<string, number | Uint8Array>, calls: string[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(url.pathname === '/api.php' ? `${url.searchParams.get('__call')}:${url.searchParams.get('q') ?? url.searchParams.get('bitrate')}` : url.href);
    if (url.pathname === '/api.php') {
      if (url.searchParams.get('__call') === 'search.getResults') return Response.json({ results: search[url.searchParams.get('q') ?? ''] ?? [] });
      return Response.json({ auth_url: `https://web.saavncdn.com/signed_${url.searchParams.get('bitrate')}.mp4?Signature=s` });
    }
    const f = files[url.href.replace(/\?.*$/, '')];
    if (f === undefined) return new Response('no', { status: 404 });
    if (typeof f === 'number') return new Response('denied', { status: f, headers: { 'content-type': 'text/html' } });
    return new Response(f as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'audio/mp4', 'content-length': String(f.length) } });
  }) as typeof fetch;
}

const AUDIO = new Uint8Array(200_000).fill(7);
const BASE_URL = 'https://aac.saavncdn.com/871/c2febd353f3a076a406fa37510f31f9f';

test('JioSaavn.downloadAudio finds the song and falls back from a refused 320 kbps file to 160', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'saavn-test-'));
  try {
    const calls: string[] = [];
    const saavn = new JioSaavn({ fetch: fakeSaavnFetch({ 'Kesariya Arijit Singh': KESARIYA }, { [`${BASE_URL}_320.mp4`]: 403, [`${BASE_URL}_160.mp4`]: AUDIO }, calls) });
    const progress: number[] = [];
    const file = await saavn.downloadAudio(KESARIYA_WANT, dir, (f) => progress.push(f));
    assert.equal(file, join(dir, 'source.m4a'));
    assert.equal((await readFile(file)).length, AUDIO.length);
    assert.equal(progress.at(-1), 1);
    assert.deepEqual(calls, ['search.getResults:Kesariya Arijit Singh', `${BASE_URL}_320.mp4`, `${BASE_URL}_160.mp4`]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('JioSaavn.downloadAudio uses the signed link when every plain file is refused, and says when the song is missing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'saavn-test-'));
  try {
    const saavn = new JioSaavn({ fetch: fakeSaavnFetch({ Kesariya: KESARIYA }, { 'https://web.saavncdn.com/signed_320.mp4': AUDIO }) });
    const file = await saavn.downloadAudio({ title: 'Kesariya', artist: 'Unknown artist' }, dir);
    assert.equal((await readFile(file)).length, AUDIO.length);
    await assert.rejects(saavn.downloadAudio({ title: 'Tum Hi Ho', artist: 'Arijit Singh' }, dir), (err: Error & { permanent?: boolean }) => {
      assert.match(err.message, /not on JioSaavn/);
      assert.equal(err.permanent, true);
      return true;
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('isPassing: dropped connections are tried again; timeouts, bot checks and missing songs are not', () => {
  for (const m of ['fetch failed', 'read ECONNRESET', 'YouTube download failed (HTTP 503).', 'JioSaavn search returned something unreadable.']) assert.ok(isPassing(new Error(m)), m);
  // Timeouts move on to the next source rather than wait as long again.
  for (const m of ['Downloading the song took too long.', 'The operation was aborted due to timeout', "ERROR: [youtube] x: Sign in to confirm you're not a bot.", "ERROR: [youtube] x: Sign in to confirm you're human.", 'Video unavailable', '"Tum Hi Ho" is not on JioSaavn.', 'something odd']) assert.ok(!isPassing(new Error(m)), m);
});

test('withRetries tries passing failures again, up to the limit', async () => {
  const waits: number[] = [];
  let n = 0;
  const got = await withRetries(
    async () => {
      if (++n < 3) throw new Error('fetch failed');
      return 'ok';
    },
    { sleep: async (ms) => void waits.push(ms) },
  );
  assert.equal(got, 'ok');
  assert.deepEqual(waits, [2000, 6000]);
  n = 0;
  await assert.rejects(withRetries(async () => (++n, Promise.reject(new Error('Video unavailable'))), { sleep: async () => {} }), /unavailable/);
  assert.equal(n, 1);
});

test('FallbackAudio moves past a blocked YouTube and a flaky one to JioSaavn, each try in its own folder', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fallback-test-'));
  try {
    const tried: string[] = [];
    const folders = new Set<string>();
    const source = (name: string, fail: (n: number) => Error | undefined): AudioSource => {
      let n = 0;
      return {
        name,
        download: async (_s, own) => {
          tried.push(name);
          folders.add(own);
          assert.ok(own.startsWith(dir));
          const err = fail(n++);
          if (err) throw err;
          return join(own, 'source.m4a');
        },
      };
    };
    const logs: string[] = [];
    const chain = new FallbackAudio(
      [
        source('YouTube (GPU box)', () => new Error("Could not download the song: ERROR: [youtube] x: Sign in to confirm you're not a bot.")),
        source('YouTube', () => new Error('Could not download the song: fetch failed')),
        source('JioSaavn', (n) => (n === 0 ? new Error('fetch failed') : undefined)),
      ],
      { sleep: async () => {}, log: (m) => logs.push(m) },
    );
    const file = await chain.downloadAudio({ videoId: 'BddP6PYo2gs', ...KESARIYA_WANT }, dir);
    assert.match(file, /JioSaavn-1-/);
    assert.deepEqual(tried, ['YouTube (GPU box)', 'YouTube', 'YouTube', 'YouTube', 'JioSaavn', 'JioSaavn']);
    assert.equal(folders.size, tried.length);
    assert.match(logs.at(-1)!, /got the audio from JioSaavn after YouTube \(GPU box\): blocked; YouTube: fetch failed/);

    const none = new FallbackAudio([source('YouTube', () => new Error('Video unavailable')), source('JioSaavn', () => new Error('"Kesariya" is not on JioSaavn.'))], { sleep: async () => {}, log: () => {} });
    await assert.rejects(none.downloadAudio({ videoId: 'BddP6PYo2gs', ...KESARIYA_WANT }, dir), /Could not download the song right now \(YouTube: video unavailable; JioSaavn: not found\)\. Try again in a few minutes\./);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('FallbackInfo looks the video up by search when YouTube blocks the page, and reports a missing video at once', async () => {
  const blocked = { name: 'GPU box', info: async () => Promise.reject(new Error("Looking up the video failed: ERROR: Sign in to confirm you're not a bot")) };
  const search = { name: 'search', info: async (id: string) => ({ id, title: 'Kesariya - Brahmāstra', duration: 173 }) };
  const lookups = new FallbackInfo([blocked, search], { sleep: async () => {} });
  assert.deepEqual(await lookups.info('BddP6PYo2gs'), { id: 'BddP6PYo2gs', title: 'Kesariya - Brahmāstra', duration: 173 });
  let searched = 0;
  const gone = new FallbackInfo([{ name: 'here', info: async () => Promise.reject(new Error('ERROR: Video unavailable')) }, { name: 'search', info: async () => (searched++, { title: 'x' }) }]);
  await assert.rejects(gone.info('BddP6PYo2gs'), /unavailable/);
  assert.equal(searched, 0);
});

/** A yt-dlp runner that answers from `answer(args)`. */
function fakeRunner(answer: (args: string[]) => Partial<RunResult>, calls: string[][]) {
  return async (_cmd: string, args: string[]) => {
    calls.push(args);
    return { code: 0, stdout: '', stderr: '', timedOut: false, ...answer(args) };
  };
}

test('YtDlp.downloadAudio asks again as other player clients after a bot check', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ytdlp-test-'));
  try {
    const calls: string[][] = [];
    const yt = new YtDlp({
      runner: fakeRunner((args) => {
        if (!args.includes('--extractor-args')) return { code: 1, stderr: "ERROR: [youtube] x: Sign in to confirm you're not a bot." };
        return { code: 0 };
      }, calls),
    });
    await assert.rejects(yt.downloadAudio('BddP6PYo2gs', dir), /wrote no audio file/); // the fake writes nothing
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].slice(0, 2), ['--extractor-args', 'youtube:player_client=tv,android_vr,web_safari,mweb']);

    // Other failures are not retried as other clients.
    calls.length = 0;
    const gone = new YtDlp({ runner: fakeRunner(() => ({ code: 1, stderr: 'ERROR: Video unavailable' }), calls) });
    await assert.rejects(gone.downloadAudio('BddP6PYo2gs', dir), /Video unavailable/);
    assert.equal(calls.length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('YtDlp.infoBySearch finds the video among search results by its id', async () => {
  const calls: string[][] = [];
  const yt = new YtDlp({
    runner: fakeRunner(() => ({ stdout: JSON.stringify({ entries: [{ id: 'brnIlxX_XKs', title: 'Kesariya cover' }, { id: 'BddP6PYo2gs', title: 'Kesariya - Brahmāstra', duration: 173 }] }) }), calls),
  });
  assert.deepEqual(await yt.infoBySearch('BddP6PYo2gs'), { id: 'BddP6PYo2gs', title: 'Kesariya - Brahmāstra', duration: 173 });
  assert.equal(calls[0].at(-1), 'ytsearch10:"BddP6PYo2gs"');
});

test('YtDlp.infoBySearch searches by the oEmbed title when the id finds nothing', async () => {
  const calls: string[][] = [];
  const oembed = (async (url: string | URL | Request) => {
    if (String(url).includes('C9OmyNRyz4E')) return Response.json({ title: '295 (MUSIC VIDEO) SIDHU MOOSE WALA', author_name: 'Sidhu Moose Wala' });
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;
  const yt = new YtDlp({
    fetch: oembed,
    runner: fakeRunner((args) => {
      const q = args.at(-1)!;
      const entries = q.includes('SIDHU') ? [{ id: 'n_FCrCQ6-bA', title: '295 (Official Audio)' }, { id: 'C9OmyNRyz4E', title: '295 (MUSIC VIDEO) SIDHU MOOSE WALA', duration: 357 }] : [];
      return { stdout: JSON.stringify({ entries }) };
    }, calls),
  });
  assert.deepEqual(await yt.infoBySearch('C9OmyNRyz4E'), { id: 'C9OmyNRyz4E', title: '295 (MUSIC VIDEO) SIDHU MOOSE WALA', duration: 357 });
  assert.deepEqual(calls.map((c) => c.at(-1)), ['ytsearch10:"C9OmyNRyz4E"', 'ytsearch10:295 (MUSIC VIDEO) SIDHU MOOSE WALA']);
  await assert.rejects(yt.infoBySearch('aaaaaaaaaaa'), /unavailable/);
});

test('pickSong finds an old song listed by its short name, by the right singer, not the cover or the jhankar mix', () => {
  const raw = (title: string, album: string, duration: string, names: string[]) => ({
    id: `${album}-${title}`.slice(0, 20),
    title,
    type: 'song',
    more_info: { album, duration, encrypted_media_url: 'x', '320kbps': 'true', artistMap: { primary_artists: names.map((name) => ({ name })) } },
  });
  const found = songs([
    raw('Lag Ja Gale', 'Hits Of Sanam', '240', ['Sanam']),
    raw('Lag Ja Gale Se Phir - Jhankar Beats', 'Just Romance - Lata Jhankar Hits', '238', ['Lata Mangeshkar', 'Hero And king Of Jhankar Studio']),
    raw('Lag Ja Gale Se Phir', 'Woh Kaun Thi', '257', ['Lata Mangeshkar']),
  ]);
  const want: WantedSong = {
    title: 'Lag Ja Gale Ki Phir Ye Haseen Raat Ho Na Ho',
    artist: 'Lata Mangeshkar',
    originalTitle: 'Lag Ja Gale Ki Phir Ye Haseen Raat Ho Na Ho | Lata Mangeshkar | Woh Kaun Thi',
    durationMs: 250_000,
  };
  assert.equal(pickSong(want, found)?.title, 'Lag Ja Gale Se Phir');
  assert.deepEqual(queriesFor(want), [
    'Lag Ja Gale Ki Phir Ye Haseen Raat Ho Na Ho Lata Mangeshkar',
    'Lag Ja Gale Ki Phir Ye Haseen Raat Ho Na Ho',
    'Lag Ja Gale Lata Mangeshkar',
    'Lag Ja Gale',
    'Woh Kaun Thi Lata Mangeshkar',
    'Woh Kaun Thi',
  ]);
});

const rawSong = (id: string, title: string, album: string, duration: string, names: string[]) => ({
  id,
  title,
  type: 'song',
  more_info: { album, duration, encrypted_media_url: 'x', '320kbps': 'true', artistMap: { primary_artists: names.map((name) => ({ name })) } },
});

test('pickSong does not take a song named after the singer for one whose title has the singer in it', () => {
  const found = songs([rawSong('rap', 'Sidhu Moose Wala ( Rap Song )', 'Sidhu Moose Wala ( Rap Song )', '178', ['K King', 'Sidhu Moose Wala']), rawSong('295', '295', 'Moosetape', '273', ['Sidhu Moose Wala'])]);
  const want: WantedSong = { title: '295 Sidhu Moose Wala', artist: 'Sidhu Moose Wala', originalTitle: '295 (MUSIC VIDEO) SIDHU MOOSE WALA', durationMs: 357_000 };
  assert.equal(pickSong(want, found)?.id, '295');
  assert.equal(pickSong(want, found.slice(0, 1)), undefined);
});

test('pickSong reads a title in Hindi script and finds the song by the part of the title that names it', () => {
  const found = songs([
    rawSong('bm', 'Blackmail', 'Blackmail', '200', ['Some Band']),
    rawSong('ppd', 'Pal Pal Dil Ke Paas (From &quot;Blackmail&quot;)', 'Best of Kishore Da', '327', ['Kishore Kumar']),
    rawSong('arijit', 'Pal Pal Dil Ke Paas - Title Track', 'Pal Pal Dil Ke Paas', '240', ['Arijit Singh', 'Parampara Tandon']),
  ]);
  const want: WantedSong = { title: 'ब्लैकमेल', artist: 'Shemaroo', originalTitle: 'ब्लैकमेल - पल पल दिल के पास तुम रहती हो - किशोर कुमार', durationMs: 315_000 };
  assert.equal(pickSong(want, found)?.id, 'ppd');
  assert.ok(queriesFor(want).includes('पल पल दिल के पास तुम रहती हो Shemaroo'));
  // Hindi script against JioSaavn's romanised title, nothing else to go on.
  assert.equal(pickSong({ title: 'तुम ही हो', artist: 'Unknown artist' }, songs([rawSong('thh', 'Tum Hi Ho', 'Aashiqui 2', '262', ['Mithoon', 'Arijit Singh'])]))?.id, 'thh');
});

test('pickSong finds "Shape of You" from "Ed Sheeran - Shape of You (Lyrics)"', () => {
  const found = songs([rawSong('soy', 'Shape of You', '÷ (Deluxe)', '233', ['Ed Sheeran']), rawSong('ed', 'Ed Sheeran Medley', 'Covers', '240', ['Someone'])]);
  const want: WantedSong = { title: 'Ed Sheeran', artist: '7clouds', originalTitle: 'Ed Sheeran - Shape of You (Lyrics)', durationMs: 232_000 };
  assert.equal(pickSong(want, found)?.id, 'soy');
});

test('pickSong finds a one-word song name at the start of a longer title, with the singer to back it', () => {
  const found = songs([rawSong('lover', 'Lover', 'MoonChild Era', '188', ['Diljit Dosanjh']), rawSong('other', 'Lover', 'Lover', '200', ['Taylor Swift'])]);
  const want: WantedSong = { title: 'LOVER Intense', artist: 'Diljit Dosanjh', originalTitle: 'Diljit Dosanjh: LOVER (Official Music Video) Intense | Raj Ranjodh | MoonChild Era', durationMs: 188_000 };
  assert.equal(pickSong(want, found)?.id, 'lover');
  assert.equal(pickSong({ ...want, artist: 'Unknown artist', originalTitle: 'LOVER Intense' }, found), undefined);
});

test('pickSong takes the song, not the film\'s title track, when the video names both', () => {
  const found = songs([
    rawSong('tzh', 'Tiger Zinda Hai', 'Tiger Zinda Hai', '157', ['The King', 'Vishal & Shekhar', 'Salman Khan', 'Katrina Kaif']),
    rawSong('ddg', 'Dil Diyan Gallan', 'Tiger Zinda Hai', '260', ['Atif Aslam', 'Vishal & Shekhar']),
  ]);
  const want: WantedSong = {
    title: 'Dil Diyan Gallan',
    artist: 'Atif Aslam',
    originalTitle: 'Dil Diyan Gallan Song | Tiger Zinda Hai | Salman Khan, Katrina Kaif | Atif Aslam | Vishal & Shekhar',
    durationMs: 262_000,
  };
  assert.equal(pickSong(want, found)?.id, 'ddg');
  // Only the title track found: it is not the song.
  assert.equal(pickSong(want, found.slice(0, 1)), undefined);
});

test('romanised Hindi titles match: ॐ जय जगदीश हरे is Om Jai Jagdish Hare', () => {
  const found = songs([rawSong('ojjh', 'Om Jai Jagdish Hare', 'Om Jai Jagdish Hare', '381', ['Amrita Mundhra', 'Rajendra Narang', 'Traditional'])]);
  const want: WantedSong = { title: 'ॐ जय जगदीश हरे', artist: 'Amrita Mundhra Bhakti', originalTitle: 'ॐ जय जगदीश हरे | Om Jai Jagdish Hare | Amrita Mundhra | Vishnu Aarti | Hindi Bhajan 2026' };
  assert.equal(pickSong(want, found)?.id, 'ojjh');
});

test('JioSaavn.find keeps searching for the version by the singer the video names', async () => {
  const want: WantedSong = { title: 'Om Jai Jagdish Hare', artist: 'Amrita Mundhra Bhakti', originalTitle: 'Om Jai Jagdish Hare | Amrita Mundhra | Vishnu Aarti' };
  const calls: string[] = [];
  const saavn = new JioSaavn({
    fetch: fakeSaavnFetch(
      {
        'Om Jai Jagdish Hare Amrita Mundhra Bhakti': [],
        'Om Jai Jagdish Hare': [rawSong('tulsi', 'Om Jai Jagdish Hare', 'Aarti', '300', ['Tulsi Kumar', 'Neha Kakkar'])],
        'Vishnu Aarti Amrita Mundhra Bhakti': [rawSong('amrita', 'Om Jai Jagdish Hare', 'Om Jai Jagdish Hare', '381', ['Amrita Mundhra', 'Traditional'])],
      },
      {},
      calls,
    ),
  });
  assert.equal((await saavn.find(want)).id, 'amrita');
  // With no version by that singer anywhere, the song by its name will do.
  const other = new JioSaavn({ fetch: fakeSaavnFetch({ 'Om Jai Jagdish Hare': [rawSong('tulsi', 'Om Jai Jagdish Hare', 'Aarti', '300', ['Tulsi Kumar'])] }, {}) });
  assert.equal((await other.find(want)).id, 'tulsi');
});

test('pickSong is not fooled by a track that swaps title and artist ("Imagine Dragons" by "Believer")', () => {
  const found = songs([
    rawSong('junk', 'Imagine Dragons', '3 of 5', '306', ['Believer', 'Kurtis E Bachman', 'Kevin Michael Leaman']),
    rawSong('real', 'Believer', 'Evolve', '204', ['Imagine Dragons', 'Dan Reynolds', 'Wayne Sermon', 'Ben Mckee']),
  ]);
  // The cleaned title took the band's name: "Imagine Dragons" is no known singer, so the dash was read as "Song - Artist".
  const want: WantedSong = { title: 'Imagine Dragons', artist: '7clouds', originalTitle: 'Imagine Dragons - Believer (Lyrics)', durationMs: 204_000 };
  assert.equal(pickSong(want, found)?.id, 'real');
  assert.deepEqual(queriesFor({ title: 'श्री हनुमान चालीसा 🌺🙏', artist: 'T-Series Bhakti Sagar', originalTitle: 'श्री हनुमान चालीसा 🌺🙏| Shree Hanuman Chalisa Original Video 🙏🌺 GULSHAN KUMAR  HARIHARAN 8K' }).slice(0, 2), [
    'श्री हनुमान चालीसा Hariharan',
    'श्री हनुमान चालीसा',
  ]);
});

test('pickSong passes over live albums and short versions', () => {
  const live = rawSong('live', 'Shape of You', '+-=÷× (Tour Collection: Live)', '233', ['Ed Sheeran']);
  const studio = rawSong('studio', 'Shape of You', '÷ (Deluxe)', '233', ['Ed Sheeran']);
  const want: WantedSong = { title: 'Ed Sheeran', artist: '7clouds', originalTitle: 'Ed Sheeran - Shape of You (Lyrics)', durationMs: 232_000 };
  assert.equal(pickSong(want, songs([live, studio]))?.id, 'studio');
  const short = rawSong('short', 'Dil Ko Karaar Aaya', 'Dil Ko Karaar Aaya', '110', ['Arun Parker', 'Yasser Desai', 'Neha Kakkar']);
  const full = rawSong('full', 'Dil Ko Karaar Aaya (From &quot;Sukoon&quot;)', 'Sukoon', '210', ['Rajat Nagpal', 'Yasser Desai', 'Neha Kakkar']);
  const dkka: WantedSong = { title: 'Dil Ko Karaar Aaya', artist: 'Neha Kakkar', originalTitle: 'Dil Ko Karaar Aaya - Sidharth Shukla & Neha Sharma | Neha Kakkar & YasserDesai | Rajat Nagpal | Rana', durationMs: 215_000 };
  assert.equal(pickSong(dkka, songs([short, full]))?.id, 'full');
});

test('pickSong finds the song when the title puts the film first ("आशिकी 2 तुम ही हो")', () => {
  const found = songs([rawSong('thh', 'Tum Hi Ho', 'Aashiqui 2', '262', ['Mithoon', 'Arijit Singh', 'Aditya Roy Kapur'])]);
  const want: WantedSong = { title: 'आशिकी 2 तुम ही हो', artist: 'T-Series', originalTitle: 'आशिकी 2 का गाना तुम ही हो | मिथुन का संगीत | आदित्य रॉय कपूर, श्रद्धा कपूर', durationMs: 141_000 };
  assert.equal(pickSong(want, found)?.id, 'thh');
});
