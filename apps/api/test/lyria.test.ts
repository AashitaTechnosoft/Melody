import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GpuWatch } from '../src/music/gpu-watch.ts';
import {
  geminiCreditsProbe,
  GeminiError,
  hearSung,
  isOutOfCredits,
  LyriaClient,
  LyriaMusicProvider,
  LYRIA_MAX_TAKES,
  LYRIA_URL,
  lyriaPrompt,
  lyricWords,
  openAiWords,
  parseLyriaLines,
  timedOnly,
  timeFromLyria,
  timeLyriaSong,
  withWordTimes,
  wordOverlap,
} from '../src/music/lyria.ts';
import type { HeardWord } from '../src/music/heard-words.ts';
import type { GenerateOptions, GenerationProgress, MusicProvider } from '../src/music/provider.ts';
import { GPU_WAIT_GAVE_UP, RoutedMusicProvider, routedShifter, STUDIO_WAIT_GAVE_UP } from '../src/music/routed.ts';
import type { StemSplitClient } from '../src/music/split.ts';
import { MemoryStorage } from '../src/storage/storage.ts';
import { mockSongs } from '../src/shared.ts';
import type { LyricLine, Song } from '../src/shared.ts';

// Lyria 3.5's text for a Hindi song (live call, 12 Dec 2026): it sang the chorus once more than asked.
const SUNG = `[[A0]]
[[B1]]
[15.7:] शाम की हवा में तेरी बातें घुली हैं
[20.9:] खिड़की पे बैठी यादें फिर से खिली हैं
[26.1:] चाय के कप में तेरा नाम लिखा है
[31.3:] दिल ने चुपके से ये सपना बुना है
[[C2]]
[36.5:] तू जो पास है, हर पल ख़ास है
[41.7:] धड़कन कहे, तू ही मेरी आस है
[47.0:] तू जो पास है, रंगीन आसमान है
[52.2:] तेरे बिना ये दिल वीरान है
[[D3]]
[[B4]]
[73.0:] बारिश की बूंदें गिनती हूँ मैं
[78.3:] तेरी राहों में रुकती हूँ मैं
[83.5:] हर मोड़ पे तेरा चेहरा दिखे
[88.7:] हर गीत में बस तू ही लिखे
[[C5]]
[93.9:] तू जो पास है, हर पल ख़ास है
[99.1:] धड़कन कहे, तू ही मेरी आस है
[104.3:] तू जो पास है, रंगीन आसमान है
[109.6:] तेरे बिना ये दिल वीरान है
[114.8:] तू जो पास है, हर पल ख़ास है
[120.0:] धड़कन कहे, तू ही मेरी आस है
[125.2:] तू जो पास है, रंगीन आसमान है
[130.4:] तेरे बिना ये दिल वीरान है
[[E6]]
[135.7:] तू जो पास है... हर पल ख़ास है`;

const VERSE1 = ['शाम की हवा में तेरी बातें घुली हैं', 'खिड़की पे बैठी यादें फिर से खिली हैं', 'चाय के कप में तेरा नाम लिखा है', 'दिल ने चुपके से ये सपना बुना है'];
const CHORUS = ['तू जो पास है, हर पल ख़ास है', 'धड़कन कहे, तू ही मेरी आस है', 'तू जो पास है, रंगीन आसमान है', 'तेरे बिना ये दिल वीरान है'];
const VERSE2 = ['बारिश की बूंदें गिनती हूँ मैं', 'तेरी राहों में रुकती हूँ मैं', 'हर मोड़ पे तेरा चेहरा दिखे', 'हर गीत में बस तू ही लिखे'];

function lines(): LyricLine[] {
  const rows: [LyricLine['section'], string][] = [
    ...VERSE1.map((t) => ['verse', t] as [LyricLine['section'], string]),
    ...CHORUS.map((t) => ['chorus', t] as [LyricLine['section'], string]),
    ...VERSE2.map((t) => ['verse', t] as [LyricLine['section'], string]),
    ...CHORUS.map((t) => ['chorus', t] as [LyricLine['section'], string]),
    ['outro', 'तू जो पास है... हर पल ख़ास है'],
  ];
  return rows.map(([section, text], i) => ({ id: `l${i}`, section, text, part: 'both', startMs: i * 4000, endMs: i * 4000 + 3500, notes: [{ midi: 60, startMs: i * 4000 + 1000, durMs: 1000 }] }));
}

const song = (over: Partial<Song> = {}): Song => ({
  ...structuredClone(mockSongs[0]),
  id: 'song-l',
  language: 'hindi',
  genre: 'bollywoodRomantic',
  isDuet: false,
  ownVoice: false,
  audio: undefined,
  lines: lines(),
  durationMs: 150_000,
  ...over,
});

