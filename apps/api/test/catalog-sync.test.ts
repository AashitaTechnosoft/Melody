// Catalog songs timed from their separated vocal (src/catalog/sync.ts): the pure pieces, and
// syncCatalogLines end to end on a synthetic pitch track with a fake Whisper.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PitchTrack, timeLines } from '../src/catalog/analysis.ts';
import type { TimedText } from '../src/catalog/analysis.ts';
import { earlierStarts, estimateWords, findRepeats, heardExtras, heardPrior, lyricsHeardShare, sungOnsets, syncCatalogLines, syncScore, unlined, withPrior, wrongLyrics } from '../src/catalog/sync.ts';
import { FOUND_SCORE, placeLines, type Hear, type HearOptions, type HeardLine, type LineTime } from '../src/music/timing.ts';
import type { HeardWord } from '../src/music/heard-words.ts';
import type { VocalF0 } from '../src/music/split.ts';
import type { MelodyNote } from '../src/shared.ts';

const HOP = 10;
const midiHz = (m: number) => 440 * 2 ** ((m - 69) / 12);
/** Each line is sung this long, a note every NOTE_MS. */
const SUNG_MS = 3500;
const NOTE_MS = 250;

/** A line's tune: notes from a seeded generator, so no two lines sound alike. */
function tune(seed: number): number[] {
  let x = 1 + seed * 7919;
  return Array.from({ length: SUNG_MS / NOTE_MS }, () => {
    x = (x * 48271) % 2147483647;
    return 55 + (x % 9);
  });
}

interface Sung {
  atMs: number;
  notes: number[];
  /** Semitones added at each moment of the line (vibrato). */
  detune?: (tMs: number) => number;
}

function f0(durationMs: number, sung: Sung[]): VocalF0 {
  const hz: (number | null)[] = new Array(durationMs / HOP).fill(null);
  for (const s of sung)
    for (let t = 0; t < SUNG_MS; t += HOP) hz[(s.atMs + t) / HOP] = midiHz(s.notes[Math.floor(t / NOTE_MS)] + (s.detune?.(t) ?? 0));
  return { hopMs: HOP, hz };
}

// Made-up lyrics: six different lines.
const TEXTS = ['Raat ki baarish mein bheegi galiyan', 'Door kahin bajti hai bansuri', 'Tere bina sooni lagti hai duniya', 'Chal saathi chal mere sang chal', 'Sapnon ka ghar banayenge hum', 'Taaron ki chhaon mein milenge kal'];
const TUNES = TEXTS.map((_, i) => tune(i + 1));
/** Where each line is really sung (the first copy of the song). */
const TRUE = TEXTS.map((_, i) => 8000 + i * 5000);
/** A video that holds the song twice: the second copy this much later. */
const LAG = 40_000;

const once = (offsetMs = 0): Sung[] => TRUE.map((at, i) => ({ atMs: at + offsetMs, notes: TUNES[i] }));
const ONE_MS = 40_000;
const TWO_MS = 80_000;
const ONE = new PitchTrack(f0(ONE_MS, once()));
const TWICE = new PitchTrack(f0(TWO_MS, [...once(), ...once(LAG)]));
const truth = (starts: number[]): LineTime[] => starts.map((s) => ({ startMs: s, endMs: s + SUNG_MS }));

/** The LRC lines at these starts, as the importer times them (analysis.ts). */
const lrc = (starts: number[], track: PitchTrack, songMs: number): TimedText[] =>
  timeLines(
    starts.map((startMs, i) => ({ startMs, text: TEXTS[i] })),
    track,
    songMs,
  );

/** Whisper's sure word times for a line sung at `at`. */
const alignedWords = (text: string, at: number) => text.split(' ').map((_, k) => ({ startMs: at + k * 400, endMs: at + k * 400 + 350, p: 0.9 }));
/** What Whisper writes down when it hears `text` sung from `at`. */
const heardText = (text: string, at: number): HeardWord[] => text.split(' ').map((w, k) => ({ text: w, startMs: at + k * 400, endMs: at + k * 400 + 350 }));

interface HearCall {
  texts: string[];
  opts?: HearOptions;
}

