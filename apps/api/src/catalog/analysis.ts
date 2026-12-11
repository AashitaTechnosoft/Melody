/**
 * Turns a catalog song's synced lyrics and vocal pitch track (f0 from the stem splitter) into
 * karaoke lines: timings fitted to the audio, a part per line (male / female / both), melody notes
 * for the pitch lane and scoring, and a key / bpm / language / mood guess. Pure functions, no I/O.
 */
import { hzToMidi } from '../shared.ts';
import type { CatalogVoices, Language, LineWord, LyricLine, MelodyNote, Mood, Part, SectionKind } from '../shared.ts';
import type { SongVoicesGuess } from '../ai/service.ts';
import type { VocalF0 } from '../music/split.ts';
import type { LrcEntry } from './lrclib.ts';

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Pitch outside this is a tracker glitch, not singing. */
const MIN_HZ = 60;
const MAX_HZ = 1400;

/** The vocal f0 as MIDI per frame, with quick voiced-fraction queries. */
export class PitchTrack {
  readonly hopMs: number;
  readonly midi: (number | null)[];
  private voicedPrefix: Int32Array;

  constructor(f0: VocalF0) {
    if (!(f0.hopMs > 0)) throw new Error('Vocal pitch track has no frame rate.');
    this.hopMs = f0.hopMs;
    this.midi = f0.hz.map((hz) => (typeof hz === 'number' && hz >= MIN_HZ && hz <= MAX_HZ ? hzToMidi(hz) : null));
    this.voicedPrefix = new Int32Array(this.midi.length + 1);
    for (let i = 0; i < this.midi.length; i++) this.voicedPrefix[i + 1] = this.voicedPrefix[i] + (this.midi[i] === null ? 0 : 1);
  }

  get durationMs(): number {
    return this.midi.length * this.hopMs;
  }

  /** Frame index range [i0, i1) covering [startMs, endMs). */
  private range(startMs: number, endMs: number): [number, number] {
    const i0 = Math.max(0, Math.ceil(startMs / this.hopMs));
    const i1 = Math.min(this.midi.length, Math.ceil(endMs / this.hopMs));
    return [i0, Math.max(i0, i1)];
  }

  /** 0..1 share of voiced frames in [startMs, endMs); 0 outside the track. */
  voicedFraction(startMs: number, endMs: number): number {
    const [i0, i1] = this.range(startMs, endMs);
    const total = Math.max(1, Math.round((endMs - startMs) / this.hopMs));
    return (this.voicedPrefix[i1] - this.voicedPrefix[i0]) / total;
  }

  /** MIDI values of the voiced frames in [startMs, endMs). */
  values(startMs: number, endMs: number): number[] {
    const [i0, i1] = this.range(startMs, endMs);
    const out: number[] = [];
    for (let i = i0; i < i1; i++) if (this.midi[i] !== null) out.push(this.midi[i]!);
    return out;
  }

  /** End time of the last voiced frame in [startMs, endMs), if any. */
  lastVoicedEndMs(startMs: number, endMs: number): number | undefined {
    const [i0, i1] = this.range(startMs, endMs);
    for (let i = i1 - 1; i >= i0; i--) if (this.midi[i] !== null) return (i + 1) * this.hopMs;
    return undefined;
  }
}

// ---------- timing ----------

/** No sung line lasts longer than this; beyond it the LRC's next timestamp is after an instrumental. */
export const MAX_LINE_MS = 12_000;
/** Kept after the last voiced frame of a line for the note's decay. */
const LINE_TAIL_MS = 250;
const MIN_LINE_MS = 600;

/**
 * How well lyric line starts fit the vocal: singing right after each start, less just before it; a
 * line outside the song counts 0. Higher is better; roughly -0.5..1.
 */
export function alignmentScore(entries: LrcEntry[], track: PitchTrack, offsetMs: number): number {
  let sum = 0;
  let n = 0;
  for (const e of entries) {
    if (!e.text) continue;
    const s = e.startMs + offsetMs;
    n++;
    // A line shifted out of the song is a miss: else dropping the lines that fit worst would win.
    if (s < 0 || s > track.durationMs) continue;
    sum += track.voicedFraction(s, s + 1500) - 0.5 * track.voicedFraction(s - 600, s - 100);
  }
  return n ? sum / n : -1;
}