test('parseLyriaLines reads line times and marks section breaks', () => {
  const sung = parseLyriaLines(SUNG);
  assert.equal(sung.length, 21);
  assert.deepEqual(sung[0], { startMs: 15_700, text: VERSE1[0] });
  assert.equal(sung[3].breakAfter, true, 'a section marker follows the last verse line');
  assert.equal(sung[4].breakAfter, undefined);
  assert.deepEqual(parseLyriaLines('[1.5:3.25] hello there\n[2:] \nnot a line'), [{ startMs: 1500, endMs: 3250, text: 'hello there' }]);
});

test('lyricWords and wordOverlap ignore punctuation and keep Devanagari vowel signs', () => {
  assert.deepEqual(lyricWords('तू जो पास है, हर पल ख़ास है...'), ['तू', 'जो', 'पास', 'है', 'हर', 'पल', 'ख़ास', 'है']);
  assert.equal(wordOverlap(['a', 'b'], ['a', 'b']), 1);
  assert.equal(wordOverlap(['a', 'b'], ['c']), 0);
});

test('timeFromLyria puts every line where Lyria sang it, past its extra chorus', () => {
  const timed = timeFromLyria(lines(), timedOnly(parseLyriaLines(SUNG)), 150_000)!;
  assert.ok(timed);
  assert.deepEqual(
    timed.map((l) => l.startMs),
    [15_700, 20_900, 26_100, 31_300, 36_500, 41_700, 47_000, 52_200, 73_000, 78_300, 83_500, 88_700, 93_900, 99_100, 104_300, 109_600, 135_700],
  );
  for (const [i, l] of timed.entries()) {
    assert.equal(l.id, `l${i}`);
    assert.ok(l.endMs > l.startMs, `line ${i} has a length`);
    assert.ok(l.endMs <= (timed[i + 1]?.startMs ?? 150_000), `line ${i} ends before the next`);
    assert.ok(l.notes[0].startMs >= l.startMs && l.notes[0].startMs < l.endMs, `line ${i}'s note moved with it`);
  }
  // A line before a long instrumental ends when it is sung, not when the next line starts.
  assert.ok(timed[7].endMs < 62_000, `chorus end ${timed[7].endMs}`);
});

test('timeFromLyria spreads a left-out line into its gap and gives up when too little matches', () => {
  const sung = timedOnly(parseLyriaLines(SUNG)).filter((l) => l.text !== VERSE1[2]);
  const timed = timeFromLyria(lines(), sung, 150_000)!;
  assert.ok(timed[2].startMs >= timed[1].endMs && timed[2].endMs <= timed[3].startMs, 'the missing line sits between its neighbours');
  assert.equal(timeFromLyria(lines(), timedOnly(parseLyriaLines('[1.0:] something else entirely\n[5.0:] nothing like it')), 150_000), undefined);
});

test('timeFromLyria matches a long line Lyria sang in halves', () => {
  const long = 'yeh raat bhi kuch keh rahi hai sun le zara dil ki baat tu aaj mere paas aake';
  const ls: LyricLine[] = [
    { id: 'a', section: 'verse', text: long, part: 'both', startMs: 0, endMs: 5000, notes: [] },
    { id: 'b', section: 'verse', text: 'chand bhi chup hai', part: 'both', startMs: 5000, endMs: 8000, notes: [] },
  ];
  const sung = timedOnly(parseLyriaLines('[10.0:] yeh raat bhi kuch keh rahi hai sun le\n[14.0:] zara dil ki baat tu aaj mere paas aake\n[19.0:] chand bhi chup hai'));
  const timed = timeFromLyria(ls, sung, 30_000)!;
  assert.equal(timed[0].startMs, 10_000);
  assert.ok(timed[0].endMs > 14_000, 'the line runs through its second half');
  assert.equal(timed[1].startMs, 19_000);
});

// ---------- whisper-1's words ----------

/** Lyria's text without its times, as it sometimes comes ("[:] words"). */
const untimed = (text: string) => text.replace(/^\[[\d.]+:[\d.]*\]/gm, '[:]');

/** What Whisper would hear: each sung line's words spread over 4 s from `offsetMs` after Lyria's time. */
function heardFrom(text: string, offsetMs = 300): HeardWord[] {
  return timedOnly(parseLyriaLines(text)).flatMap((l) => {
    const ws = l.text.split(/\s+/).filter(Boolean);
    return ws.map((w, k) => ({ text: w, startMs: Math.round(l.startMs + offsetMs + (k * 4000) / ws.length), endMs: Math.round(l.startMs + offsetMs + ((k + 1) * 4000) / ws.length - 50) }));
  });
}

test('parseLyriaLines keeps lines Lyria gave no times; timedOnly drops them but keeps the section breaks', () => {
  const sung = parseLyriaLines(untimed(SUNG));
  assert.equal(sung.length, 21);
  assert.deepEqual(sung[0], { text: VERSE1[0] });
  assert.equal(sung[3].breakAfter, true);
  assert.deepEqual(timedOnly(sung), []);
  const mixed = timedOnly(parseLyriaLines('[1.0:] one\n[:] two\n[[C1]]\n[9.0:] three'));
  assert.deepEqual(mixed, [{ startMs: 1000, text: 'one', breakAfter: true }, { startMs: 9000, text: 'three' }]);
});