/** Whisper that finds every line where it is really sung (TRUE), and writes down `words`. */
function fakeHear(calls: HearCall[], words: HeardWord[] = [], listened?: LineTime[]): Hear {
  return async (_path, texts, _language, _timeoutMs, opts) => {
    calls.push({ texts, opts });
    const lines: HeardLine[] = texts.map((text) => {
      const at = TRUE[TEXTS.indexOf(text)];
      return { startMs: at, endMs: at + SUNG_MS - 100, score: 0.8, words: alignedWords(text, at) };
    });
    return { lines, words, ...(listened ? { listened } : {}) };
  };
}

const VOCALS = new Uint8Array([1, 2, 3]);
const quiet = (m: string) => { if (process.env.SYNC_LOG) console.log(m); };

function assertWords(lines: { text: string; startMs: number; endMs: number; words?: { startMs: number; endMs: number }[] }[]) {
  for (const l of lines) {
    assert.ok(l.words, `${l.text} has words`);
    assert.equal(l.words.length, l.text.split(' ').length, l.text);
    assert.equal(l.words[0].startMs, l.startMs, l.text);
    l.words.forEach((w, k) => {
      assert.ok(w.endMs > w.startMs, `${l.text} word ${k}`);
      if (k) assert.ok(w.startMs > l.words![k - 1].startMs, `${l.text} word ${k} after the one before`);
    });
  }
}

// ---------- findRepeats ----------

test('findRepeats: a song sung twice with lines on the first copy repeats it, the same recording', () => {
  const repeats = findRepeats(truth(TRUE), TWICE);
  assert.equal(repeats.length, 1, JSON.stringify(repeats));
  const [r] = repeats;
  assert.equal(r.lagMs, LAG);
  assert.equal(r.same, true);
  assert.ok(r.similarity >= 0.9, `similarity ${r.similarity}`);
  assert.ok(r.startMs <= TRUE[0] + LAG && r.endMs >= TRUE[5] + LAG + SUNG_MS - 500, `${r.startMs}-${r.endMs}`);
});

test('findRepeats: the same tune with different pitch detail repeats it, but not the same recording', () => {
  const vibrato = (t: number) => 0.5 * Math.sin((2 * Math.PI * t) / 180);
  const track = new PitchTrack(f0(TWO_MS, [...once(), ...once(LAG).map((s) => ({ ...s, detune: vibrato }))]));
  const repeats = findRepeats(truth(TRUE), track);
  assert.equal(repeats.length, 1, JSON.stringify(repeats));
  assert.ok(Math.abs(repeats[0].lagMs - LAG) <= 100, `lag ${repeats[0].lagMs}`);
  assert.equal(repeats[0].same, false);
});

test('findRepeats: singing that has lines everywhere repeats nothing', () => {
  assert.deepEqual(findRepeats(truth([...TRUE, ...TRUE.map((s) => s + LAG)]), TWICE), []);
  // Lines on the second copy instead: the first copy, without lines, repeats the later one (a negative lag).
  const back = findRepeats(truth(TRUE.map((s) => s + LAG)), TWICE);
  assert.equal(back.length, 1);
  assert.equal(back[0].lagMs, -LAG);
});

// ---------- unlined, sungOnsets, syncScore ----------

test('unlined: singing with no line, from enough of it', () => {
  assert.deepEqual(unlined(truth(TRUE), TWICE), [{ startMs: TRUE[0] + LAG, endMs: TRUE[5] + LAG + SUNG_MS }]);
  assert.deepEqual(unlined(truth(TRUE), ONE), []);
  // One line left out: 3.5 s of singing is a stray sound by default, a line to listen to from 1.5 s.
  const missing = truth(TRUE).filter((_, i) => i !== 3);
  assert.deepEqual(unlined(missing, ONE), []);
  // Covered from 1 s after line 2 ends to 0.5 s before line 4 starts.
  assert.deepEqual(unlined(missing, ONE, 1500), [{ startMs: TRUE[3], endMs: TRUE[3] + SUNG_MS }]);
});

test('sungOnsets: where singing starts after a break of 100 ms or more', () => {
  const hz: (number | null)[] = new Array(500).fill(null);
  hz.fill(220, 0, 50); // 0-500
  hz.fill(220, 100, 200); // 1000-2000
  hz.fill(220, 205, 300); // a 50 ms break: one phrase
  hz.fill(220, 350, 400); // 3500-4000
  assert.deepEqual(sungOnsets(new PitchTrack({ hopMs: HOP, hz })), [0, 1000, 3500]);
});

