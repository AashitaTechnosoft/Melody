/**
 * When each line of a generated song is sung. ACE-Step does not follow the planned times, so they
 * are worked out from the finished vocal:
 *
 *  1. Whisper (apps/lyrics-align/whisper_align.py) places the lines: right order, roughly right place.
 *     It also writes down what it hears; lines found in those words move there, and lines that are
 *     not in them may be skipped (withWords). A skipped line takes no time. Generated songs are heard
 *     by whisper-1 instead when there is an OpenAI key (wordsListener): only the words, no forced
 *     alignment, in 10-25 s rather than 2-2.5 min on the server's CPU.
 *  2. The vocal pitch (f0 from the stem splitter) shows where singing starts and stops. Each line is
 *     moved to a phrase start nearby, the less sure Whisper is the further (placeLines).
 *  3. The melody notes of each line come from the same pitch.
 *  4. The words of each line: where Whisper heard them, inside the line and onto its notes (placeWords).
 *
 * Timing never fails a generation: whatever goes wrong, SongTimer answers undefined and the song
 * keeps its planned times.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_LINE_MS, PitchTrack, segmentNotes } from '../catalog/analysis.ts';
import { runPython } from '../catalog/align.ts';
import { syllableCount } from '../shared.ts';
import type { LineWord, LyricLine, MelodyNote, Song } from '../shared.ts';
import { linesLeftOut, matchWords, type HeardWord, type WordMatch } from './heard-words.ts';
import { ffmpegRunner, type FfmpegRunner } from './own-voice.ts';
import type { StemSplitClient } from './split.ts';

export interface HeardLine {
  startMs: number;
  endMs: number;
  /** 0..1, how well the line's words match what is sung there. */
  score: number;
  /** Its words are not in what Whisper wrote down: the line may be skipped. */
  unsung?: boolean;
  /** Found where Whisper wrote down its words (withWords): where it is sung, whatever the forced alignment said. */
  heard?: boolean;
  /** Where Whisper places each of the line's words (split on spaces), when it could tell. */
  words?: AlignedWord[];
  /**
   * Heard starting later than the forced alignment surely put its first word (withWords): the word
   * may have been missed in the writing down, or left out by the singer. The pitch decides (sync.ts).
   */
  forcedFirst?: AlignedWord;
}

/** One word of a line as Whisper places it; `p` (0..1) is how sure it is. */
export interface AlignedWord {
  startMs: number;
  endMs: number;
  p: number;
}

export interface LineTime {
  startMs: number;
  endMs: number;
}

// ---------- placing (pure) ----------

/** A line counts as found from this score (measured: right words 0.40, another song's 0.0 to 0.2). */
export const FOUND_SCORE = 0.35;
/** Whisper is believed when it found this share of the lines, and at least two; else only the pitch is used. */
const FOUND_SHARE = 0.25;
/**
 * A take with fewer of its lines heard than this is poorly sung: worth singing again. Half, between
 * READ_SHARE (enough to use what Whisper wrote down) and the takes measured as fine (5 of 8 and 5 of 6
 * lines found in the two real songs in test/timing.test.ts).
 */
export const WELL_SUNG_SHARE = 0.5;
/** With less singing than this per syllable the vocal can't hold the lyrics at all. */
const MIN_SUNG_PER_SYLLABLE_MS = 80;
/** A break in the pitch this long inside a phrase may be a breath between two lines. */
const BREATH_MS = 60;
/** How dear it is to give a line too little singing, or (when unsure of it) too much. */
const SQUEEZE_COST = 3;
const STRETCH_COST = 1;
/** A silence this long ends a sung phrase; shorter ones are breaths and consonants. */
const PHRASE_GAP_MS = 350;
/** Shorter voiced runs are noise left over from the split. */
const MIN_PHRASE_MS = 200;
/** Kept after the last sung frame for the note's decay. */
const TAIL_MS = 200;
/** Two lines never start closer than this. */
const MIN_LINE_MS = 400;
/** Whisper is at most this far off on a line it is sure of; further costs steeply more. */
const FAR_S = 1.5;
/** A line heard worse than this may not be sung at all. */
const UNHEARD_TRUST = 0.1;
/** A line that may not be sung can be shown in a silence this long, at this cost. */
const SILENCE_MS = 1000;
const SILENT_COST = 1;
/** A line this well heard is fully trusted; trust falls in proportion below it, to none at the noise score. */
const TRUSTED_SCORE = 0.5;
const NOISE_SCORE = 0.1;
/** Fastest singing of a syllable; a line squeezed below this is trusted only with a high score, and less. */
const FASTEST_SYLLABLE_MS = 90;
const HIGH_SCORE = 0.7;
/** A line heard where less than this share is singing is trusted less, in proportion. */
const SUNG_SHARE = 0.5;
/** Per second of singing that no line gets: while a line waits in silence, and before the first line. */
const UNUSED_COST = 0.6;
const INTRO_COST = 0.25;
/** Ignore a phrase that only just begins before a line's end: it belongs to the next line. */
const OVERHANG_MS = 300;
/** A line that was heard to this share is where its words are; below the other, it may not be sung. */
export const HEARD_SHARE = 0.6;
const UNSUNG_SHARE = 0.5;
/** Whisper's words are used when at least this share of the lines is in them. */
const READ_SHARE = 0.4;
/** Leaving out a line that may not be sung; less than squeezing it in, more than giving it free singing. */
const SKIP_COST = 0.8;
/** How sure a word Whisper heard unprompted is (sure words count from 0.3). */
const HEARD_WORD_P = 0.9;
/** A line heard to this share has its heard words used, also when it is not where they all are. */
const WORDS_SHARE = 0.4;
/** The forced alignment and what Whisper heard agree on a word this close. */
const AGREE_MS = 300;
/**
 * Seconds a start Whisper is sure of costs, per unit of trust: a phrase start or breath closer than
 * this still wins (the pitch is sharper in time), a further one does not. Measured on a catalog song
 * (song-42cde0b8, line 23): a line Whisper aligned surely at 190.38 s, inside a stretch of pitch from
 * 189.80 s (instruments left in the vocal stem, running on into the singing), was moved to 189.80 s
 * as a mid-phrase start cost more than the move, and lit up 0.6 s before it was sung.
 */