test('timeLyriaSong times the lines by Whisper, the last line past Lyria’s extra chorus, with word times', () => {
  const words = heardFrom(SUNG);
  // Lyria gave no times this time: only its section markers say which sung chorus line is the outro.
  const { lines: timed, by } = timeLyriaSong(lines(), untimed(SUNG), words, 150_000);
  assert.equal(by, 'whisper');
  const heardAt = [16, 21.2, 26.4, 31.6, 36.8, 42, 47.3, 52.5, 73.3, 78.6, 83.8, 89, 94.2, 99.4, 104.6, 109.9, 136];
  for (const [i, l] of timed!.entries()) assert.ok(Math.abs(l.startMs / 1000 - heardAt[i]) <= 0.4, `line ${i} at ${l.startMs}, heard at ${heardAt[i]} s`);
  for (const [i, l] of timed!.entries()) {
    const n = l.text.split(/\s+/).filter(Boolean).length;
    assert.equal(l.words?.length, n, `line ${i} has a time per word`);
    assert.ok(l.words!.every((w, k) => w.startMs >= l.startMs && w.endMs <= l.endMs && (k === 0 || w.startMs >= l.words![k - 1].endMs)), `line ${i}'s words are in order inside it`);
  }
  assert.equal(hearSung(parseLyriaLines(untimed(SUNG)), words).length, 21, 'every sung line heard, the repeat too');
  // Without Lyria's sung lines (its repeat unknown), the outro lands on the extra chorus.
  const blind = timeLyriaSong(lines(), '', words, 150_000);
  assert.ok(Math.abs(blind.lines!.at(-1)!.startMs - 115_100) <= 400);
});

test('timeLyriaSong: Lyria’s own times when Whisper heard nothing useful, else the planned times', () => {
  assert.equal(timeLyriaSong(lines(), SUNG, undefined, 150_000).by, 'lyria');
  const noise = [{ text: 'ला', startMs: 1000, endMs: 1500 }];
  const { lines: timed, by } = timeLyriaSong(lines(), SUNG, noise, 150_000);
  assert.equal(by, 'lyria');
  assert.equal(timed![0].startMs, 15_700);
  assert.equal(timed![0].words, undefined);
  assert.deepEqual(timeLyriaSong(lines(), untimed(SUNG), [], 150_000), { by: 'planned' });
});

// whisper-1 on a real Lyria song (Hinglish duet, 12 Dec 2026), as "word start end". Lyria gave no times ("[:]").
const HINGLISH = [
  'Subah ki chai mein teri yaad ghuli hai',
  'Phone ki screen pe teri smile khili hai',
  'Traffic mein bhi dil gaata tera gaana',
  'Har signal pe lage tu hi hai thikaana',
  'Tu hai to har din Sunday lage',
  'Tere bina ye shehar khaali lage',
  'Chal na kahin door, bas hum aur tum',
  'Dil kehta hai yahi, na ho kabhi gum',
  'Baarish mein bheege hum dono ek chhatri mein',
  'Teri hansi gunje meri har kahani mein',
  'Tu hai to har din Sunday lage',
  'Tere bina ye shehar khaali lage',
  'Bas hum aur tum, bas hum aur tum',
];
const HINGLISH_SUNG = `[[A0]]\n[[B1]]\n${HINGLISH.slice(0, 4).map((l) => `[:] ${l}`).join('\n')}\n[[C2]]\n${HINGLISH.slice(4, 8).map((l) => `[:] ${l}`).join('\n')}\n[[B3]]\n${HINGLISH.slice(8, 10).map((l) => `[:] ${l}`).join('\n')}\n[[D4]]\n[[C5]]\n${HINGLISH.slice(10, 12).map((l) => `[:] ${l}`).join('\n')}\n[[E6]]\n[:] ${HINGLISH[12]}`;
const HINGLISH_HEARD: HeardWord[] =
  'सुबा 11140 12360|की 12360 12500|चाई 12500 13260|में 13260 13440|तेरी 13440 14120|याद 14120 14780|गुली 14780 15360|है 15360 15960|फोन 17020 17400|की 17400 17540|स्क्रीन 17540 18160|पे 18160 18520|तेरी 18520 19140|स्माइल 19140 19820|खेली 19820 20400|है 20400 20700|राफिक 21700 22660|में 22660 23100|भी 23100 23560|दिल 23560 24020|गाता 24020 24600|तेरा 24600 25160|गाना 25160 25880|हर 27320 27420|सिगनल 27420 28060|पे 28060 28240|लगे 28240 28920|तू 28920 29400|ही 29400 29580|है 29580 29960|ठिकाना 29960 30700|मुझे 32120 32820|तो 32820 33340|हर 33340 33740|दिन 33740 34000|सननी 34000 35060|लगे 35060 35660|तेरे 37060 37620|बिना 37620 38160|ये 38160 38460|शहर 38460 39100|खानी 39100 40080|लगे 40080 40800|चलना 40800 42340|कहीं 42340 42720|दूर 42720 43920|बस 44280 44500|हम 44500 44880|और 44880 45200|तुम 45200 46000|दिल 46920 46980|कहता 46980 47720|है 47720 47960|या 47960 48440|नहीं 48440 48940|ना 49620 49620|हो 49620 49880|कभी 49880 50480|कुम 50480 50960|बारिश 53240 53460|में 53460 53660|भीगे 53660 54560|हम 54560 54940|दोनों 54940 55460|एक 55460 55820|छटरी 55820 56520|में 56520 57180|तेरी 58440 58460|हसीगंजे 58460 60020|मेरी 60020 60500|हर 60500 60960|कहानी 60960 61800|में 61800 62180|मुझे 82420 83820|तो 83820 84520|हर 84520 84920|दिन 84920 85220|सननी 85220 86080|लगे 86080 87140|तेरे 88580 88840|बिना 88840 89260|ये 89260 89640|शहर 89640 90340|खानी 90340 91240|लगे 91240 91920|बस 102760 103900|हम 103900 104320|और 104320 104560|तुम 104560 105240|बस 106420 106800|हम 106800 107200|और 107200 107660|तुम 107660 108560'
    .split('|')
    .map((w) => {
      const [text, start, end] = w.split(' ');
      return { text, startMs: Number(start), endMs: Number(end) };
    });