test('syncScore: the share of lines starting where singing does, or where Whisper surely heard them', () => {
  assert.equal(syncScore([], ONE), 0);
  assert.equal(syncScore(truth(TRUE), ONE), 1);
  // Within 300 ms of the singing is in sync, further is not.
  assert.equal(syncScore(truth(TRUE.map((s) => s + 290)), ONE), 1);
  assert.equal(syncScore(truth(TRUE.map((s, i) => (i % 2 ? s + 1000 : s - 250))), ONE), 0.5);
  // A line off the singing that Whisper heard right there counts; one it was unsure of does not.
  const off = truth([TRUE[0], TRUE[1] + 1000]);
  assert.equal(syncScore(off, ONE), 0.5);
  assert.equal(syncScore(off, ONE, [undefined, { startMs: TRUE[1] + 1100, endMs: TRUE[1] + 3000, score: 0.2, heard: true }]), 1);
  assert.equal(syncScore(off, ONE, [undefined, { startMs: TRUE[1] + 1100, endMs: TRUE[1] + 3000, score: 0.2 }]), 0.5);
  assert.equal(syncScore(off, ONE, [undefined, { startMs: TRUE[1] + 2000, endMs: TRUE[1] + 3000, score: 0.9 }]), 0.5);
});

// ---------- withPrior ----------

test('withPrior: Whisper where it heard the words or is sure and near, else the prior', () => {
  const p = { startMs: 30_000, endMs: 33_000 };
  const kept = { startMs: 30_000, endMs: 33_000, score: FOUND_SCORE };
  const at = (off: number, score: number, more: Partial<HeardLine> = {}): HeardLine => ({ startMs: p.startMs + off, endMs: p.endMs + off, score, ...more });

  // Heard: taken however far off.
  const heard = at(-20_000, 0.62, { heard: true });
  assert.equal(withPrior([p], [heard])[0], heard);
  // Confident: taken within 8 s, beyond it the prior is kept.
  const near = at(7000, 0.5);
  assert.equal(withPrior([p], [near])[0], near);
  assert.deepEqual(withPrior([p], [at(-9000, 0.9)])[0], kept);
  // A line placed 21 s off at score 0.01 (a real song): not believed.
  assert.deepEqual(withPrior([p], [at(21_000, 0.01)])[0], kept);
  // No Whisper for the line.
  assert.deepEqual(withPrior([p], [undefined])[0], kept);
  // Not written down but aligned surely right at the prior: sung after all.
  assert.deepEqual(withPrior([p], [at(1500, 0.75, { unsung: true })])[0], at(1500, 0.75, { unsung: false }));
  // Not written down, and unsure or far: the prior, still perhaps unsung; its words go along.
  const words = [{ startMs: 31_000, endMs: 31_300, p: 0.5 }];
  assert.deepEqual(withPrior([p], [at(5000, 0.75, { unsung: true })])[0], { ...kept, unsung: true });
  assert.deepEqual(withPrior([p], [at(500, 0.5, { unsung: true, words })])[0], { ...kept, unsung: true, words });
  // Line by line.
  assert.deepEqual(
    withPrior([p, { startMs: 40_000, endMs: 42_000 }], [undefined, heard]).map((h) => h.startMs),
    [30_000, 10_000],
  );
});

// ---------- earlierStarts ----------