/** Shifts up to this are common (a video's intro, a release's longer one); a shift beyond needs more proof. */
const NEAR_SHIFT_MS = 20_000;
/** How much better than no shift a near shift must fit, and a far one (also better than every near one by NEAR_MARGIN). */
const NEAR_MARGIN = 0.05;
const FAR_MARGIN = 0.1;

/**
 * The shift (ms, added to every LRC time) that best fits the lyrics to this audio: video versions
 * often add an intro, and an LRC timed to a release with a longer one is late by as much. Searches
 * ±60 s at 50 ms (a few thousand alignmentScore calls, each O(lines): milliseconds); stays at 0 unless
 * a shift is clearly better. A shift beyond ±20 s must win by more, and beat every near one too, so a
 * song whose tune repeats does not jump a verse on a small edge. alignmentScore only sees where the
 * vocal has pitch, so a vocal stem voiced almost throughout (music bleeding in through the interludes)
 * fits every shift about as well and keeps 0: there sync.ts, which hears the words, has to move it.
 */
export function bestOffset(entries: LrcEntry[], track: PitchTrack, maxShiftMs = 60_000): { offsetMs: number; score: number } {
  const step = Math.max(track.hopMs, 50);
  const zero = alignmentScore(entries, track, 0);
  let near = { offsetMs: 0, score: zero };
  let far = { offsetMs: 0, score: -Infinity };
  for (let o = -Math.floor(maxShiftMs / step) * step; o <= maxShiftMs; o += step) {
    const score = alignmentScore(entries, track, o);
    if (Math.abs(o) <= NEAR_SHIFT_MS) {
      if (score > near.score) near = { offsetMs: o, score };
    } else if (score > far.score) far = { offsetMs: o, score };
  }
  if (far.score - zero > FAR_MARGIN && far.score - near.score > NEAR_MARGIN) return far;
  return near.score - zero > NEAR_MARGIN ? near : { offsetMs: 0, score: zero };
}

export interface TimedText {
  text: string;
  startMs: number;
  endMs: number;
  /** Measured word times (from the entry), inside [startMs, endMs]. */
  words?: LineWord[];
}

/**
 * An entry's word times fitted to its line's final [startMs, endMs] (after any shift): words that end
 * past the line are cut at its end, the last word is held to the end; none at all when a word would
 * start outside the line or they no longer fit.
 */
export function fitWords(words: LineWord[] | undefined, shiftMs: number, startMs: number, endMs: number): LineWord[] | undefined {
  if (!words?.length) return undefined;
  const out = words.map((w) => ({ startMs: Math.round(w.startMs + shiftMs), endMs: Math.min(endMs, Math.round(w.endMs + shiftMs)) }));
  if (out.some((w) => w.startMs < startMs || w.startMs >= endMs || w.endMs < w.startMs)) return undefined;
  // The last syllable is held until the line ends.
  out[out.length - 1].endMs = endMs;
  return out;
}

/**
 * Line timings: start from the LRC (+ offset); end at the next timestamp, capped at MAX_LINE_MS and
 * trimmed to where the vocal goes unvoiced. Measured word times stay with their line, cut to it.
 */
export function timeLines(entries: LrcEntry[], track: PitchTrack, songMs: number, offsetMs = 0): TimedText[] {
  const out: TimedText[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e.text) continue;
    const startMs = Math.round(e.startMs + offsetMs);
    if (startMs < 0 || startMs >= songMs - MIN_LINE_MS) continue;
    const next = entries[i + 1] ? entries[i + 1].startMs + offsetMs : songMs;
    let endMs = Math.min(next, startMs + MAX_LINE_MS, songMs);
    const lastVoiced = track.lastVoicedEndMs(startMs, endMs);
    if (lastVoiced === undefined) endMs = Math.min(endMs, startMs + 5000);
    else if (lastVoiced + LINE_TAIL_MS < endMs) endMs = Math.max(startMs + MIN_LINE_MS, lastVoiced + LINE_TAIL_MS);
    endMs = Math.round(Math.min(endMs, next, songMs));
    if (endMs <= startMs) continue;
    const words = fitWords(e.words, offsetMs, startMs, endMs);
    out.push(words ? { text: e.text, startMs, endMs, words } : { text: e.text, startMs, endMs });
  }
  return out;
}