const HEARD_START_S = 0.15;

/**
 * Whisper is sure where the line starts: the line is trusted (well heard, room for its syllables,
 * sung there) and its first word, surely placed, starts there too. A first word the forced alignment
 * surely put earlier than the words written down, which nothing settled (forcedFirst; earlierStarts
 * settles it for catalog songs), is not: then the pitch decides as before.
 */
function heardStart(h: HeardLine, trust: number): boolean {
  const w = h.words?.[0];
  if (trust < 0.5 || !w || w.p < SURE_WORD || Math.abs(w.startMs - h.startMs) > AGREE_MS) return false;
  return !h.forcedFirst || h.forcedFirst.startMs >= h.startMs;
}

/** Share (0..1) of the lines Whisper heard sung: found, and not perhaps left out. */
export function heardShare(heard: HeardLine[]): number {
  return heard.length ? heard.filter((h) => h.score >= FOUND_SCORE && !h.unsung).length / heard.length : 0;
}

/**
 * Share (0..1) of the lyric words heard sung: per word, whether Whisper wrote down its sounds (matchWords).
 * A word missed on its own is not counted against the take: Whisper mishears single words, mostly in
 * Hindi and Punjabi. A run of two or more is what a singer who leaves words or lines out sounds like.
 * Words with no consonants to look for are left out. Undefined when nothing was written down.
 */
export function wordsHeardShare(texts: string[], words: HeardWord[]): number | undefined {
  if (!words.length) return undefined;
  const matches = matchWords(texts, words);
  const heard: boolean[] = [];
  texts.forEach((text, i) =>
    text
      .split(/\s+/)
      .filter(Boolean)
      .forEach((_, j) => {
        const at = matches[i]?.words[j];
        if (matches[i] && at === undefined) return;
        heard.push(!!at);
      }),
  );
  if (!heard.length) return undefined;
  const left = heard.filter((h, k) => !h && (heard[k - 1] === false || heard[k + 1] === false)).length;
  return 1 - left / heard.length;
}

/** The lines with what Whisper wrote down taken into account. */
export function withWords(texts: string[], aligned: HeardLine[], words: HeardWord[]): HeardLine[] {
  const matches = matchWords(texts, words);
  const read = matches.filter((m) => m && m.share >= HEARD_SHARE).length;
  if (read < Math.max(2, texts.length * READ_SHARE)) return aligned;
  return aligned.map((line, i) => {
    const m = matches[i];
    if (m && m.share >= HEARD_SHARE) {
      const first = line.words?.[0];
      const early = first && first.p >= SURE_WORD && first.endMs > first.startMs && first.startMs < m.startMs - AGREE_MS;
      return { startMs: m.startMs, endMs: m.endMs, score: Math.min(1, m.share), words: heardWords(m.words, line.words), heard: true, ...(early ? { forcedFirst: first } : {}) };
    }
    // Aligned between the lines around it, it may be right; elsewhere it is not.
    const before = Math.max(0, ...matches.slice(0, i).map((x) => (x && x.share >= HEARD_SHARE ? x.endMs : 0)));
    const after = Math.min(Infinity, ...matches.slice(i + 1).map((x) => (x && x.share >= HEARD_SHARE ? x.startMs : Infinity)));
    const fits = line.startMs >= before - 500 && line.endMs <= after + 500;
    // A line sung only in part: the words that were heard still say where they are.
    const words = m && m.share >= WORDS_SHARE ? heardWords(m.words, line.words) : line.words;
    return { ...line, words, score: fits ? line.score : 0, unsung: !m || m.share < UNSUNG_SHARE };
  });
}

/** A line Whisper fits into less than this share of the fastest singing is not sung there. */
const SQUEEZED_ROOM = 0.5;

/**
 * Without the words Whisper heard, the forced alignment still places every line, also those the
 * singer never got to: they end up squeezed together, mostly at the very end of the song (a line of
 * six words in a tenth of a second). Such a line may be left out instead of shown in the outro.
 */
export function squeezedUnsung(texts: string[], aligned: HeardLine[]): HeardLine[] {
  return aligned.map((line, i) => {
    const room = (line.endMs - line.startMs) / (syllables(texts[i]) * FASTEST_SYLLABLE_MS);
    return room < SQUEEZED_ROOM && line.score < HIGH_SCORE ? { ...line, score: 0, unsung: true } : line;
  });
}

/**
 * The words of a heard line: where Whisper heard them sung, not only where the forced alignment put
 * them. The forced alignment places every word of the text, also one the singer left out or sang
 * differently, and is sometimes sure of it; what Whisper hears unprompted is what is sung. Where the
 * two agree the forced time stays (it is the finer one). A word with consonants that was not heard is
 * not sure; one with none to look for ("I", "a") keeps the forced alignment.
 */