test('earlierStarts: a first word sung on into the line moves its start back; singing a breath before it does not', () => {
  // Whisper heard the line from 12 s; the forced alignment surely put its first word at 10.5 s.
  const heard: HeardLine = {
    startMs: 12_000,
    endMs: 15_000,
    score: 1,
    heard: true,
    words: [
      { startMs: 12_000, endMs: 12_600, p: 0.9 },
      { startMs: 12_600, endMs: 15_000, p: 0.9 },
    ],
    forcedFirst: { startMs: 10_500, endMs: 12_600, p: 0.5 },
  };
  /** Pitch from 10.5 s to 15 s, with these breaks [fromMs, toMs). */
  const sung = (...breaks: [number, number][]) => {
    const hz: (number | null)[] = new Array(2000).fill(null);
    hz.fill(220, 1050, 1500);
    for (const [a, b] of breaks) hz.fill(null, a / HOP, b / HOP);
    return new PitchTrack({ hopMs: HOP, hz });
  };
  const start = (track: PitchTrack) => earlierStarts([heard], track)[0];

  // A held first word ("Ko-o-i") with a short consonant break: the line starts with it, its first word too.
  const held = start(sung([11_200, 11_330]));
  assert.equal(held.startMs, 10_500);
  assert.deepEqual(held.words?.[0], { startMs: 10_500, endMs: 12_600, p: 0.9 });
  // A soft sound (music left in the vocal stem) a breath before the singing, which starts where
  // Whisper heard it: not the first word.
  assert.equal(start(sung([11_650, 11_950])).startMs, 12_000);
  // Also when Whisper's start falls in the breath, and the singing starts just after it.
  assert.equal(start(sung([11_850, 12_150])).startMs, 12_000);
  // Too little of the time before is sung.
  assert.equal(start(sung([10_500, 11_500])).startMs, 12_000);
});

// ---------- placing a start Whisper is sure of ----------

test('placeLines: a start Whisper is sure of is kept when the vocal stem sings on into it; else it moves to the phrase start', () => {
  // Line 2's phrase starts at 9 s with instruments left in the vocal stem; the singer starts at 9.58 s
  // (as in song-42cde0b8, line 23: aligned surely at 190.38 s, the pitch running from 189.80 s).
  const hz: (number | null)[] = new Array(2000).fill(null);
  for (const [a, b] of [[1000, 4500], [9000, 14_000], [15_000, 19_000]]) hz.fill(220, a / HOP, b / HOP);
  const track = new PitchTrack({ hopMs: HOP, hz });
  const texts = TEXTS.slice(0, 3);
  const line = (startMs: number, endMs: number, more: Partial<HeardLine> = {}): HeardLine => ({ startMs, endMs, score: 0.86, words: alignedWords(TEXTS[0], startMs), ...more });
  const starts = (second: HeardLine) => placeLines(texts, [line(1000, 4400), second, line(15_000, 18_900)], track)!.map((l) => l.startMs);

  // Aligned surely (as line 23 was: not written down, first word p 0.66), or written down there.
  assert.deepEqual(starts(line(9580, 13_900)), [1000, 9580, 15_000]);
  assert.deepEqual(starts(line(9580, 13_900, { heard: true })), [1000, 9580, 15_000]);
  // Only a little after the phrase start: the pitch is sharper in time than Whisper.
  assert.deepEqual(starts(line(9100, 13_900)), [1000, 9000, 15_000]);
  // Whisper unsure of the line, or of its first word: placed as before, on the phrase start.
  assert.deepEqual(starts(line(9580, 13_900, { score: 0.25 })), [1000, 9000, 15_000]);
  const unsureFirst = line(9580, 13_900);
  unsureFirst.words![0] = { ...unsureFirst.words![0], p: 0.1 };
  assert.deepEqual(starts(unsureFirst), [1000, 9000, 15_000]);
  // The forced alignment surely put the first word at the phrase start, before the words written down, and nothing settled it.
  assert.deepEqual(starts(line(9580, 13_900, { heard: true, forcedFirst: { startMs: 9000, endMs: 9500, p: 0.8 } })), [1000, 9000, 15_000]);
});

// ---------- heardExtras ----------

test('heardExtras: words heard where no line is, matching a line of the song, are that line', () => {
  // The lyrics have line 1 twice; it is also sung once before the first line, which they leave out.
  const texts = [TEXTS[0], TEXTS[1], TEXTS[2], TEXTS[1]];
  const lines = truth([10_000, 15_000, 20_000, 25_000]);
  const words = [...heardText(TEXTS[1], 2000), ...heardText(TEXTS[2], 20_000)];
  const extras = heardExtras(texts, lines, words);
  assert.equal(extras.length, 1, JSON.stringify(extras));
  const [x] = extras;
  assert.equal(x.from, 1);
  assert.equal(x.heard.heard, true);
  assert.ok(Math.abs(x.heard.startMs - 2000) <= 300, `start ${x.heard.startMs}`);
  assert.equal(x.heard.endMs, words[TEXTS[1].split(' ').length - 1].endMs);
  assert.equal(x.heard.words?.length, TEXTS[1].split(' ').length);
});