// ---------- sections ----------

const normText = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Repeated lines are the chorus, the rest verse; a lone line set apart at the very start / end is intro / outro. */
export function assignSections(lines: TimedText[]): SectionKind[] {
  const counts = new Map<string, number>();
  for (const l of lines) counts.set(normText(l.text), (counts.get(normText(l.text)) ?? 0) + 1);
  const sections: SectionKind[] = lines.map((l) => ((counts.get(normText(l.text)) ?? 0) > 1 ? 'chorus' : 'verse'));
  const GAP = 8000;
  if (lines.length >= 4) {
    if (sections[0] === 'verse' && lines[1].startMs - lines[0].endMs >= GAP) sections[0] = 'intro';
    const n = lines.length - 1;
    if (sections[n] === 'verse' && lines[n].startMs - lines[n - 1].endMs >= GAP) sections[n] = 'outro';
  }
  return sections;
}

// ---------- parts ----------

/**
 * Solo songs: a vocal whose median is below this is a man's. Film singing sits much higher than
 * speech (male playback singers mostly A3–E4, female mostly E4–C6), so the speech-style 165 Hz
 * split would call almost every male singer female. A known singer's name overrides this.
 */
export const SOLO_SPLIT_HZ = 300;
const SOLO_SPLIT_MIDI = hzToMidi(SOLO_SPLIT_HZ);

export interface PartHint {
  /** Genders of the singers named in the title / artist (empty: unknown). */
  genders: ('male' | 'female')[];
}

export interface PartResult {
  parts: Part[];
  isDuet: boolean;
  /** The lead's gender for solo songs (it names the vocal track); for duets, `male`. */
  singer: 'male' | 'female';
}

/** Splits sorted values into a low and high group maximising between-group variance (each ≥ minSize). */
function twoGroups(values: number[], minSize: number): { low: number; high: number } | undefined {
  const s = [...values].sort((a, b) => a - b);
  let best: { low: number; high: number; score: number } | undefined;
  for (let k = minSize; k <= s.length - minSize; k++) {
    const lo = s.slice(0, k);
    const hi = s.slice(k);
    const ml = lo.reduce((a, b) => a + b, 0) / lo.length;
    const mh = hi.reduce((a, b) => a + b, 0) / hi.length;
    const score = lo.length * hi.length * (mh - ml) ** 2;
    if (!best || score > best.score) best = { low: ml, high: mh, score };
  }
  return best && { low: best.low, high: best.high };
}

/**
 * Who sings each line, from the vocal pitch: a duet shows two clusters of line pitches several
 * semitones apart (low = male, high = female); a line with plenty of both is `both`. Solo songs
 * get `both` on every line (like generated solo songs) so any singer choice scores them; the
 * lead's gender is in `singer`.
 */
export function detectParts(lines: TimedText[], track: PitchTrack, hint: PartHint = { genders: [] }): PartResult {
  const values = lines.map((l) => track.values(l.startMs, l.endMs));
  const medians = values.map((v) => (v.length >= 5 ? median(v) : null));
  const known = medians.filter((m): m is number => m !== null);
  const all = values.flat();
  const soloSinger = (): 'male' | 'female' => {
    if (hint.genders.length === 1) return hint.genders[0];
    return all.length && median(all) >= SOLO_SPLIT_MIDI ? 'female' : 'male';
  };
  const solo = (): PartResult => ({ parts: lines.map(() => 'both'), isDuet: false, singer: soloSinger() });

  const bothNamed = hint.genders.includes('male') && hint.genders.includes('female');
  if (hint.genders.length === 1 || known.length < 4) return solo();
  const groups = twoGroups(known, Math.max(2, Math.ceil(known.length * 0.15)));
  if (!groups) return solo();
  const gap = groups.high - groups.low;
  // With a man and a woman named, a smaller gap will do; otherwise the groups must sit on either side of the split too.
  const looksLikeDuet = bothNamed ? gap >= 3.5 : gap >= 6 && groups.low < SOLO_SPLIT_MIDI && groups.high > SOLO_SPLIT_MIDI;
  if (!looksLikeDuet) return solo();

  const mid = (groups.low + groups.high) / 2;
  const parts: (Part | null)[] = values.map((v, i) => {
    if (medians[i] === null) return null;
    const lowShare = v.filter((x) => x < mid).length / v.length;
    if (lowShare >= 0.25 && lowShare <= 0.75) return 'both';
    return lowShare > 0.75 ? 'male' : 'female';
  });
  // Lines with too little pitch take their neighbour's part.
  for (let i = 0; i < parts.length; i++) if (parts[i] === null) parts[i] = parts[i - 1] ?? null;
  for (let i = parts.length - 1; i >= 0; i--) if (parts[i] === null) parts[i] = parts[i + 1] ?? 'both';
  const final = parts as Part[];
  const males = final.filter((p) => p === 'male').length;
  const females = final.filter((p) => p === 'female').length;
  if (males < 2 || females < 2) return solo();
  return { parts: final, isDuet: true, singer: 'male' };
}