test('timeLyriaSong on a real Lyria song: Whisper in Devanagari finds every romanised line', () => {
  const sections: LyricLine['section'][] = ['verse', 'verse', 'verse', 'verse', 'chorus', 'chorus', 'chorus', 'chorus', 'verse', 'verse', 'chorus', 'chorus', 'outro'];
  const ls: LyricLine[] = HINGLISH.map((text, i) => ({ id: `h${i}`, section: sections[i], text, part: i % 2 ? 'female' : 'male', startMs: i * 8000, endMs: i * 8000 + 7000, notes: [] }));
  const { lines: timed, by } = timeLyriaSong(ls, HINGLISH_SUNG, HINGLISH_HEARD, 115_000);
  assert.equal(by, 'whisper');
  // Where the first word ends, less ~0.3 s a syllable: Whisper stretches it back over the silence before.
  const starts = [11.8, 17.1, 22.1, 27.3, 32.2, 37.1, 41.4, 46.9, 53.2, 58.4, 83.2, 88.6, 103.6];
  for (const [i, l] of timed!.entries()) {
    assert.ok(Math.abs(l.startMs / 1000 - starts[i]) <= 0.4, `line ${i} at ${l.startMs} (heard at ${starts[i]} s)`);
    assert.ok(l.words?.length, `line ${i} has word times`);
  }
  // "bas hum aur tum" twice: the second "bas" at its own time, not squeezed in after the first.
  const last = timed!.at(-1)!;
  assert.ok(Math.abs(last.words![4].startMs - 106_420) < 400, `second "bas" at ${last.words![4].startMs}`);
});

test('withWordTimes leaves a line it cannot hear without word times', () => {
  const ls: LyricLine[] = [{ id: 'a', section: 'verse', text: 'Tu hai to har din Sunday lage', part: 'both', startMs: 1000, endMs: 5000, notes: [], words: [{ startMs: 1, endMs: 2 }] }];
  assert.equal(withWordTimes(ls, [{ text: 'ला', startMs: 1000, endMs: 1200 }])[0].words, undefined, 'old word times are dropped, not kept');
});

test('openAiWords asks whisper-1 for word times in the song’s language and reads them', async () => {
  let form: FormData | undefined;
  let auth = '';
  const hear = openAiWords({
    apiKey: 'sk-1',
    fetch: (async (url: string, init: RequestInit) => {
      assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions');
      auth = new Headers(init.headers).get('authorization') ?? '';
      form = init.body as FormData;
      return new Response(JSON.stringify({ text: 'x', words: [{ word: 'सुबा', start: 11.14, end: 12.36 }, { word: 'bad' }] }));
    }) as unknown as typeof fetch,
  });
  const words = await hear(new Uint8Array([1, 2]), 'audio/mpeg', 'hinglish');
  assert.deepEqual(words, [{ text: 'सुबा', startMs: 11_140, endMs: 12_360 }]);
  assert.equal(auth, 'Bearer sk-1');
  assert.equal(form!.get('model'), 'whisper-1');
  assert.equal(form!.get('response_format'), 'verbose_json');
  assert.deepEqual(form!.getAll('timestamp_granularities[]'), ['word']);
  assert.equal(form!.get('language'), 'hi');
  assert.equal((form!.get('file') as File).name, 'song.mp3');

  const failing = openAiWords({ apiKey: 'k', fetch: (async () => new Response('quota', { status: 429 })) as unknown as typeof fetch });
  await assert.rejects(failing(new Uint8Array([1]), 'audio/mpeg', 'english'), /HTTP 429/);
});