test('heardExtras: fewer than 3 words, or words inside lines, are no line', () => {
  const lines = truth([10_000, 15_000]);
  const two = heardText(TEXTS[1], 2000).slice(0, 2);
  assert.deepEqual(heardExtras(TEXTS, lines, two), []);
  assert.deepEqual(heardExtras(TEXTS, lines, heardText(TEXTS[1], 15_000)), []);
  assert.deepEqual(heardExtras(TEXTS, lines, []), []);
  // A whole line's words piled on one instant (Whisper does that) are not a line sung.
  const piled = TEXTS[1].split(' ').map((text) => ({ text, startMs: 20_220, endMs: 20_220 }));
  assert.deepEqual(heardExtras(TEXTS, lines, piled), []);
});

// ---------- estimateWords ----------

test('estimateWords: one time per word, in order, inside the line, the first at its start', () => {
  const text = TEXTS[2];
  const line = { startMs: 5000, endMs: 8500 };
  const notes: MelodyNote[] = [5000, 5400, 5900, 6300, 6800, 7300, 7700].map((startMs, k) => ({ midi: 60 + k, startMs, durMs: 380 }));
  for (const ns of [notes, []]) {
    const words = estimateWords(text, line, ns)!;
    assert.equal(words.length, text.split(' ').length);
    assert.equal(words[0].startMs, line.startMs);
    assert.equal(words.at(-1)!.endMs, line.endMs);
    words.forEach((w, k) => {
      assert.ok(w.startMs >= line.startMs && w.endMs <= line.endMs && w.endMs > w.startMs, JSON.stringify(w));
      if (k) assert.ok(w.startMs > words[k - 1].startMs && w.startMs === words[k - 1].endMs, JSON.stringify(words));
    });
  }
  // Words onto the notes near where they fall.
  assert.ok(
    estimateWords(text, line, notes)!.every((w) => notes.some((n) => n.startMs === w.startMs)),
    JSON.stringify(estimateWords(text, line, notes)),
  );
  // Too short for its words.
  assert.equal(estimateWords(text, { startMs: 5000, endMs: 5300 }, notes), undefined);
  assert.equal(estimateWords('', line, notes), undefined);
});

test('estimateWords: the first word starts with the line also when its first note starts a little later', () => {
  // The line starts on a phrase start, but the first note was dropped (too short, or read as an octave
  // error): the next note starts 250 ms in.
  const line = { startMs: 5000, endMs: 8500 };
  const notes: MelodyNote[] = [5250, 5500, 6000, 6500, 7000].map((startMs, k) => ({ midi: 60 + k, startMs, durMs: 250 }));
  const words = estimateWords(TEXTS[2], line, notes)!;
  assert.equal(words[0].startMs, line.startMs, JSON.stringify(words));
});

test('lyricsHeardShare: the share of lines aligned surely; too few lines say nothing; wrongLyrics below a quarter', () => {
  const line = (score: number, unsung?: boolean): HeardLine => ({ startMs: 0, endMs: 1000, score, ...(unsung ? { unsung } : {}) });
  // The right lyrics, even timed to another release: most lines sure.
  assert.equal(lyricsHeardShare([...Array(6)].map(() => line(0.9)).concat([line(0.3), line(0.5), line(0.95, true), line(0.2)])), 0.6);
  // Another song's: a sure line here and there.
  assert.equal(lyricsHeardShare([line(0.83), ...[...Array(9)].map((_, i) => line(0.2 + i * 0.04))]), 0.1);
  assert.equal(lyricsHeardShare([...Array(7)].map(() => line(0.1))), undefined);
  assert.equal(lyricsHeardShare([...[...Array(8)].map(() => line(0.1)), undefined]), 0);
  const result = { lines: [], before: 0, score: 0, heard: true, repeats: [] };
  assert.equal(wrongLyrics({ ...result, lyricsHeard: 0.1 }), true);
  assert.equal(wrongLyrics({ ...result, lyricsHeard: 0.6 }), false);
  assert.equal(wrongLyrics(result), false);
});

// ---------- syncCatalogLines ----------

/** An LRC timed to another release: later and later. */
const DRIFTING = TRUE.map((s, i) => s + 150 + i * 200);