// ---------- melody notes ----------

/** Shortest note kept (shorter runs are slides and ornaments). */
export const MIN_NOTE_MS = 120;
/** A frame within this many semitones of the run so far continues the note. */
const NOTE_TOLERANCE = 0.8;
/** Unvoiced frames tolerated inside a note (consonants). */
const MAX_GAP_MS = 40;
/** Same-semitone notes closer than this are merged. */
const MERGE_GAP_MS = 150;
/** A short note this far from both neighbours is an octave error of the tracker. */
const BLIP_SEMITONES = 10;
const BLIP_MAX_MS = 300;

/** Melody notes in [startMs, endMs): stable pitch runs ≥ 120 ms, rounded to semitones, merged and de-blipped. */
export function segmentNotes(track: PitchTrack, startMs: number, endMs: number): MelodyNote[] {
  const hop = track.hopMs;
  const i0 = Math.max(0, Math.ceil(startMs / hop));
  const i1 = Math.min(track.midi.length, Math.ceil(endMs / hop));
  const maxGap = Math.max(1, Math.round(MAX_GAP_MS / hop));
  const raw: MelodyNote[] = [];
  let cur: { start: number; end: number; vals: number[] } | null = null;
  let gap = 0;
  const close = () => {
    if (cur && (cur.end - cur.start + 1) * hop >= MIN_NOTE_MS) {
      raw.push({ midi: Math.round(median(cur.vals)), startMs: Math.round(cur.start * hop), durMs: Math.round((cur.end - cur.start + 1) * hop) });
    }
    cur = null;
    gap = 0;
  };
  for (let i = i0; i < i1; i++) {
    const v = track.midi[i];
    if (v === null) {
      if (cur && ++gap > maxGap) close();
      continue;
    }
    if (cur && Math.abs(v - median(cur.vals.slice(-8))) <= NOTE_TOLERANCE) {
      cur.vals.push(v);
      cur.end = i;
      gap = 0;
    } else {
      close();
      cur = { start: i, end: i, vals: [v] };
    }
  }
  close();

  const merge = (notes: MelodyNote[]) => {
    const out: MelodyNote[] = [];
    for (const n of notes) {
      const last = out.at(-1);
      if (last && last.midi === n.midi && n.startMs - (last.startMs + last.durMs) <= MERGE_GAP_MS) {
        last.durMs = n.startMs + n.durMs - last.startMs;
      } else out.push({ ...n });
    }
    return out;
  };
  const merged = merge(raw);
  const kept = merged.filter((n, i) => {
    if (n.durMs > BLIP_MAX_MS) return true;
    const near = [merged[i - 1], merged[i + 1]].filter(Boolean);
    return !near.length || near.some((m) => Math.abs(m.midi - n.midi) < BLIP_SEMITONES);
  });
  return merge(kept);
}