export function heardWords(heard: WordMatch['words'], forced: AlignedWord[] | undefined): AlignedWord[] | undefined {
  if (forced && forced.length !== heard.length) return forced;
  if (!forced && !heard.some(Boolean)) return undefined;
  return heard.map((h, i) => {
    const f = forced?.[i];
    if (h) {
      const agree = f && f.p >= SURE_WORD && f.endMs > f.startMs && Math.abs(f.startMs - h.startMs) <= AGREE_MS;
      return agree ? f : { startMs: h.startMs, endMs: h.endMs, p: HEARD_WORD_P };
    }
    if (h === null || !f) return { startMs: f?.startMs ?? 0, endMs: f?.endMs ?? 0, p: 0 };
    return f;
  });
}

/** The stretches of singing, in order. */
export function sungPhrases(track: PitchTrack): LineTime[] {
  const out: LineTime[] = [];
  const hop = track.hopMs;
  track.midi.forEach((v, i) => {
    if (v === null) return;
    const last = out.at(-1);
    if (last && i * hop - last.endMs < PHRASE_GAP_MS) last.endMs = (i + 1) * hop;
    else out.push({ startMs: i * hop, endMs: (i + 1) * hop });
  });
  return out.filter((p) => p.endMs - p.startMs >= MIN_PHRASE_MS && track.voicedFraction(p.startMs, p.endMs) >= 0.3);
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

const syllables = (text: string) => text.split(/\s+/).filter(Boolean).reduce((n, w) => n + syllableCount(w), 0);

/** Breaks in the pitch inside the phrase: when singing resumes, and how long it was away. */
function breaths(track: PitchTrack, phrase: LineTime): { atMs: number; gapMs: number }[] {
  const out: { atMs: number; gapMs: number }[] = [];
  const hop = track.hopMs;
  let gap = 0;
  for (let i = Math.round(phrase.startMs / hop); i * hop < phrase.endMs; i++) {
    if (track.midi[i] === null) gap++;
    else {
      if (gap * hop >= BREATH_MS) out.push({ atMs: i * hop, gapMs: gap * hop });
      gap = 0;
    }
  }
  return out;
}

/**
 * Final line times, or undefined when there is too little singing. Starts are chosen together: the
 * cheapest in-order choice of phrase starts, breaths and Whisper's own starts. A line costs the
 * seconds it moves (times how sure Whisper is), a start in mid-phrase costs extra, and so does too
 * little singing for its syllables; a line Whisper is unsure of also pays for too much. When Whisper
 * found hardly any line, the phrases and syllables decide alone.
 */
export function placeLines(texts: string[], heard: HeardLine[], track: PitchTrack): LineTime[] | undefined {
  const n = texts.length;
  if (!n || heard.length !== n) return undefined;
  const phrases = sungPhrases(track);
  const counts = texts.map(syllables);
  const total = counts.reduce((x, y) => x + y, 0);
  const sungMs = (a: number, b: number) => track.voicedFraction(a, b) * (b - a);
  const sungTotal = phrases.reduce((ms, p) => ms + sungMs(p.startMs, p.endMs), 0);
  if (sungTotal < total * MIN_SUNG_PER_SYLLABLE_MS) return undefined;

  const room = heard.map((h, i) => Math.min(1, (h.endMs - h.startMs) / (counts[i] * FASTEST_SYLLABLE_MS)));
  const weight = heard.map((h, i) => {
    if (h.endMs <= h.startMs || (room[i] < 1 && h.score < HIGH_SCORE)) return 0;
    const sung = Math.min(1, track.voicedFraction(h.startMs, h.endMs) / SUNG_SHARE);
    return room[i] * sung * Math.min(1, Math.max(0, h.score - NOISE_SCORE) / (TRUSTED_SCORE - NOISE_SCORE));
  });
  const found = heard.filter((h, i) => h.score >= FOUND_SCORE && room[i] === 1 && weight[i] >= 0.5).length;
  const believe = found >= Math.max(Math.min(2, n), n * FOUND_SHARE);
  const trust = weight.map((w) => (believe ? w : 0));
  const sure = heard.map((h, i) => ({ h, i })).filter(({ i }) => trust[i] >= 0.5 && room[i] === 1);
  const perSyllable = sure.length ? median(sure.map(({ h, i }) => (h.endMs - h.startMs) / counts[i])) : sungTotal / total;

  // Candidate starts. `cost` is for starting there at all: free on a phrase start, dear near a phrase's edge.
  const starts = new Map<number, number>(phrases.map((p) => [p.startMs, 0]));
  const inPhrase = (p: LineTime, ms: number, gapMs: number) => {
    const piece = Math.min(ms - p.startMs, p.endMs - ms);
    const cost = 0.6 * (1 - Math.min(1, gapMs / PHRASE_GAP_MS)) + 0.6 * Math.max(0, 1 - piece / 1500);
    starts.set(ms, Math.min(cost, starts.get(ms) ?? Infinity));
  };
  for (const p of phrases) for (const b of breaths(track, p)) inPhrase(p, b.atMs, b.gapMs);
  heard.forEach((h, i) => {
    const p = trust[i] > 0 ? phrases.find((x) => h.startMs > x.startMs && h.startMs < x.endMs) : undefined;
    if (p) inPhrase(p, h.startMs, 0);
  });
  // Silences, for lines that were not found: maybe nobody sings them.
  const silences = new Map<number, number>();
  phrases.forEach((p, k) => {
    const from = p.endMs + TAIL_MS;
    const to = phrases[k + 1]?.startMs ?? track.durationMs;
    if (to - from < SILENCE_MS) return;
    // Room for one line after another.
    const step = Math.max(MIN_LINE_MS, (total / n) * perSyllable);
    for (let a = from; to - a >= SILENCE_MS; a += step) {
      silences.set(a, to);
      starts.set(a, SILENT_COST);
    }
  });
  const at = [...starts.keys()].sort((a, b) => a - b);
  if (at.length < heard.filter((h) => !h.unsung).length) return undefined;

  const anyUnsung = heard.some((h) => h.unsung);
  const fit = (i: number, a: number, b: number) => {
    if (silences.has(a)) return (UNUSED_COST * sungMs(a, b)) / 1000;
    const ratio = sungMs(a, b) / (counts[i] * perSyllable);
    // Singing well after a surely heard line is not its own: a line that may be left out can have it.
    const after = anyUnsung && trust[i] >= 0.5 ? sungMs(Math.min(b, heard[i].endMs + FAR_S * 1000), b) : 0;
    return (UNUSED_COST * after) / 1000 + SQUEEZE_COST * Math.max(0, 1 - ratio / 0.6) + STRETCH_COST * (1 - trust[i]) * Math.min(3, Math.max(0, ratio - 1.6));
  };
  // A start Whisper is sure of is no mid-phrase guess for its own line: it is kept unless the pitch
  // starts a phrase or breath very near it (the vocal stem often carries instruments on into a line).
  // Lines Whisper is unsure of, or did not hear, are placed as before.
  const heardAt = heard.map((h, i) => heardStart(h, trust[i]));
  const own = (i: number, c: number) => {
    if (silences.has(at[c]) && trust[i] >= UNHEARD_TRUST) return Infinity;
    const off = Math.abs(at[c] - heard[i].startMs) / 1000;
    const startCost = heardAt[i] && at[c] === heard[i].startMs ? Math.min(trust[i] * HEARD_START_S, starts.get(at[c])!) : starts.get(at[c])!;
    return trust[i] * (off + Math.max(0, off - FAR_S) ** 2) + startCost;
  };
  // best[i][c]: line i starts at at[c]; the lines between it and the one before may be left out.
  const skippable = heard.map((h) => h.unsung === true);
  const best: number[][] = [];
  const from: ({ i: number; c: number } | undefined)[][] = [];
  for (let i = 0; i < n; i++) {
    best.push(at.map(() => Infinity));
    from.push(at.map(() => undefined));
    for (let c = 0; c < at.length; c++) {
      if (skippable.slice(0, i).every(Boolean)) best[i][c] = i * SKIP_COST + ((INTRO_COST * sungMs(0, at[c])) / 1000) * (1 - trust[i]);
      for (let p = i - 1; p >= 0; p--) {
        const skipped = (i - 1 - p) * SKIP_COST;
        for (let b = 0; b < c && at[c] - at[b] >= MIN_LINE_MS; b++) {
          const cost = best[p][b] + fit(p, at[b], at[c]) + skipped;
          if (cost < best[i][c]) {
            best[i][c] = cost;
            from[i][c] = { i: p, c: b };
          }
        }
        if (!skippable[p]) break;
      }
      best[i][c] += own(i, c);
    }
  }
  let pick: { i: number; c: number } | undefined;
  let cheapest = Infinity;
  for (let i = n - 1; i >= 0; i--) {
    at.forEach((a, c) => {
      const cost = best[i][c] + fit(i, a, track.durationMs) + (n - 1 - i) * SKIP_COST;
      if (cost < cheapest) {
        cheapest = cost;
        pick = { i, c };
      }
    });
    if (!skippable[i]) break;
  }
  if (!pick) return undefined;
  const placed: (number | undefined)[] = new Array(n).fill(undefined);
  for (let q: { i: number; c: number } | undefined = pick; q; q = from[q.i][q.c]) placed[q.i] = at[q.c];
  // A line that is left out takes no time, at the start of the next one.
  const chosen: number[] = new Array(n);
  for (let i = n - 1; i >= 0; i--) chosen[i] = placed[i] ?? chosen[i + 1] ?? track.durationMs;

  return chosen.map((startMs, i) => {
    if (placed[i] === undefined) return { startMs: Math.round(startMs), endMs: Math.round(startMs) };
    const silentUntil = silences.get(startMs);
    if (silentUntil !== undefined) {
      const end = Math.min(chosen[i + 1] ?? track.durationMs, silentUntil, startMs + counts[i] * perSyllable);
      return { startMs: Math.round(startMs), endMs: Math.round(end) };
    }
    const limit = Math.min(chosen[i + 1] ?? track.durationMs, startMs + MAX_LINE_MS, track.durationMs);
    const mine = phrases.filter((p) => p.endMs > startMs && p.startMs < limit);
    const want = 0.5 * counts[i] * perSyllable;
    let endMs = Math.min(limit, mine[0].endMs);
    for (const p of mine.slice(1)) {
      const reached = trust[i] > 0 && heard[i].endMs - p.startMs >= OVERHANG_MS;
      if (!reached && sungMs(startMs, endMs) >= want) break;
      endMs = Math.min(limit, p.endMs);
    }
    return { startMs: Math.round(startMs), endMs: Math.round(Math.min(limit, endMs + TAIL_MS)) };
  });
}

// ---------- words (pure) ----------

/** A word Whisper places this surely is sung there (measured: sung words 0.3 to 1.0, unsung ones under 0.1). */
const SURE_WORD = 0.3;
/** A word may start this much before its line's start (Whisper runs early on a soft first consonant). */
const EARLY_WORD_MS = 250;
/** Shortest time a word is shown. */
const MIN_WORD_MS = 80;
/** A note start this close to a word's start is where it really starts: the pitch is sharper in time than Whisper. */
const SNAP_SURE_MS = 150;
const SNAP_GUESS_MS = 300;
/** An unsure first word this close after its line's start starts with the line. */
const LINE_START_PULL_MS = 500;
/** Singing pace when a song gives nothing to measure it by. */
const DEFAULT_SYLLABLE_MS = 250;
/**
 * A break in the pitch this long between words is a breath or a rest: a held word ends where the
 * voice stops before it. Shorter breaks are the consonants between words (measured 0 to 130 ms, sync.ts).
 */
const WORD_BREAK_MS = 150;
/** Whisper starts a word at most this late after the singing that carries it begins. */
const LATE_WORD_MS = 400;

/**
 * Where the singing of a word that starts at `startMs` stops: at the first break of WORD_BREAK_MS or
 * more that runs on past `ownEndMs`, Whisper's end for it (a break before that is inside the word);
 * `untilMs` when it is sung on until then, the next word's start or the line's end. Whisper's end is
 * no more than a hint: it ends a held word early, where the vowel's first moment ends, and stretches
 * a line's last word over the breath after it, up to the next line. Without `ownEndMs` (a guessed
 * word), silence before its first sung frame is passed over; nothing sung at all is `untilMs`.
 */
export function sungUntil(track: PitchTrack, startMs: number, untilMs: number, ownEndMs?: number): number {
  const hop = track.hopMs;
  const brk = Math.ceil(WORD_BREAK_MS / hop);
  // A break that runs on to `untilMs` is past Whisper's end too, wherever Whisper put it.
  const own = ownEndMs === undefined ? undefined : Math.min(ownEndMs, untilMs);
  let end: number | undefined;
  let gap = 0;
  for (let i = Math.max(0, Math.floor(startMs / hop)); i * hop < untilMs; i++) {
    if (i < track.midi.length && track.midi[i] !== null) {
      end = (i + 1) * hop;
      gap = 0;
    } else if (++gap >= brk && (own === undefined ? end !== undefined : (i + 1) * hop >= own)) {
      return Math.min(untilMs, end ?? own!);
    }
  }
  return untilMs;
}

/**
 * Where the singing going on at `atMs` began after a breath, when that is less than LATE_WORD_MS
 * before it and not before `floorMs`; undefined when nothing is sung at `atMs` or the singing goes
 * back further (sung on from the word before: the pitch can't tell where one word ends).
 */
export function singingSince(track: PitchTrack, atMs: number, floorMs: number): number | undefined {
  const hop = track.hopMs;
  const brk = Math.ceil(WORD_BREAK_MS / hop);
  const at = Math.floor(atMs / hop);
  if (track.midi[at] == null) return undefined;
  const bound = Math.max(floorMs, atMs - LATE_WORD_MS);
  let first = at;
  for (let i = at - 1; ; i--) {
    if (first * hop < bound) return undefined;
    if (i < 0) return first * hop;
    if (track.midi[i] !== null) first = i;
    else if (first - i >= brk) return first * hop;
  }
}

/** Typical time per syllable in this song: between surely placed words one after the other. */
export function syllablePace(texts: string[], heard: HeardLine[]): number {
  const gaps: number[] = [];
  texts.forEach((text, i) => {
    const words = text.split(/\s+/).filter(Boolean);
    const aligned = heard[i]?.words;
    if (aligned?.length !== words.length) return;
    for (let k = 0; k + 1 < words.length; k++) {
      const [a, b] = [aligned[k], aligned[k + 1]];
      if (a.p >= SURE_WORD && b.p >= SURE_WORD && b.startMs > a.startMs) gaps.push((b.startMs - a.startMs) / syllableCount(words[k]));
    }
  });
  return gaps.length >= 5 ? Math.min(600, Math.max(120, median(gaps))) : DEFAULT_SYLLABLE_MS;
}

/**
 * When each word of a line is sung, inside the line's final time. Words Whisper is sure of stay where
 * it heard them; the others share out the time between them by syllables, or go at the song's pace
 * before the first and after the last sure word, so an unsung stretch is not read as theirs. Each
 * start then moves to a note start nearby. Undefined when Whisper was sure of no word of the line:
 * the app's own estimate (from the notes) is as good then.
 *
 * With the vocal's pitch, a word lasts as long as it is sung (sungUntil): until the next word starts,
 * or where the voice stops before a breath or at the line's end, whatever Whisper's end for it. A
 * sure word Whisper starts a little after the singing resumes from a breath starts with the singing.
 */
export function placeWords(text: string, line: LineTime, notes: MelodyNote[], aligned: AlignedWord[] | undefined, msPerSyllable: number, track?: PitchTrack): LineWord[] | undefined {
  const words = text.split(/\s+/).filter(Boolean);
  const n = words.length;
  if (!n || aligned?.length !== n || line.endMs - line.startMs < n * MIN_WORD_MS) return undefined;
  const counts = words.map(syllableCount);
  const latest = line.endMs - MIN_WORD_MS;
  // Sure words inside the line, in order: one placed before an earlier sure word is dropped.
  const sure: (number | undefined)[] = new Array(n).fill(undefined);
  let last = -Infinity;
  aligned.forEach((w, i) => {
    // A word the forced alignment gives no time at all is squeezed in where it found nothing.
    if (w.p < SURE_WORD || w.endMs <= w.startMs || w.startMs < line.startMs - EARLY_WORD_MS || w.startMs > latest) return;
    const at = Math.max(line.startMs, w.startMs);
    if (at <= last) return;
    sure[i] = last = at;
  });
  const anchors = sure.flatMap((at, i) => (at === undefined ? [] : [i]));
  if (!anchors.length) return undefined;

  const syl = (a: number, b: number) => counts.slice(a, b).reduce((x, y) => x + y, 0);
  const starts: number[] = new Array(n);
  for (const i of anchors) starts[i] = sure[i]!;
  // Before the first sure word: at the song's pace, back from it; never before the line.
  const first = anchors[0];
  for (let i = first - 1; i >= 0; i--) starts[i] = Math.max(line.startMs, starts[first] - syl(i, first) * msPerSyllable);
  // The line starts where singing does: a first word that would start just after it starts with it.
  if (first > 0 && starts[0] - line.startMs <= LINE_START_PULL_MS) starts[0] = line.startMs;
  // Between sure words: by syllables.
  for (let k = 0; k + 1 < anchors.length; k++) {
    const [a, b] = [anchors[k], anchors[k + 1]];
    for (let i = a + 1; i < b; i++) starts[i] = starts[a] + ((starts[b] - starts[a]) * syl(a, i)) / syl(a, b);
  }
  // After the last: at the song's pace, squeezed in when the line ends first.
  const end = anchors.at(-1)!;
  if (end < n - 1) {
    const room = latest - starts[end];
    const want = syl(end, n - 1) * msPerSyllable;
    const scale = want > room ? room / want : 1;
    for (let i = end + 1; i < n; i++) starts[i] = starts[end] + syl(end, i) * msPerSyllable * scale;
  }

  // Onto the notes, keeping the order and the shortest word.
  const onsets = notes.map((x) => x.startMs).filter((ms) => ms >= line.startMs && ms <= latest);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const reach = sure[i] === undefined ? SNAP_GUESS_MS : SNAP_SURE_MS;
    const lo = i ? out[i - 1] + MIN_WORD_MS : line.startMs;
    const hi = latest - (n - 1 - i) * MIN_WORD_MS;
    // Whisper may start a word late, after the breath before it: it starts where the singing does.
    // Only after a sure word (or at the line's start): after a guess, that singing may be the guess's.
    const after = i ? (sure[i - 1] !== undefined ? Math.max(lo, aligned[i - 1].endMs) : undefined) : line.startMs;
    const since = track && sure[i] !== undefined && after !== undefined ? singingSince(track, starts[i], after) : undefined;
    const want = since ?? starts[i];
    const near = onsets.filter((ms) => Math.abs(ms - want) <= reach && ms >= lo && ms <= hi);
    const at = near.length ? near.reduce((x, y) => (Math.abs(y - want) < Math.abs(x - want) ? y : x)) : want;
    out.push(Math.round(Math.min(hi, Math.max(lo, at))));
  }
  return out.map((startMs, i) => {
    const next = i + 1 < n ? out[i + 1] : line.endMs;
    const own = track ? sungUntil(track, startMs, next, sure[i] !== undefined ? aligned[i].endMs : undefined) : sure[i] !== undefined ? aligned[i].endMs : next;
    return { startMs, endMs: Math.round(Math.max(startMs + MIN_WORD_MS, Math.min(next, own))) };
  });
}