test('syncCatalogLines: a drifting LRC goes where Whisper heard each line, and every line has words', async () => {
  const calls: HearCall[] = [];
  const prior = lrc(DRIFTING, ONE, ONE_MS);
  assert.equal(prior.length, TEXTS.length);
  const out = await syncCatalogLines({ prior, track: ONE, durationMs: ONE_MS, vocals: VOCALS, language: 'hi', label: 'drift' }, fakeHear(calls), quiet);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].texts, TEXTS);
  assert.deepEqual(calls[0].opts?.prior, prior.map(({ startMs, endMs }) => ({ startMs, endMs })));
  assert.equal(out.heard, true);
  assert.deepEqual(out.repeats, []);
  assert.deepEqual(
    out.lines.map((l) => l.startMs),
    TRUE,
  );
  assert.deepEqual(
    out.lines.map((l) => l.from),
    [0, 1, 2, 3, 4, 5],
  );
  assert.ok(out.lines.every((l, i) => l.text === TEXTS[i] && l.endMs > l.startMs + 2000 && l.endMs <= TRUE[i] + SUNG_MS + 500 && l.notes.length));
  assertWords(out.lines);
  assert.ok(out.before < 0.5, `before ${out.before}`);
  assert.equal(out.score, 1);
});

test('syncCatalogLines: when Whisper fails it does not throw, and the LRC moves onto the singing', async () => {
  const prior = lrc(DRIFTING, ONE, ONE_MS);
  const warned: unknown[][] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => void warned.push(args);
  let out;
  try {
    const hear: Hear = async () => {
      throw new Error('whisper exploded');
    };
    out = await syncCatalogLines({ prior, track: ONE, durationMs: ONE_MS, vocals: VOCALS, language: 'hi', label: 'down' }, hear, quiet);
  } finally {
    console.warn = warn;
  }
  assert.equal(out.heard, false);
  assert.equal(warned.length, 1);
  assert.match(String(warned[0][1]), /whisper exploded/);
  assert.deepEqual(
    out.lines.map((l) => l.startMs),
    TRUE,
  );
  assert.ok(out.lines.every((l, i) => l.text === TEXTS[i]));
  assertWords(out.lines);
  assert.equal(out.score, 1);
});

test('syncCatalogLines: a song sung twice has its lines copied into the second copy, timed from the first', async () => {
  const calls: HearCall[] = [];
  const prior = lrc(TRUE.map((s) => s + 100), TWICE, TWO_MS);
  const out = await syncCatalogLines({ prior, track: TWICE, durationMs: TWO_MS, vocals: VOCALS, language: 'hi', label: 'twice' }, fakeHear(calls), quiet);
  assert.equal(out.repeats.length, 1);
  assert.equal(out.repeats[0].lagMs, LAG);
  assert.equal(out.repeats[0].same, true);
  // Whisper times only the first copy: the second is the same recording.
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].texts, TEXTS);
  assert.ok(calls[0].opts?.untilMs !== undefined && calls[0].opts.untilMs <= TRUE[0] + LAG, `until ${calls[0].opts?.untilMs}`);
  assert.deepEqual(
    out.lines.map((l) => l.startMs),
    [...TRUE, ...TRUE.map((s) => s + LAG)],
  );
  assert.deepEqual(
    out.lines.map((l) => l.from),
    [0, 1, 2, 3, 4, 5, 0, 1, 2, 3, 4, 5],
  );
  assert.deepEqual(
    out.lines.map((l) => l.text),
    [...TEXTS, ...TEXTS],
  );
  // The copy is timed like its source, moved by the lag.
  for (let i = 0; i < 6; i++) {
    const [a, b] = [out.lines[i], out.lines[i + 6]];
    assert.equal(b.endMs - a.endMs, LAG, a.text);
    assert.deepEqual(
      b.words?.map((w) => w.startMs - LAG),
      a.words?.map((w) => w.startMs),
      a.text,
    );
  }
  assertWords(out.lines);
  assert.equal(out.heard, true);
  assert.equal(out.score, 1);
});