test('lyriaPrompt carries the style, tempo, length and the tagged lyrics, sung once each', () => {
  const p = lyriaPrompt(song());
  assert.match(p, /romantic Bollywood ballad/);
  assert.match(p, /Hindi lyrics/);
  assert.match(p, /Length about 2:30/);
  assert.match(p, /do not repeat a chorus/);
  assert.match(p, /\[Verse 1\]\nशाम की हवा/);
  assert.match(p, /\[Chorus\]/);
});

test('LyriaClient sends the key in a header and returns the audio and the sung lines', async () => {
  const mp3 = new Uint8Array([1, 2, 3, 4]);
  let seen: { url: string; headers: Headers; body: any } | undefined;
  const client = new LyriaClient({
    apiKey: 'k-123',
    fetch: (async (url: string, init: RequestInit) => {
      seen = { url, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) };
      return new Response(
        JSON.stringify({
          status: 'completed',
          steps: [
            { type: 'model_output', content: [{ type: 'text', text: '[1.0:] hi' }] },
            { type: 'model_output', content: [{ type: 'audio', mime_type: 'audio/mpeg', data: Buffer.from(mp3).toString('base64') }] },
          ],
        }),
      );
    }) as unknown as typeof fetch,
  });
  const made = await client.compose('a song');
  assert.equal(seen!.url, LYRIA_URL);
  assert.equal(seen!.headers.get('x-goog-api-key'), 'k-123');
  assert.equal(seen!.headers.get('api-revision'), '2026-05-20');
  assert.deepEqual(seen!.body, { model: 'lyria-3.5', input: 'a song' });
  assert.deepEqual([...made.audio], [...mp3]);
  assert.equal(made.text, '[1.0:] hi');

  const refusing = new LyriaClient({ apiKey: 'k', fetch: (async () => new Response(JSON.stringify({ error: { message: 'artist names are not allowed' } }), { status: 400 })) as unknown as typeof fetch });
  await assert.rejects(refusing.compose('x'), /HTTP 400.*artist names/);
});

function fakeSplitter(calls: string[]) {
  return {
    splitAudio: async (audio: Uint8Array, type: string) => {
      calls.push(`split ${type} ${audio.length > 0}`);
      return { id: 'sp1', sampleRate: 44100, durationMs: 150_000, tracks: { full: '/s/full.mp3', instrumental: '/s/instrumental.mp3', vocals: '/s/vocals.mp3' } };
    },
    gate: async (id: string, gates: any) => {
      calls.push(`gate ${id} ${gates.male.length > 0}`);
      return { tracks: { male: '/s/male.mp3', female: '/s/female.mp3' } };
    },
    download: async (p: string) => {
      calls.push(`download ${p}`);
      return new TextEncoder().encode(p);
    },
  } as unknown as StemSplitClient;
}

test('LyriaMusicProvider stores Lyria’s mix and the CPU split, with lines at Lyria’s times', async () => {
  const calls: string[] = [];
  const storage = new MemoryStorage('http://test.local/api/media');
  const ffmpeg = async (args: string[]) => {
    calls.push('ffmpeg');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(args.at(-1)!, new Uint8Array([9, 9]));
  };
  let prompt = '';
  const lyria = { compose: async (p: string) => ((prompt = p), { audio: new Uint8Array([7, 7, 7]), mimeType: 'audio/mpeg', text: SUNG }) };
  const provider = new LyriaMusicProvider(lyria, fakeSplitter(calls), storage, undefined, ffmpeg);
  const steps: GenerationProgress[] = [];
  const made = await provider.generate(song(), (p) => void steps.push(p));
  assert.match(prompt, /शाम की हवा/);
  assert.deepEqual(calls.slice(0, 2), ['ffmpeg', 'split audio/flac true']);
  assert.ok(!calls.includes('download /s/full.mp3'), 'the full mix is Lyria’s own MP3');
  assert.deepEqual(Object.keys(made.audio).sort(), ['full', 'instrumental', 'maleVocal']);
  const full = await storage.get(storage.keyForUrl(made.audio.full!)!);
  assert.deepEqual([...full!.bytes], [7, 7, 7]);
  assert.equal(made.lines?.[0].startMs, 15_700);
  assert.ok(steps.every((s, i) => i === 0 || s.progress >= steps[i - 1].progress), 'the bar never goes back');
  assert.deepEqual([...new Set(steps.map((s) => s.step))].filter((s) => s !== 'composing' && s !== 'recording_voices'), ['splitting_parts']);
});