// ---------- running it ----------

/** A vocal's line times and how much of its lyrics was heard. */
export interface TimedTake {
  /** Undefined when the lines can't be placed: the planned times stay. */
  lines?: LyricLine[];
  /** Share (0..1) of the lines heard sung (heardShare); undefined when nobody could listen. */
  heard?: number;
  /** Share (0..1) of the words heard sung (wordsHeardShare); undefined when Whisper wrote nothing down. */
  words?: number;
  /** The lines (indexes) not heard sung (linesLeftOut); undefined when Whisper wrote nothing down. */
  leftOut?: number[];
}

/** Times the lines of a song's vocal. Answers undefined, never throws, when it can't. */
export interface LineTimer {
  time(song: Pick<Song, 'lines' | 'durationMs'>, vocals: Uint8Array, language: string): Promise<LyricLine[] | undefined>;
  /** Like time, also saying how well the lyrics were sung. Never throws. Without it, no take is judged. */
  timeTake?(song: Pick<Song, 'lines' | 'durationMs'>, vocals: Uint8Array, language: string): Promise<TimedTake>;
}

/** The lines as heard, with what was heard of the words and which lines were left out, when the words were written down. */
export type Heard = HeardLine[] & { wordsHeard?: number; leftOut?: number[] };

/** Adds what the words written down say about the singing as a whole. */
function judge(heard: Heard, texts: string[], words: HeardWord[]): Heard {
  const share = wordsHeardShare(texts, words);
  if (share !== undefined) heard.wordsHeard = share;
  const leftOut = linesLeftOut(texts, words);
  if (leftOut) heard.leftOut = leftOut;
  return heard;
}