test('syncCatalogLines: a line sung before the LRC\'s first, heard by Whisper, is added there and in the second copy', async () => {
  // The chorus line (2) is first sung at 2 s, before the LRC's first line; the video holds the song
  // twice, 45 s apart (past the 12 s an LRC line may run on, so the last line's prior stays in the
  // first copy). The LRC is timed to a release with a shorter intro: 5 s early at first, drifting
  // back. So the copy of its first line, at its LRC time, overlaps where the extra line's copy is
  // sung; where it is really sung (from Whisper, by the lag) it does not.
  const EXTRA = 2000;
  const lag = 45_000;
  const songMs = 90_000;
  const sung = (offsetMs: number): Sung[] => [{ atMs: EXTRA + offsetMs, notes: TUNES[2] }, ...once(offsetMs)];
  const track = new PitchTrack(f0(songMs, [...sung(0), ...sung(lag)]));
  const prior = lrc(
    TRUE.map((s, i) => s - 5000 + i * 500),
    track,
    songMs,
  );
  assert.equal(prior.length, TEXTS.length);
  assert.ok(prior.at(-1)!.endMs < EXTRA + lag, JSON.stringify(prior.at(-1)));
  const calls: HearCall[] = [];
  const words = heardText(TEXTS[2], EXTRA);
  const out = await syncCatalogLines(
    { prior, track, durationMs: songMs, vocals: VOCALS, language: 'hi', label: 'extra' },
    fakeHear(calls, words, [{ startMs: 0, endMs: 7000 }]),
    quiet,
  );
  assert.equal(out.heard, true);
  assert.equal(out.repeats.length, 1, JSON.stringify(out.repeats));
  assert.equal(out.repeats[0].lagMs, lag);
  assert.equal(out.repeats[0].same, true);
  assert.ok(out.repeats[0].startMs <= EXTRA + lag, JSON.stringify(out.repeats));
  assert.deepEqual(calls[0].texts, TEXTS);

  const starts = out.lines.map((l) => `${l.from}@${l.startMs}`).join(' ');
  // The first copy: the extra line where it was heard, then the LRC's lines where they are sung.
  const first = out.lines.filter((l) => l.startMs < lag);
  assert.deepEqual(
    first.map((l) => l.from),
    [2, 0, 1, 2, 3, 4, 5],
    starts,
  );
  assert.ok(Math.abs(first[0].startMs - EXTRA) <= 300, starts);
  assert.equal(first[0].text, TEXTS[2]);
  assert.deepEqual(
    first.slice(1).map((l) => l.startMs),
    TRUE,
  );
  // The second copy: all of it again, the extra line included.
  const second = out.lines.filter((l) => l.startMs >= lag);
  assert.deepEqual(
    second.map((l) => l.from),
    [2, 0, 1, 2, 3, 4, 5],
    `the extra line is copied into the second copy too: ${starts}`,
  );
  assert.deepEqual(
    second.map((l) => l.startMs - lag),
    first.map((l) => l.startMs),
  );
  assertWords(out.lines);
});