test('LyriaMusicProvider times the lines by Whisper while splitting, and by Lyria when Whisper fails', async () => {
  const ffmpeg = async (args: string[]) => {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(args.at(-1)!, new Uint8Array([1]));
  };
  const lyria = { compose: async () => ({ audio: new Uint8Array([7]), mimeType: 'audio/mpeg', text: untimed(SUNG) }) };
  const order: string[] = [];
  const splitter = fakeSplitter([]);
  const split = splitter.splitAudio.bind(splitter);
  splitter.splitAudio = (async (...args: Parameters<typeof split>) => (order.push('split'), split(...args))) as typeof split;
  const asked: string[] = [];
  const hear = async (audio: Uint8Array, mime: string, language: string) => {
    order.push('hear');
    asked.push(`${audio.length} ${mime} ${language}`);
    return heardFrom(SUNG);
  };
  const made = await new LyriaMusicProvider(lyria, splitter, new MemoryStorage('http://t/api/media'), undefined, ffmpeg, hear).generate(song(), () => {});
  assert.deepEqual(asked, ['1 audio/mpeg hindi'], 'Whisper hears Lyria’s own MP3');
  assert.deepEqual(order, ['hear', 'split'], 'Whisper starts before the split, not after it');
  assert.ok(Math.abs(made.lines![0].startMs - 16_000) <= 400);
  assert.ok(Math.abs(made.lines!.at(-1)!.startMs - 136_000) <= 400, 'the outro after Lyria’s extra chorus');
  assert.ok(made.lines?.every((l) => l.words?.length));

  const deaf = async () => Promise.reject(new Error('HTTP 500'));
  const withTimes = { compose: async () => ({ audio: new Uint8Array([7]), mimeType: 'audio/mpeg', text: SUNG }) };
  const again = await new LyriaMusicProvider(withTimes, fakeSplitter([]), new MemoryStorage('http://t/api/media'), undefined, ffmpeg, deaf).generate(song(), () => {});
  assert.equal(again.lines?.[0].startMs, 15_700, 'Lyria’s own times');
});

/** Lyria singing take after take: take n's MP3 is the one byte n. `heard[n - 1]` is what Whisper writes down of it. */
function takes(heard: (HeardWord[] | Error)[]) {
  const calls: string[] = [];
  let composed = 0;
  const lyria = {
    compose: async () => {
      const n = ++composed;
      if (heard[n - 1] instanceof Error) throw heard[n - 1];
      return { audio: new Uint8Array([n]), mimeType: 'audio/mpeg', text: SUNG };
    },
  };
  const ffmpeg = async (args: string[]) => {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(args.at(-1)!, new Uint8Array([1]));
  };
  const storage = new MemoryStorage('http://t/api/media');
  const made = new LyriaMusicProvider(lyria, fakeSplitter(calls), storage, undefined, ffmpeg, async (audio) => heard[audio[0] - 1] as HeardWord[]).generate(song(), () => {});
  const full = async () => [...(await storage.get(storage.keyForUrl((await made).audio.full!)!))!.bytes];
  return { made, full, composed: () => composed, splits: () => calls.filter((c) => c.startsWith('split')).length };
}

const ALL_SUNG = heardFrom(SUNG);
/** The same song with its third line never sung. */
const LINE_MISSED = heardFrom(SUNG.split('\n').filter((row) => !row.includes(VERSE1[2])).join('\n'));

test('LyriaMusicProvider sings again when a line was left out, and keeps the take with every line', async () => {
  const again = takes([LINE_MISSED, ALL_SUNG]);
  assert.deepEqual(await again.full(), [2]);
  assert.equal(again.composed(), 2);
  assert.equal(again.splits(), 2, 'the kept take is the one split into parts');

  const fine = takes([ALL_SUNG]);
  await fine.made;
  assert.equal(fine.composed(), 1);
});

test('LyriaMusicProvider keeps the first take when the second is no better or fails', async () => {
  for (const second of [LINE_MISSED, new GeminiError(DEPLETED, 402)]) {
    const kept = takes([LINE_MISSED, second]);
    assert.deepEqual(await kept.full(), [1]);
    assert.equal(kept.composed(), LYRIA_MAX_TAKES);
    assert.equal(kept.splits(), 1);
  }
});

test('LyriaMusicProvider gates a duet’s vocal at the sung times', async () => {
  const calls: string[] = [];
  const ffmpeg = async (args: string[]) => {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(args.at(-1)!, new Uint8Array([1]));
  };
  const duet = song({ isDuet: true, lines: lines().map((l, i) => ({ ...l, part: i % 2 ? 'female' : 'male' })) });
  const provider = new LyriaMusicProvider({ compose: async () => ({ audio: new Uint8Array([1]), mimeType: 'audio/mpeg', text: SUNG }) }, fakeSplitter(calls), new MemoryStorage('http://t/api/media'), undefined, ffmpeg);
  const made = await provider.generate(duet, () => {});
  assert.ok(calls.includes('gate sp1 true'));
  assert.deepEqual(Object.keys(made.audio).sort(), ['femaleVocal', 'full', 'instrumental', 'maleVocal']);
});

// ---------- GPU on or off ----------

function provider(name: string, log: string[], fail?: Error): MusicProvider {
  return {
    name,
    generate: async (s: Song, _p: (p: GenerationProgress) => void, o?: GenerateOptions) => {
      log.push(`${name} ${o?.voiceReferenceUrl ? 'own voice' : 'plain'}`);
      if (fail) throw fail;
      return { audio: { full: `/${name}.mp3` } };
    },
  };
}