// ---------- key / bpm ----------

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function correlation(a: number[], b: number[]): number {
  const ma = a.reduce((x, y) => x + y, 0) / a.length;
  const mb = b.reduce((x, y) => x + y, 0) / b.length;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** Krumhansl–Schmuckler key from the melody's duration-weighted pitch classes, e.g. "C# minor". */
export function estimateKey(notes: MelodyNote[], fallback = 'C major'): string {
  const hist = new Array<number>(12).fill(0);
  for (const n of notes) hist[((n.midi % 12) + 12) % 12] += n.durMs;
  if (!hist.some((v) => v > 0)) return fallback;
  let best = { score: -Infinity, key: fallback };
  for (let tonic = 0; tonic < 12; tonic++) {
    const rotated = hist.map((_, i) => hist[(i + tonic) % 12]);
    for (const [profile, mode] of [
      [MAJOR_PROFILE, 'major'],
      [MINOR_PROFILE, 'minor'],
    ] as const) {
      const score = correlation(rotated, [...profile]);
      if (score > best.score) best = { score, key: `${NOTE_NAMES[tonic]} ${mode}` };
    }
  }
  return best.key;
}

/**
 * Rough tempo from the periodicity of note onsets (60–160 BPM). Vocal onsets are a weak beat
 * signal, so this is a guess; `fallback` when there are too few notes.
 */
export function estimateBpm(notes: MelodyNote[], fallback = 90): number {
  if (notes.length < 24) return fallback;
  const RES = 20;
  const end = Math.max(...notes.map((n) => n.startMs)) + 1000;
  const sig = new Float32Array(Math.ceil(end / RES));
  for (const n of notes) {
    const c = n.startMs / RES;
    for (let d = -4; d <= 4; d++) {
      const i = Math.round(c) + d;
      if (i >= 0 && i < sig.length) sig[i] += Math.exp(-(d * d) / 4);
    }
  }
  let best = { bpm: fallback, score: 0 };
  const scores: number[] = [];
  for (let bpm = 60; bpm <= 160; bpm++) {
    const lag = 60_000 / bpm / RES;
    let s = 0;
    for (let i = 0; i + lag * 2 < sig.length; i++) {
      // The beat and its double both count, so a half-tempo match doesn't win.
      s += sig[i] * (sig[Math.round(i + lag)] + 0.5 * sig[Math.round(i + lag * 2)]);
    }
    scores.push(s);
    if (s > best.score) best = { bpm, score: s };
  }
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  return best.score > mean * 1.15 ? Math.max(40, Math.min(220, best.bpm)) : fallback;
}

// ---------- language / mood ----------

const ENGLISH = new Set('the you and i me my is are to of in it your we be that this with for on all so can don\'t i\'m baby love know never just what when like oh yeah tonight heart'.split(' '));
const HINDI = new Set('hai hain main mein tu tum tere tera teri mera meri mere ke ki ka ko se na nahi nahin dil ho hum jo bhi yeh ye woh wo kya kar karke jaana pyaar pyar ishq sanam mujhe tujhe raha rahe rahi hoon hun hu aur abhi kabhi zindagi saath bin yaara yaar'.split(' '));
const PUNJABI = new Set('tenu menu mainu tainu sanu vich nu kudi kudiye ve sohneya nal naal pind kithe kive jatt jatti hoya laiyan'.split(' '));

/** The lyrics' language: script first, then common words for romanised text. */
export function guessLanguage(texts: string[], fallback: Language = 'hindi'): Language {
  const all = texts.join(' ');
  const letters = all.replace(/[^\p{L}]/gu, '');
  if (!letters) return fallback;
  if ((all.match(/[਀-੿]/g)?.length ?? 0) > letters.length * 0.3) return 'punjabi';
  if ((all.match(/[ऀ-ॿ]/g)?.length ?? 0) > letters.length * 0.3) return 'hindi';
  const words = all.toLowerCase().split(/[^a-z']+/).filter(Boolean);
  let en = 0;
  let hi = 0;
  let pa = 0;
  for (const w of words) {
    if (ENGLISH.has(w)) en++;
    if (HINDI.has(w)) hi++;
    if (PUNJABI.has(w)) pa++;
  }
  if (pa >= 4 && pa > hi * 0.35) return 'punjabi';
  if (en + hi === 0) return fallback;
  if (en > (en + hi) * 0.7) return 'english';
  if (en > (en + hi) * 0.2) return 'hinglish';
  return 'hindi';
}

const MOOD_WORDS: [Mood, string[]][] = [
  ['sad', ['dard', 'tanha', 'tanhai', 'judaa', 'juda', 'alvida', 'aansu', 'aansoo', 'rona', 'roye', 'dukh', 'bewafa', 'zakhm', 'toota', 'tadap', 'gham', 'akela', 'cry', 'tears', 'goodbye', 'lonely', 'broken']],
  ['energetic', ['nach', 'naach', 'nacho', 'party', 'dance', 'jhoom', 'masti', 'balle', 'dhol', 'bhangra', 'shor']],
  ['happy', ['khushi', 'muskura', 'hasi', 'hansi', 'happy', 'smile', 'mubarak']],
  ['romantic', ['pyaar', 'pyar', 'ishq', 'mohabbat', 'sanam', 'jaan', 'dil', 'love', 'saath', 'chahat', 'hamsafar']],
];

/** A mood from the lyrics' words (sad beats romantic), else from the tempo; Bollywood defaults to romantic. */
export function guessMood(texts: string[], bpm: number): Mood {
  const words = texts.join(' ').toLowerCase().split(/[^\p{L}]+/u);
  const score = (list: string[]) => words.filter((w) => list.some((k) => w.startsWith(k))).length;
  const counts = MOOD_WORDS.map(([mood, list]) => ({ mood, n: score(list) }));
  const sad = counts.find((c) => c.mood === 'sad')!.n;
  if (sad >= 3) return 'sad';
  const top = counts.reduce((a, b) => (b.n > a.n ? b : a));
  if (top.n >= 3) return top.mood;
  return bpm >= 125 ? 'energetic' : 'romantic';
}

// ---------- verification ----------

/**
 * The verification layer: the pitch's answer (who sings, and so whose each line is) checked against
 * what the song's details say (AiService.whoSings). Agreeing, the song is verified. Otherwise:
 * - the details name one singer: the song becomes that singer's solo (every line `both`, as solos are),
 *   since film men often sing high enough to pass for a woman, and a duet split from the pitch of one
 *   voice is noise. Unverified, so the user is asked to confirm.
 * - the details say duet but the pitch heard one voice (the two sing close together): the pitch's
 *   solo stays, since nothing here says whose lines are whose; unverified with `expected: 'duet'`. The
 *   importer then asks the AI whose each line is (withGuessedParts); without an answer the user is
 *   asked to mark the lines.
 * - no answer from the details: the pitch's, unverified.
 * Singers' names come from the details, else from the title (`titleNames`).
 */
export function checkVoices(
  pitch: Pick<CatalogAnalysis, 'lines' | 'isDuet' | 'singer'>,
  guess: SongVoicesGuess | null,
  titleNames: string[] = [],
): { lines: LyricLine[]; isDuet: boolean; singer: 'male' | 'female'; voices: CatalogVoices } {
  const singers = guess?.singers.length ? guess.singers.map((s) => s.name) : titleNames;
  const heard = pitch.isDuet ? 'duet' : pitch.singer;
  const keep = { lines: pitch.lines, isDuet: pitch.isDuet, singer: pitch.singer };
  if (!guess) return { ...keep, voices: { kind: heard, singers, verified: false } };
  if (guess.kind === heard) return { ...keep, voices: { kind: heard, singers, verified: true } };
  if (guess.kind !== 'duet') {
    const lines = pitch.lines.map((l) => ({ ...l, part: 'both' as const }));
    return { lines, isDuet: false, singer: guess.kind, voices: { kind: guess.kind, singers, verified: false } };
  }
  return { ...keep, voices: { kind: heard, singers, verified: false, expected: 'duet' } };
}

/**
 * A duet the pitch couldn't split (checkVoices gave `expected: 'duet'`), with each line's singer as the
 * AI guessed it (AiService.duetLines): a duet, still unverified, so the user is asked to check the lines.
 */
export function withGuessedParts<T extends ReturnType<typeof checkVoices>>(checked: T, parts: Part[]): T {
  if (checked.voices.expected !== 'duet' || parts.length !== checked.lines.length) return checked;
  if (!parts.includes('male') || !parts.includes('female')) return checked;
  const lines = checked.lines.map((l, i) => ({ ...l, part: parts[i] }));
  return { ...checked, lines, isDuet: true, voices: { kind: 'duet', singers: checked.voices.singers, verified: false } };
}

// ---------- everything ----------

export interface CatalogAnalysis {
  lines: LyricLine[];
  isDuet: boolean;
  singer: 'male' | 'female';
  key: string;
  bpm: number;
  language: Language;
  mood: Mood;
  /** Index into the candidates of the lyrics used, and the shift applied to them. */
  candidate: number;
  offsetMs: number;
}

/** 0..1: how much of the lyrics is in Latin letters (romanised). */
export const latinShare = (texts: string[]): number => {
  const text = texts.join('');
  const letters = text.replace(/[^\p{L}]/gu, '');
  return letters ? (text.match(/[A-Za-z]/g)?.length ?? 0) / letters.length : 0;
};

export interface CatalogInput {
  songId: string;
  candidates: LrcEntry[][];
  f0: VocalF0;
  durationMs: number;
  hint?: PartHint;
  aligned?: boolean;
}

/**
 * A line timed from the vocal (sync.ts): `from` is the line of the picked lyrics it is (or repeats),
 * whose section it takes.
 */
export interface RetimedText extends TimedText {
  from: number;
  notes?: MelodyNote[];
  words?: LineWord[];
}

/** The lyrics that fit the vocal best (romanised ones by a nose, as the app shows them), with their LRC times. */
export function pickLyrics(input: CatalogInput): { timed: TimedText[]; candidate: number; offsetMs: number } {
  const track = new PitchTrack(input.f0);
  const songMs = input.durationMs > 0 ? input.durationMs : track.durationMs;
  let pick: { i: number; offsetMs: number; score: number } | undefined;
  input.candidates.forEach((entries, i) => {
    if (entries.filter((e) => e.text).length < 4) return;
    // Times worked out from this very vocal need no shift.
    const { offsetMs, score } = input.aligned ? { offsetMs: 0, score: alignmentScore(entries, track, 0) } : bestOffset(entries, track);
    const adjusted = score + 0.03 * latinShare(entries.map((e) => e.text));
    if (!pick || adjusted > pick.score) pick = { i, offsetMs, score: adjusted };
  });
  if (!pick) throw new Error('The lyrics found for this song are too short to use.');

  const timed = timeLines(input.candidates[pick.i], track, songMs, pick.offsetMs);
  if (timed.length < 4) throw new Error('The lyrics found for this song do not fit its audio.');
  return { timed, candidate: pick.i, offsetMs: pick.offsetMs };
}

/**
 * Picks the lyrics, times them (from the LRC, or as `retimed` from the vocal) and works out parts,
 * notes, key, bpm, language and mood.
 */
export function analyseCatalogSong(input: CatalogInput, retimed?: RetimedText[]): CatalogAnalysis {
  const track = new PitchTrack(input.f0);
  const pick = pickLyrics(input);
  // Sections come from the lyrics as written: a song sung twice is not all chorus.
  const written = assignSections(pick.timed);
  const timed: RetimedText[] = retimed?.length ? retimed : pick.timed.map((t, i) => ({ ...t, from: i }));
  const parts = detectParts(timed, track, input.hint);
  const lines: LyricLine[] = timed.map((t, i) => ({
    id: `${input.songId}-l${i}`,
    section: written[t.from] ?? 'verse',
    text: t.text,
    part: parts.parts[i],
    startMs: t.startMs,
    endMs: t.endMs,
    notes: t.notes ?? segmentNotes(track, t.startMs, t.endMs),
    ...(t.words ? { words: t.words } : {}),
  }));
  const notes = lines.flatMap((l) => l.notes);
  const bpm = estimateBpm(notes);
  const texts = lines.map((l) => l.text);
  return {
    lines,
    isDuet: parts.isDuet,
    singer: parts.singer,
    key: estimateKey(notes),
    bpm,
    language: guessLanguage(texts),
    mood: guessMood(texts, bpm),
    candidate: pick.candidate,
    offsetMs: pick.offsetMs,
  };
}