/** Places lines on an audio file; `language` is a Whisper code ("hi"). */
export type Listener = (audioPath: string, texts: string[], language: string, timeoutMs: number) => Promise<Heard>;

/** Where log lines go; the server's log by default. */
export type TimingLog = (message: string) => void;
const toConsole: TimingLog = (message) => console.info(message);

const sec = (ms: number) => (ms / 1000).toFixed(2);

/**
 * One line per lyric line: where Whisper put it, how sure it was, its word starts (s/p) and, when
 * given, where it was placed. For checking a song's timing from the server's log.
 */
export function describeLines(texts: string[], heard: HeardLine[], placed?: LineTime[]): string {
  return texts
    .map((text, i) => {
      const h = heard[i];
      if (!h) return `  ${i} ${JSON.stringify(text)} not heard`;
      const words = h.words?.length ? h.words.map((w) => `${sec(w.startMs)}/${w.p.toFixed(2)}`).join(' ') : '-';
      const at = placed?.[i] ? ` -> placed ${sec(placed[i].startMs)}-${sec(placed[i].endMs)}` : '';
      return `  ${i} ${JSON.stringify(text)} heard ${sec(h.startMs)}-${sec(h.endMs)} score ${h.score.toFixed(2)}${h.unsung ? ' unsung' : ''} words ${words}${at}`;
    })
    .join('\n');
}