function watchOf(...answers: boolean[]) {
  const asked: boolean[] = [];
  return {
    asked,
    forgotten: 0,
    async isOn() {
      const a = answers.length > 1 ? answers.shift()! : answers[0];
      asked.push(a);
      return a;
    },
    forget() {
      this.forgotten++;
    },
  };
}

test('RoutedMusicProvider uses the GPU box when it is on and Lyria when it is off', async () => {
  const log: string[] = [];
  const on = new RoutedMusicProvider(provider('acestep', log), provider('lyria', log), watchOf(true), { log: () => {} });
  assert.equal((await on.generate(song(), () => {})).audio.full, '/acestep.mp3');
  const off = new RoutedMusicProvider(provider('acestep', log), provider('lyria', log), watchOf(false), { log: () => {} });
  assert.equal((await off.generate(song(), () => {})).audio.full, '/lyria.mp3');
  assert.deepEqual(log, ['acestep plain', 'lyria plain']);
});

test('RoutedMusicProvider hands a song to Lyria when the box goes off midway, but not a real failure', async () => {
  const log: string[] = [];
  const gone = new RoutedMusicProvider(provider('acestep', log, new TypeError('fetch failed')), provider('lyria', log), watchOf(true, false), { log: () => {} });
  assert.equal((await gone.generate(song(), () => {})).audio.full, '/lyria.mp3');

  const broken = new RoutedMusicProvider(provider('acestep', log, new Error('ACE-Step task failed')), provider('lyria', log), watchOf(true, true), { log: () => {} });
  await assert.rejects(broken.generate(song(), () => {}), /task failed/);
  assert.deepEqual(log, ['acestep plain', 'lyria plain', 'acestep plain']);
});

test('RoutedMusicProvider makes the song with Lyria when the box is on but its GPU memory is full', async () => {
  const log: string[] = [];
  const full = new Error('ACE-Step task x failed: Error initializing model: CUDA error: out of memory');
  const routed = new RoutedMusicProvider(provider('acestep', log, full), provider('lyria', log), watchOf(true, true), { log: () => {} });
  assert.equal((await routed.generate(song(), () => {})).audio.full, '/lyria.mp3');
  assert.deepEqual(log, ['acestep plain', 'lyria plain']);
});

test('RoutedMusicProvider makes an own-voice song wait for the GPU box, then gives up after the limit', async () => {
  const log: string[] = [];
  const steps: string[] = [];
  const watch = watchOf(false, false, false, true);
  const waits = new RoutedMusicProvider(provider('acestep', log), provider('lyria', log), watch, { log: () => {}, sleep: async () => {} });
  const made = await waits.generate(song({ ownVoice: true }), (p) => void steps.push(p.step), { voiceReferenceUrl: '/voice.wav' });
  assert.equal(made.audio.full, '/acestep.mp3');
  assert.deepEqual(log, ['acestep own voice']);
  assert.deepEqual(steps, ['waiting_for_gpu', 'waiting_for_gpu', 'waiting_for_gpu']);

  const never = new RoutedMusicProvider(provider('acestep', log), provider('lyria', log), watchOf(false), { log: () => {}, sleep: async () => {}, maxWaitMs: -1 });
  await assert.rejects(never.generate(song({ ownVoice: true }), () => {}, { voiceReferenceUrl: '/v.wav' }), new RegExp(GPU_WAIT_GAVE_UP.slice(0, 20)));
});

const DEPLETED = 'Lyria failed (HTTP 402): Your prepayment credits are depleted. Please go to AI Studio';

test('LyriaClient reports used-up credits as a 402 GeminiError', async () => {
  const body = { error: { code: 402, message: 'Your prepayment credits are depleted. Please go to AI Studio', status: 'RESOURCE_EXHAUSTED' } };
  const client = new LyriaClient({ apiKey: 'k', fetch: (async () => new Response(JSON.stringify(body), { status: 402 })) as unknown as typeof fetch });
  const err = await client.compose('a song').catch((e) => e);
  assert.ok(err instanceof GeminiError);
  assert.equal(err.status, 402);
  assert.ok(isOutOfCredits(err));
  assert.ok(isOutOfCredits(new Error(DEPLETED)));
  assert.ok(!isOutOfCredits(new GeminiError('Lyria failed (HTTP 429): slow down', 429)));
  assert.ok(!isOutOfCredits(new Error('fetch failed')));
});