test('syncCatalogLines: an LRC timed to another release, far off by a different amount in each part, is timed again from where Whisper heard it', async () => {
  // A release with a 25 s longer intro and a longer middle: each line later by 25 s and more.
  const songMs = 80_000;
  const track = new PitchTrack(f0(songMs, once()));
  const prior = lrc(
    TRUE.map((s, i) => s + 25_000 + (i >= 3 ? 6000 : 0)),
    track,
    songMs,
  );
  assert.equal(prior.length, TEXTS.length);
  const calls: HearCall[] = [];
  const inner = fakeHear(calls);
  // Whisper wrote down every line where it is sung.
  const hear: Hear = async (...args) => {
    const run = await inner(...args);
    return { ...run, lines: run.lines.map((l) => ({ ...l, heard: true })) };
  };
  const logged: string[] = [];
  const out = await syncCatalogLines({ prior, track, durationMs: songMs, vocals: VOCALS, language: 'hi', label: 'release' }, hear, (m) => {
    logged.push(m);
    quiet(m);
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(
    calls[1].opts?.prior?.map((p) => p.startMs),
    TRUE,
  );
  assert.ok(logged.some((m) => /timing again from where it heard them/.test(m)), logged.join('\n'));
  assert.deepEqual(
    out.lines.map((l) => l.startMs),
    TRUE,
  );
  assert.deepEqual(
    out.lines.map((l) => l.from),
    [0, 1, 2, 3, 4, 5],
  );
  assertWords(out.lines);
  assert.equal(out.score, 1);
  assert.ok(out.before < 0.5, `before ${out.before}`);
});

test('syncCatalogLines: when Whisper fails on the second run, the first run is kept', async () => {
  const songMs = 80_000;
  const track = new PitchTrack(f0(songMs, once()));
  const prior = lrc(
    TRUE.map((s, i) => s + 25_000 + (i >= 3 ? 6000 : 0)),
    track,
    songMs,
  );
  const calls: HearCall[] = [];
  const inner = fakeHear(calls);
  const hear: Hear = async (...args) => {
    if (calls.length) throw new Error('whisper down');
    const run = await inner(...args);
    return { ...run, lines: run.lines.map((l) => ({ ...l, heard: true })) };
  };
  const warn = console.warn;
  console.warn = () => {};
  let out;
  try {
    out = await syncCatalogLines({ prior, track, durationMs: songMs, vocals: VOCALS, language: 'hi', label: 'down again' }, hear, quiet);
  } finally {
    console.warn = warn;
  }
  assert.equal(calls.length, 1);
  assert.equal(out.heard, true);
  assert.deepEqual(
    out.lines.map((l) => l.startMs),
    TRUE,
  );
});

test('syncCatalogLines: Whisper hearing the lines near the LRC times them in one run', async () => {
  const calls: HearCall[] = [];
  const inner = fakeHear(calls);
  const hear: Hear = async (...args) => {
    const run = await inner(...args);
    return { ...run, lines: run.lines.map((l) => ({ ...l, heard: true })) };
  };
  const out = await syncCatalogLines({ prior: lrc(DRIFTING, ONE, ONE_MS), track: ONE, durationMs: ONE_MS, vocals: VOCALS, language: 'hi', label: 'near' }, hear, quiet);
  assert.equal(calls.length, 1);
  assert.deepEqual(
    out.lines.map((l) => l.startMs),
    TRUE,
  );
});

test('heardPrior: heard lines where heard; an unheard line where aligned when it fits in order between them; else left out', () => {
  const t = (text: string, startMs: number) => ({ text, startMs, endMs: startMs + 4000 });
  const prior = [t('a', 30_000), t('b', 35_000), t('c', 40_000), t('d', 45_000), t('e', 50_000)];
  const at = (startMs: number, heard: boolean): HeardLine => ({ startMs, endMs: startMs + 3500, score: 0.8, ...(heard ? { heard: true } : { unsung: true }) });
  const out = heardPrior(prior, [
    at(2000, true),
    // Aligned in order between a and d: kept.
    at(6000, false),
    // Aligned on top of b: left out.
    at(7000, false),
    at(12_000, true),
    // Not aligned at all: left out.
    undefined,
  ]);
  assert.deepEqual(
    out.map((l) => `${l.text}@${l.startMs}/${l.from}`),
    ['a@2000/0', 'b@6000/1', 'd@12000/3'],
  );
});

test('heardPrior: an unheard line aligned out of order keeps its LRC time, moved as the heard lines around it are, when they agree', () => {
  const t = (text: string, startMs: number) => ({ text, startMs, endMs: startMs + 4000 });
  const prior = [t('a', 30_000), t('b', 35_000), t('c', 40_000), t('d', 60_000), t('e', 70_000), t('f', 80_000)];
  const at = (startMs: number, heard: boolean): HeardLine => ({ startMs, endMs: startMs + 3500, score: 0.8, ...(heard ? { heard: true } : { unsung: true }) });
  const out = heardPrior(prior, [
    at(10_000, true),
    // Aligned far away, out of order: at its LRC time, moved by -20 s and -21 s (a and c).
    at(52_000, false),
    at(19_000, true),
    // Aligned out of order, but a part where the releases differ (c by -21 s, e by -40 s): left out.
    at(1000, false),
    at(30_000, true),
    // After the last heard line: nothing on its other side, left out.
    at(5000, false),
  ]);
  assert.deepEqual(
    out.map((l) => `${l.text}@${l.startMs}-${l.endMs}/${l.from}`),
    ['a@10000-13500/0', 'b@14500-18500/1', 'c@19000-22500/2', 'e@30000-33500/4'],
  );
});