/** What Whisper wrote down unprompted: each word and its start (s). */
export function describeWords(words: HeardWord[] | undefined): string {
  return words?.length ? words.map((w) => `${w.text}@${sec(w.startMs)}`).join(' ') : 'nothing';
}

/** What Whisper made of a vocal: each line where the forced alignment put it, and the words it wrote down unprompted. */
export interface Hearing {
  lines: HeardLine[];
  words: HeardWord[];
  /** Where the words were written down, when not everywhere. */
  listened?: LineTime[];
  /** What the script said of the run: the model, the device (mps is the Mac's GPU) and how long each half took. */
  took?: string;
}

/** Which Whisper, where (whisper_align.py's --model, --listen-model and --device; see loadTimingConfig). */
export interface WhisperOptions {
  model?: string;
  listenModel?: string;
  device?: string;
}

/**
 * For one run. Writing down the words is the slow half: with `prior` (each line's time from synced
 * lyrics), Whisper writes them down only around the lines it is unsure of or placed far from their
 * prior, and in the `listen` stretches.
 */
export interface HearOptions {
  prior?: LineTime[];
  listen?: LineTime[];
  /** Only the audio up to here (the rest is a copy the caller times itself). */
  untilMs?: number;
}

/** Runs Whisper on an audio file for these lines; `language` is a Whisper code ("hi"). */
export type Hear = (audioPath: string, texts: string[], language: string, timeoutMs: number, opts?: HearOptions) => Promise<Hearing>;