test('geminiCreditsProbe: one token from a lite model; 402 means used up, anything else unknown', async () => {
  const seen: { url: string; body: any; key: string | null }[] = [];
  const answer = (status: number, body = '{}') =>
    geminiCreditsProbe({
      apiKey: 'k-1',
      fetch: (async (url: string, init: RequestInit) => {
        seen.push({ url, body: JSON.parse(String(init.body)), key: new Headers(init.headers).get('x-goog-api-key') });
        return new Response(body, { status });
      }) as unknown as typeof fetch,
    });
  assert.equal(await answer(200)(), true);
  assert.match(seen[0].url, /gemini-flash-lite-latest:generateContent$/);
  assert.equal(seen[0].body.generationConfig.maxOutputTokens, 1);
  assert.equal(seen[0].key, 'k-1');
  assert.equal(await answer(402, '{"error":{"message":"Your prepayment credits are depleted."}}')(), false);
  assert.equal(await answer(503)(), undefined);
  const offline = geminiCreditsProbe({ apiKey: 'k', fetch: (async () => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch });
  assert.equal(await offline(), undefined);
});

test('RoutedMusicProvider: box off and Lyria out of credits, the song waits for the box', async () => {
  const log: string[] = [];
  const steps: string[] = [];
  const told: unknown[] = [];
  let ready = true;
  const routed = new RoutedMusicProvider(provider('acestep', log), provider('lyria', log, new GeminiError(DEPLETED, 402)), watchOf(false, false, true), {
    log: () => {},
    sleep: async () => {},
    fallbackReady: () => ready,
    onFallbackOut: (err) => {
      told.push(err);
      ready = false;
    },
  });
  const made = await routed.generate(song(), (p) => void steps.push(p.step));
  assert.equal(made.audio.full, '/acestep.mp3');
  assert.deepEqual(log, ['lyria plain', 'acestep plain']);
  assert.equal(told.length, 1);
  assert.deepEqual(steps, ['waiting_for_gpu', 'waiting_for_gpu']);
});

test('RoutedMusicProvider skips Lyria while its credits are known used up, and uses it once they are back', async () => {
  const log: string[] = [];
  let ready = false;
  let polls = 0;
  const routed = new RoutedMusicProvider(provider('acestep', log), provider('lyria', log), watchOf(false), {
    log: () => {},
    sleep: async () => {
      if (++polls === 3) ready = true;
    },
    fallbackReady: () => ready,
  });
  assert.equal((await routed.generate(song(), () => {})).audio.full, '/lyria.mp3');
  assert.deepEqual(log, ['lyria plain']);
  assert.equal(polls, 3);

  const never = new RoutedMusicProvider(provider('acestep', log), provider('lyria', log), watchOf(false), { log: () => {}, sleep: async () => {}, fallbackReady: () => false, maxWaitMs: -1 });
  await assert.rejects(never.generate(song(), () => {}), new RegExp(STUDIO_WAIT_GAVE_UP.slice(0, 20)));
  // Any other Lyria failure is the song's own.
  const broken = new RoutedMusicProvider(provider('acestep', log), provider('lyria', log, new GeminiError('Lyria failed (HTTP 500): oops', 500)), watchOf(false), { log: () => {}, sleep: async () => {} });
  await assert.rejects(broken.generate(song(), () => {}), /HTTP 500/);
});

test('routedShifter renders on the GPU box when on, here when off or when the box drops it', async () => {
  const done: string[] = [];
  const at = (where: string, fail?: Error) => ({ shift: async () => (done.push(where), fail ? Promise.reject(fail) : new Uint8Array([1])) });
  await routedShifter(at('gpu'), at('cpu'), watchOf(true)).shift(new Uint8Array(), 1, 1);
  await routedShifter(at('gpu'), at('cpu'), watchOf(false)).shift(new Uint8Array(), 1, 1);
  await routedShifter(at('gpu', new TypeError('fetch failed')), at('cpu'), watchOf(true, false)).shift(new Uint8Array(), 1, 1);
  assert.deepEqual(done, ['gpu', 'cpu', 'gpu', 'cpu']);
});

test('GpuWatch: on only when every service answers within the limit, and an answer is reused briefly', async () => {
  let now = 0;
  const hits: string[] = [];
  let down = new Set<string>();
  const fetchFake = (async (url: string, init: RequestInit) => {
    hits.push(url);
    if (down.has(url)) {
      // A box that is off never answers: only the time limit ends the wait.
      return new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)));
    }
    return new Response('{"status":"ok"}');
  }) as unknown as typeof fetch;
  const logs: string[] = [];
  const watch = new GpuWatch({ urls: ['http://gpu:8001/', 'http://gpu:8002'], fetch: fetchFake, timeoutMs: 50, now: () => now, log: (m) => logs.push(m) });
  assert.equal(await watch.isOn(), true);
  assert.deepEqual(hits, ['http://gpu:8001/health', 'http://gpu:8002/health']);
  assert.equal(await watch.isOn(), true);
  assert.equal(hits.length, 2, 'asked again within the cache time: no request');

  down = new Set(['http://gpu:8002/health']);
  now += 10_000;
  const started = Date.now();
  assert.equal(await watch.isOn(), false);
  assert.ok(Date.now() - started < 1000, 'a silent box is called off at the time limit');
  watch.forget();
  down = new Set();
  assert.equal(await watch.isOn(), true);
  assert.equal(logs.length, 3, 'each change is logged once');
  assert.match(logs[1], /off \(http:\/\/gpu:8002 did not answer\)/);
});