const span = (t: LineTime): [number, number] => [Math.round(t.startMs), Math.round(t.endMs)];

export function whisperHear(python: string, script: string, whisper: WhisperOptions = {}, log: TimingLog = toConsole): Hear {
  // One at a time: a run takes several CPU cores (or the GPU) and 2 GB.
  let queue: Promise<unknown> = Promise.resolve();
  return (audioPath, texts, language, timeoutMs, opts = {}) => {
    const run = queue.then(async () => {
      const args = [script, audioPath, '--language', language];
      if (whisper.model) args.push('--model', whisper.model);
      if (whisper.listenModel) args.push('--listen-model', whisper.listenModel);
      if (whisper.device) args.push('--device', whisper.device);
      if (opts.prior) args.push('--listen', 'auto');
      if (opts.untilMs) args.push('--until', (opts.untilMs / 1000).toFixed(2));
      const input = { lines: texts, ...(opts.prior ? { prior: opts.prior.map(span), listen: (opts.listen ?? []).map(span) } : {}) };
      // The script's own lines ("[whisper] large-v3 on mps: loaded in ...", a GPU that failed) say where the time went.
      let took = '';
      const stdout = await runPython(python, args, JSON.stringify(input), timeoutMs, (stderr) => {
        took = stderr.split('\n').flatMap((l) => (l.startsWith('[whisper] ') ? [l.slice(10).trim()] : [])).join('; ');
      });
      const { lines, words, listened, heardError } = JSON.parse(stdout) as { lines?: HeardLine[]; words?: HeardWord[]; listened?: [number, number][]; heardError?: string };
      if (!Array.isArray(lines) || lines.length !== texts.length) throw new Error('unexpected answer');
      const where = Array.isArray(listened) ? listened.map(([startMs, endMs]) => ({ startMs, endMs })) : undefined;
      const said = where ? ` (listened at ${where.map((w) => `${sec(w.startMs)}-${sec(w.endMs)}`).join(', ') || 'no stretch'})` : '';
      const why = !words?.length && heardError ? ` (${heardError})` : '';
      log(`[timing] Whisper ${took || 'ran'}; aligned the lines:\n${describeLines(texts, lines)}\n[timing] Whisper heard${said}: ${describeWords(words)}${why}`);
      return { lines, words: Array.isArray(words) ? words : [], ...(where ? { listened: where } : {}), ...(took ? { took } : {}) };
    });
    queue = run.catch(() => {});
    return run;
  };
}

/** The lines as SongTimer wants them: with what Whisper wrote down taken into account. */
export function listenerFrom(hear: Hear): Listener {
  return async (audioPath, texts, language, timeoutMs) => {
    const { lines, words } = await hear(audioPath, texts, language, timeoutMs);
    return judge(words.length ? [...withWords(texts, lines, words)] : [...squeezedUnsung(texts, lines)], texts, words);
  };
}

/** The words sung in a whole vocal, with times; `language` is a Whisper code ("hi"). */
export type HearWordsIn = (audio: Uint8Array, mimeType: string, language: string) => Promise<HeardWord[]>;

/**
 * Lines with no forced alignment: spread evenly over the words heard, and not found (score 0), so
 * withWords places those it finds in the words and the pitch places the rest (placeLines).
 */
export function unaligned(texts: string[], words: HeardWord[]): HeardLine[] {
  const from = words[0]?.startMs ?? 0;
  const to = Math.max(from, words.at(-1)?.endMs ?? 0);
  const step = (to - from) / Math.max(1, texts.length);
  return texts.map((_, i) => ({ startMs: Math.round(from + i * step), endMs: Math.round(from + (i + 1) * step), score: 0 }));
}

/**
 * The lines from the words a speech API heard in the whole vocal (whisper-1: 10-25 s a song), without
 * the forced alignment of the local Whisper (2-2.5 min a song on the server's CPU).
 */
export function wordsListener(hearWords: HearWordsIn, log: TimingLog = toConsole): Listener {
  return async (audioPath, texts, language) => {
    const started = Date.now();
    const words = await hearWords(await readFile(audioPath), 'audio/mpeg', language);
    log(`[timing] whisper-1 in ${((Date.now() - started) / 1000).toFixed(1)} s heard: ${describeWords(words)}`);
    return judge([...withWords(texts, unaligned(texts, words), words)], texts, words);
  };
}

export function whisperListener(python: string, script: string, log: TimingLog = toConsole, whisper: WhisperOptions = {}): Listener {
  return listenerFrom(whisperHear(python, script, whisper, log));
}

/** A placed line with its melody notes (from the pitch) and, where Whisper was sure of some, its words. */
export interface FinishedLine extends LineTime {
  notes: MelodyNote[];
  words?: LineWord[];
}

/** Notes and words for lines placed at `times` (placeLines), kept inside the song. */
export function finishLines(texts: string[], heard: HeardLine[], times: LineTime[], track: PitchTrack, durationMs: number): FinishedLine[] {
  const pace = syllablePace(texts, heard);
  return texts.map((text, i) => {
    const startMs = Math.min(times[i].startMs, durationMs);
    const endMs = Math.min(times[i].endMs, durationMs);
    const notes = segmentNotes(track, startMs, endMs);
    const words = placeWords(text, { startMs, endMs }, notes, heard[i]?.words, pace, track);
    return { startMs, endMs, notes, ...(words ? { words } : {}) };
  });
}

/** Whisper listens twice, each at about the song's own length or more on a busy machine; the first run also downloads the model. */
export const timeoutFor = (durationMs: number) => 240_000 + 8 * durationMs;

/** The pitch of a vocal MP3, from the stem splitter (it gives the pitch only with a split). */
export async function vocalPitch(mp3: string, flac: string, splitter: Pick<StemSplitClient, 'splitAudio'>, ffmpeg: FfmpegRunner = ffmpegRunner()): Promise<PitchTrack> {
  await ffmpeg(['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', mp3, '-ac', '1', '-c:a', 'flac', flac]);
  const { f0 } = await splitter.splitAudio(await readFile(flac), 'audio/flac', { f0: true });
  if (!f0) throw new Error('the stem splitter returned no pitch');
  return new PitchTrack(f0);
}

export class SongTimer implements LineTimer {
  constructor(
    private listen: Listener,
    private splitter: Pick<StemSplitClient, 'splitAudio'>,
    private ffmpeg: FfmpegRunner = ffmpegRunner(),
    private log: TimingLog = toConsole,
  ) {}

  async time(song: Pick<Song, 'lines' | 'durationMs'>, vocals: Uint8Array, language: string): Promise<LyricLine[] | undefined> {
    return (await this.timeTake(song, vocals, language)).lines;
  }

  async timeTake(song: Pick<Song, 'lines' | 'durationMs'>, vocals: Uint8Array, language: string): Promise<TimedTake> {
    let dir: string | undefined;
    let heardOf: number | undefined;
    let wordsOf: number | undefined;
    let leftOut: number[] | undefined;
    try {
      dir = await mkdtemp(join(tmpdir(), 'songmate-timing-'));
      const mp3 = join(dir, 'vocals.mp3');
      await writeFile(mp3, vocals);
      const texts = song.lines.map((l) => l.text);
      // allSettled: the folder has to stay until both are done with it.
      const [heard, track] = await Promise.allSettled([this.listen(mp3, texts, language, timeoutFor(song.durationMs)), this.pitch(mp3, join(dir, 'vocals.flac'))]);
      if (heard.status === 'rejected') throw heard.reason;
      if (track.status === 'rejected') throw track.reason;
      heardOf = heardShare(heard.value);
      wordsOf = heard.value.wordsHeard;
      leftOut = heard.value.leftOut;
      const said = wordsOf === undefined ? '' : `, ${Math.round(wordsOf * 100)}% words heard`;
      const about = `[timing] ${song.lines[0]?.id ?? 'song'}, ${texts.length} lines, ${sec(song.durationMs)} s, ${language}: ${Math.round(heardOf * 100)}% heard${said}`;
      const judged = { heard: heardOf, ...(wordsOf === undefined ? {} : { words: wordsOf }), ...(leftOut ? { leftOut } : {}) };
      const times = placeLines(texts, heard.value, track.value);
      if (!times) {
        this.log(`${about}; not placed:\n${describeLines(texts, heard.value)}`);
        console.warn('[timing] too little singing for these words; keeping the planned times.');
        return judged;
      }
      const finished = finishLines(texts, heard.value, times, track.value, song.durationMs);
      const lines = song.lines.map(({ words: _old, ...l }, i) => ({ ...l, ...finished[i] }));
      this.log(`${about}; lines with the words heard, then placed:\n${describeLines(texts, heard.value, lines)}`);
      return { lines, ...judged };
    } catch (err) {
      console.warn('[timing] keeping the planned times:', err instanceof Error ? err.message : err);
      if (heardOf === undefined) return {};
      return { heard: heardOf, ...(wordsOf === undefined ? {} : { words: wordsOf }), ...(leftOut ? { leftOut } : {}) };
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  private pitch(mp3: string, flac: string): Promise<PitchTrack> {
    return vocalPitch(mp3, flac, this.splitter, this.ffmpeg);
  }
}
