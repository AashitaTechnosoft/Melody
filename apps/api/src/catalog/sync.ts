/**
 * Catalog songs timed line by line and word by word from their separated vocal, like a karaoke app.
 * The synced lyrics (LRCLIB) say what is sung and roughly when; the vocal says exactly when:
 *
 *  1. The LRC, shifted by one best-fit offset (analysis.ts), is the prior. It is often timed to
 *     another release: a few seconds off, drifting, with lines missing or extra.
 *  2. Singing the LRC leaves without lines is checked against the sung parts that have lines (the
 *     pitch, findRepeats): a video that holds the song twice, a chorus sung once more. The lines there
 *     are copied over. A copy that sounds the same as its source (the same recording) is timed from it.
 *  3. Whisper aligns the other lines on the vocal and writes down what it hears (music/timing.ts).
 *     Lines it heard, or placed surely near their prior, go there; the rest keep the prior (withPrior).
 *  4. Words Whisper heard where no line is sung become lines too, when they are lines of the song
 *     (heardExtras): an LRC that leaves out the first time a line is sung.
 *  5. placeLines moves each line onto a sung phrase start and placeWords times its words; lines that
 *     turn out not to be sung are dropped.
 *
 * Timing never fails an import: whatever goes wrong with Whisper, the prior stays, moved onto the
 * singing, and a sync score (the share of lines that start where singing does) goes to the log.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syllableCount } from '../shared.ts';
import type { LineWord, MelodyNote } from '../shared.ts';
import { matchWords, type HeardWord } from '../music/heard-words.ts';
import {
  FOUND_SCORE,
  HEARD_SHARE,
  describeLines,
  finishLines,
  heardWords,
  placeLines,
  timeoutFor,
  withWords,
  type Hear,
  type HeardLine,
  type LineTime,
  type TimingLog,
} from '../music/timing.ts';
import type { PitchTrack, TimedText } from './analysis.ts';

// ---------- repeats (pure) ----------

/** The pitch is compared in frames this long: fine enough for a line, coarse enough to search fast. */
const FRAME_MS = 100;
/** Singing this close before or after a line is that line's. */
const COVER_BEFORE_MS = 500;
const COVER_AFTER_MS = 1000;
/** Uncovered singing with breaks shorter than this is one stretch; a stretch with less singing is a stray sound. */
const STRETCH_GAP_MS = 3000;
const MIN_STRETCH_SUNG_MS = 4000;
/** A long stretch is matched piece by piece, so a release with an extra verse still finds its repeated chorus. */
const CHUNK_MS = 30_000;
/** A repeat is at least this far from what it repeats. */
const MIN_LAG_MS = 3000;
/**
 * Share of frames with the same note (within a semitone) for a stretch to repeat another. Measured on
 * a video that holds the song twice: 0.87 at the true lag, 0.35 and less anywhere else.
 */
const REPEAT_SIM = 0.6;
/**
 * A repeat is the same recording when this share of its pitch frames is within SAME_SEMITONES of the
 * source, frame by frame: its lines are timed from the ones it repeats, without Whisper. Measured: a
 * video's second copy of the song 0.89 to 0.94; another line sung to the same tune 0.38.
 */
const SAME_SIM = 0.8;
const SAME_SEMITONES = 0.25;
/** The part a repeat's source must have lines on (else it is an interlude matching an interlude). */
const SOURCE_COVERED = 0.5;

export interface Repeat {
  startMs: number;
  endMs: number;
  /** The stretch sounds like the one this much earlier (or later, when negative). */
  lagMs: number;
  /** Share of the frames sung on the same note (0..1). */
  similarity: number;
  /** It is the same recording as its source, not only the same tune. */
  same: boolean;
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** The pitch in FRAME_MS frames: the median note where at least half the frame is sung. */
function pitchFrames(track: PitchTrack): (number | null)[] {
  const per = Math.max(1, Math.round(FRAME_MS / track.hopMs));
  const out: (number | null)[] = [];
  for (let i = 0; i * per < track.midi.length; i++) {
    const sung = track.midi.slice(i * per, (i + 1) * per).filter((v): v is number => v !== null);
    out.push(sung.length * 2 >= per ? median(sung) : null);
  }
  return out;
}

/** Share of the frames in [a, b) sung on the same note as `lag` frames earlier; with how many were compared. */
function similarity(f: (number | null)[], a: number, b: number, lag: number, semitones = 1): { sim: number; n: number } {
  let same = 0;
  let n = 0;
  for (let i = Math.max(a, lag); i < Math.min(b, f.length + lag, f.length); i++) {
    const x = f[i];
    const y = f[i - lag];
    if (x === null && y === null) continue;
    n++;
    if (x !== null && y !== null && Math.abs(x - y) < semitones) same++;
  }
  return { sim: n ? same / n : 0, n };
}

/**
 * Stretches of singing that no line covers but that sound like a stretch that has lines: where to
 * copy lines to. Adjacent pieces with the same lag are one repeat.
 */
export function findRepeats(lines: LineTime[], track: PitchTrack): Repeat[] {
  const f = pitchFrames(track);
  const n = f.length;
  const covered = coveredFrames(lines, n);
  // Prefix sums of sung frames, and of sung frames with a line, to check a source quickly.
  const sung = new Int32Array(n + 1);
  const sungCovered = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    sung[i + 1] = sung[i] + (f[i] !== null ? 1 : 0);
    sungCovered[i + 1] = sungCovered[i] + (f[i] !== null && covered[i] ? 1 : 0);
  }

  const stretches = uncoveredFrames(f, covered);
  const chunk = CHUNK_MS / FRAME_MS;
  const minLag = MIN_LAG_MS / FRAME_MS;
  const found: Repeat[] = [];
  for (const [a, b] of stretches) {
    if ((sung[b] - sung[a]) * FRAME_MS < MIN_STRETCH_SUNG_MS) continue;
    const pieces = Math.ceil((b - a) / chunk);
    for (let k = 0; k < pieces; k++) {
      const s = a + Math.floor(((b - a) * k) / pieces);
      const e = a + Math.floor(((b - a) * (k + 1)) / pieces);
      let best: { lag: number; sim: number } | undefined;
      for (let lag = -(n - 1); lag < n; lag++) {
        if (Math.abs(lag) < minLag) continue;
        const from = Math.max(0, s - lag);
        const to = Math.min(n, e - lag);
        // Most of the piece has to fall inside the song, and the source has to be sung to lines.
        if (to - from < 0.8 * (e - s)) continue;
        const sourceSung = sung[to] - sung[from];
        if (!sourceSung || (sungCovered[to] - sungCovered[from]) / sourceSung < SOURCE_COVERED) continue;
        const { sim, n: compared } = similarity(f, s, e, lag);
        if (compared >= 0.3 * (e - s) && (!best || sim > best.sim)) best = { lag, sim };
      }
      if (!best || best.sim < REPEAT_SIM) continue;
      const { lagMs, same } = refineLag(track, s * FRAME_MS, e * FRAME_MS, best.lag * FRAME_MS);
      found.push({ startMs: s * FRAME_MS, endMs: e * FRAME_MS, lagMs, similarity: best.sim, same });
    }
  }
  // Pieces of one copy are one repeat, also across a piece that did not match on its own (an
  // interlude, whose source has no lines) when it is the same recording there too.
  const out: Repeat[] = [];
  for (const r of found) {
    const last = out.at(-1);
    const near = last && Math.abs(last.lagMs - r.lagMs) <= 2 * track.hopMs && r.startMs - last.endMs <= CHUNK_MS;
    const bridged = near && (r.startMs === last.endMs || (last.same && r.same && sameAt(track, last.endMs, r.startMs, r.lagMs)));
    if (last && bridged) {
      last.endMs = r.endMs;
      last.similarity = Math.min(last.similarity, r.similarity);
    } else out.push({ ...r });
  }
  // Judged as a whole: a piece that is mostly a quiet interlude says little on its own.
  for (const r of out) r.same = sameAt(track, r.startMs, r.endMs, r.lagMs);
  return out;
}

/** The stretch is the same recording as the one `lagMs` earlier: the pitch matches frame by frame. */
function sameAt(track: PitchTrack, startMs: number, endMs: number, lagMs: number): boolean {
  const hop = track.hopMs;
  return similarity(track.midi, Math.round(startMs / hop), Math.round(endMs / hop), Math.round(lagMs / hop), SAME_SEMITONES).sim >= SAME_SIM;
}

/** Runs [a, b) of frames sung where no line is, joined across short breaks. */
function uncoveredFrames(f: (number | null)[], covered: Uint8Array): [number, number][] {
  const out: [number, number][] = [];
  const gap = STRETCH_GAP_MS / FRAME_MS;
  for (let i = 0; i < f.length; i++) {
    if (f[i] === null || covered[i]) continue;
    const last = out.at(-1);
    if (last && i - last[1] < gap) last[1] = i + 1;
    else out.push([i, i + 1]);
  }
  return out;
}

function coveredFrames(lines: LineTime[], n: number): Uint8Array {
  const covered = new Uint8Array(n);
  for (const l of lines) covered.fill(1, Math.max(0, Math.floor((l.startMs - COVER_BEFORE_MS) / FRAME_MS)), Math.min(n, Math.ceil((l.endMs + COVER_AFTER_MS) / FRAME_MS)));
  return covered;
}

/** Stretches of singing (at least `minSungMs` of it) that no line covers. */
export function unlined(lines: LineTime[], track: PitchTrack, minSungMs = MIN_STRETCH_SUNG_MS): LineTime[] {
  const f = pitchFrames(track);
  return uncoveredFrames(f, coveredFrames(lines, f.length))
    .filter(([a, b]) => f.slice(a, b).filter((v) => v !== null).length * FRAME_MS >= minSungMs)
    .map(([a, b]) => ({ startMs: a * FRAME_MS, endMs: b * FRAME_MS }));
}

/** The lag to the pitch track's own frame, within a frame of the coarse one, and whether it is the same recording. */
function refineLag(track: PitchTrack, startMs: number, endMs: number, lagMs: number): { lagMs: number; same: boolean } {
  const hop = track.hopMs;
  const a = Math.round(startMs / hop);
  const b = Math.round(endMs / hop);
  let best = { lagMs, sim: -1 };
  for (let d = -FRAME_MS; d <= FRAME_MS; d += hop) {
    const lag = Math.round((lagMs + d) / hop);
    const { sim } = similarity(track.midi, a, b, lag, SAME_SEMITONES);
    if (sim > best.sim) best = { lagMs: lag * hop, sim };
  }
  return { lagMs: best.lagMs, same: best.sim >= SAME_SIM };
}

// ---------- prior and heard (pure) ----------

/** Whisper's line is taken over the prior's this far away only when it heard the words there. */
const PRIOR_FAR_MS = 8000;
/** A line aligned this surely and this near its prior is sung there, written down or not. */
const SURE_SCORE = 0.7;
const NEAR_PRIOR_MS = 3000;
/** An LRC time is a person's: as good as a line Whisper found, so the singing alone does not overrule it. */
const PRIOR_SCORE = FOUND_SCORE;

/** Whisper surely knows where this line is: it heard the words there, or placed it well. */
export const confident = (h: HeardLine | undefined): h is HeardLine => !!h && (h.heard === true || (h.score >= FOUND_SCORE && !h.unsung));

/**
 * Each line where Whisper heard it, or where it placed it surely and near the prior; otherwise the
 * prior (still skippable when Whisper's words say it is not sung).
 */
export function withPrior(prior: LineTime[], heard: (HeardLine | undefined)[]): HeardLine[] {
  return prior.map((p, i) => {
    const h = heard[i];
    if (h && (h.heard || (confident(h) && Math.abs(h.startMs - p.startMs) <= PRIOR_FAR_MS))) return h;
    // Not written down, but aligned surely where the lyrics put it: Whisper's writing down missed it.
    if (h && h.unsung && h.score >= SURE_SCORE && Math.abs(h.startMs - p.startMs) <= NEAR_PRIOR_MS) return { ...h, unsung: false };
    return { startMs: p.startMs, endMs: p.endMs, score: PRIOR_SCORE, ...(h?.unsung ? { unsung: true } : {}), ...(h?.words ? { words: h.words } : {}) };
  });
}

/**
 * withWords, stretch by stretch where Whisper wrote down the words (all of the song when `listened` is
 * unset): a line elsewhere keeps the forced alignment, as nothing was heard for or against it. So does
 * a line the stretch's edge cuts that was not heard in it: its words may be sung past the edge, where
 * nothing was written down, so not hearing them there says nothing.
 */
export function withWordsIn(texts: string[], aligned: HeardLine[], words: HeardWord[], listened: LineTime[] | undefined, prior: LineTime[]): HeardLine[] {
  if (!words.length) return aligned;
  if (!listened) return withWords(texts, aligned, words);
  const out = [...aligned];
  for (const s of listened) {
    const inside = (t: LineTime | undefined) => !!t && t.startMs >= s.startMs && t.startMs < s.endMs;
    const mine = texts.flatMap((_, i) => (inside(aligned[i]) || inside(prior[i]) ? [i] : []));
    if (!mine.length) continue;
    const heard = words.filter((w) => w.startMs >= s.startMs && w.startMs < s.endMs);
    const sub = withWords(
      mine.map((i) => texts[i]),
      mine.map((i) => aligned[i]),
      heard,
    );
    const cut = (t: LineTime) => t.startMs < s.endMs && t.endMs > s.startMs && (t.startMs < s.startMs || t.endMs > s.endMs);
    mine.forEach((i, k) => (out[i] = !sub[k].heard && cut(aligned[i]) ? aligned[i] : sub[k]));
  }
  return out;
}

/** A line's first word is at most this much before where Whisper heard the line start. */
const EARLY_FIRST_MS = 2500;

/**
 * Lines Whisper heard start later than the forced alignment surely put their first word (forcedFirst)
 * start there when the pitch says it is sung: mostly voiced from there on, sung on into the line
 * without a breath, and after the line before ends. Writing down often misses a first word, or takes
 * it as the end of the line before ("Meri ..." after "... hain"), or starts a long-held one ("Ko-o-i")
 * only near its end. A word the singer left out is placed by the forced alignment in what comes
 * before: the line before, silence, or a soft sound a breath before the line (music left in the vocal
 * stem, which the pitch alone cannot tell from singing).
 */
export function earlierStarts(lines: HeardLine[], track: PitchTrack): HeardLine[] {
  return lines.map((h, i) => {
    const f = h.forcedFirst;
    if (!f || !h.heard || h.startMs - f.startMs > EARLY_FIRST_MS) return h;
    const before = Math.max(0, ...lines.flatMap((o, j) => (j !== i && confident(o) && o.startMs < h.startMs ? [o.endMs] : [])));
    if (f.startMs < before || track.voicedFraction(f.startMs, h.startMs) < SUNG_BEFORE) return h;
    if (longestBreak(track, f.startMs, h.startMs) >= BREATH_BEFORE_MS) return h;
    const [first, ...rest] = h.words ?? [];
    const word = !first || first.p < SURE_WORD ? f : { ...first, startMs: f.startMs };
    return { ...h, startMs: f.startMs, ...(h.words ? { words: [word, ...rest] } : {}) };
  });
}

/** Share of the time before a heard line that must be sung for an earlier first word to be believed. */
const SUNG_BEFORE = 0.5;
/**
 * A break in the pitch this long is a breath: singing before it is not the line's first word sung on.
 * Measured on one song: first words sung on into their line, breaks of 0 to 130 ms (consonants); a
 * soft sound before the line that the vocal's loudness shows is not the singer, 250 and 330 ms.
 */
const BREATH_BEFORE_MS = 200;

/**
 * The longest run without pitch from `startMs` to `endMs`, and on through a break that runs past
 * `endMs` (where Whisper heard the line start may fall in the breath before it).
 */
function longestBreak(track: PitchTrack, startMs: number, endMs: number): number {
  const hop = track.hopMs;
  let gap = 0;
  let most = 0;
  for (let i = Math.max(0, Math.ceil(startMs / hop)); i < track.midi.length && (i * hop < endMs || gap > 0); i++) {
    gap = track.midi[i] === null ? gap + 1 : 0;
    most = Math.max(most, gap);
  }
  return most * hop;
}
/** A word Whisper places this surely is sung there (as in music/timing.ts). */
const SURE_WORD = 0.3;

/** Heard words this far apart are not one stretch of singing. */
const WORD_GAP_MS = 3000;
/** Fewer words than this are not enough to tell which line they are. */
const MIN_EXTRA_WORDS = 3;
/** Words heard in less time than this are not a line sung (Whisper sometimes piles a line's words on one instant). */
const MIN_EXTRA_MS = 1000;

export interface ExtraLine {
  /** Index of the first line of the lyrics with this text. */
  from: number;
  heard: HeardLine;
}

/**
 * Lines of the song Whisper heard sung where no line is: words outside every line, matched against
 * each different line of the lyrics.
 */
export function heardExtras(texts: string[], lines: LineTime[], words: HeardWord[]): ExtraLine[] {
  const key = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const firsts = texts.map((t, i) => texts.findIndex((u) => key(u) === key(t)) === i);
  const unique = texts.flatMap((t, i) => (firsts[i] ? [{ text: t, from: i }] : []));
  const inLine = (w: HeardWord) => lines.some((l) => w.startMs < l.endMs && w.endMs > l.startMs - COVER_BEFORE_MS);
  const runs: HeardWord[][] = [];
  for (const w of words) {
    if (inLine(w)) {
      runs.push([]);
      continue;
    }
    const run = runs.at(-1);
    const last = run?.at(-1);
    if (run && (!last || w.startMs - last.endMs < WORD_GAP_MS)) run.push(w);
    else runs.push([w]);
  }
  const out: ExtraLine[] = [];
  for (const run of runs) {
    if (run.length < MIN_EXTRA_WORDS) continue;
    const matches = matchWords(
      unique.map((u) => u.text),
      run,
    );
    matches.forEach((m, k) => {
      if (!m || m.share < HEARD_SHARE || m.endMs - m.startMs < MIN_EXTRA_MS) return;
      out.push({ from: unique[k].from, heard: { startMs: m.startMs, endMs: m.endMs, score: Math.min(1, m.share), words: heardWords(m.words, undefined), heard: true } });
    });
  }
  return out.sort((a, b) => a.heard.startMs - b.heard.startMs);
}

// ---------- words and score (pure) ----------

const MIN_WORD_MS = 80;
const SNAP_MS = 300;

/**
 * Word times when Whisper was sure of none of the line's words: shared out by syllables over the
 * line's sung part, each but the first moved onto a note start nearby. The first starts with the line,
 * which starts where singing does: its own note may be missing (too short to be a note). So every line
 * has words, as generated ones do.
 */
export function estimateWords(text: string, line: LineTime, notes: MelodyNote[]): LineWord[] | undefined {
  const words = text.split(/\s+/).filter(Boolean);
  const n = words.length;
  if (!n || line.endMs - line.startMs < n * MIN_WORD_MS) return undefined;
  const counts = words.map(syllableCount);
  const total = counts.reduce((x, y) => x + y, 0);
  const last = notes.at(-1);
  const sungEnd = Math.min(line.endMs, Math.max(line.startMs + n * MIN_WORD_MS, last ? last.startMs + last.durMs : line.endMs));
  const latest = line.endMs - MIN_WORD_MS;
  const onsets = notes.map((x) => x.startMs);
  const out: number[] = [];
  let before = 0;
  for (let i = 0; i < n; i++) {
    const want = line.startMs + ((sungEnd - line.startMs) * before) / total;
    before += counts[i];
    const lo = i ? out[i - 1] + MIN_WORD_MS : line.startMs;
    const hi = latest - (n - 1 - i) * MIN_WORD_MS;
    const near = i ? onsets.filter((ms) => Math.abs(ms - want) <= SNAP_MS && ms >= lo && ms <= hi) : [];
    const at = near.length ? near.reduce((x, y) => (Math.abs(y - want) < Math.abs(x - want) ? y : x)) : want;
    out.push(Math.round(Math.min(hi, Math.max(lo, at))));
  }
  return out.map((startMs, i) => ({ startMs, endMs: i + 1 < n ? out[i + 1] : line.endMs }));
}

/** A line starts in sync this close to where singing starts, or to where Whisper surely heard it. */
const SYNC_MS = 300;
/** Singing starts after at least this long without pitch: a breath or a new phrase. */
const ONSET_GAP_MS = 100;

/** Where singing starts: pitch after a break. */
export function sungOnsets(track: PitchTrack): number[] {
  const out: number[] = [];
  const gap = Math.max(1, Math.round(ONSET_GAP_MS / track.hopMs));
  let quiet = gap;
  track.midi.forEach((v, i) => {
    if (v === null) quiet++;
    else {
      if (quiet >= gap) out.push(i * track.hopMs);
      quiet = 0;
    }
  });
  return out;
}

/**
 * Share (0..1) of lines in sync: starting within SYNC_MS of where singing starts, or of where Whisper
 * surely heard them. 0 for no lines.
 */
export function syncScore(lines: LineTime[], track: PitchTrack, heard: (HeardLine | undefined)[] = []): number {
  if (!lines.length) return 0;
  const onsets = sungOnsets(track);
  const near = (ms: number) => {
    // Binary search for the first onset at or after ms - SYNC_MS.
    let lo = 0;
    let hi = onsets.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (onsets[mid] < ms - SYNC_MS) lo = mid + 1;
      else hi = mid;
    }
    return lo < onsets.length && onsets[lo] <= ms + SYNC_MS;
  };
  const ok = lines.filter((l, i) => near(l.startMs) || (confident(heard[i]) && Math.abs(heard[i]!.startMs - l.startMs) <= SYNC_MS));
  return ok.length / lines.length;
}

// ---------- everything ----------

export interface SyncedLine extends TimedText {
  /** The line of the prior this one is (or repeats). */
  from: number;
  notes: MelodyNote[];
  words?: LineWord[];
}

export interface SyncResult {
  lines: SyncedLine[];
  /** syncScore of the lines as given and as timed. */
  before: number;
  score: number;
  /** Whisper's answer was used. */
  heard: boolean;
  repeats: Repeat[];
  /** lyricsHeardShare of the best Whisper run; undefined without one. */
  lyricsHeard?: number;
}

export interface SyncInput {
  /** The LRC's lines (with the offset), in order. */
  prior: TimedText[];
  track: PitchTrack;
  durationMs: number;
  /** The separated vocal (MP3). Without it, or without Whisper, the prior is only moved onto the singing. */
  vocals?: Uint8Array;
  /** Whisper's code for the language ("hi"). */
  language: string;
  /** Names the song in the log. */
  label: string;
}

/** Singing without a line is listened to from this much of it (a line or so). */
const MIN_LISTEN_SUNG_MS = 1500;
/** A line goes when less of it than this is sung: nobody sings it there. */
const MIN_SUNG_SHARE = 0.2;
/** A line Whisper heard ends at most this long after its last word (a held note). */
const HELD_MS = 1500;
/** No line is cut shorter than this. */
const MIN_LINE_MS = 1000;
/** Whisper needs the audio this far past the last line it times. */
const AFTER_LAST_MS = 10_000;

interface Planned {
  text: string;
  from: number;
  prior: LineTime;
  /** The repeat this line was copied into; its lines are timed from their source when it is the same recording. */
  repeat?: Repeat;
  heard?: HeardLine;
}

const shift = (h: HeardLine, ms: number): HeardLine => ({
  ...h,
  startMs: h.startMs + ms,
  endMs: h.endMs + ms,
  ...(h.words ? { words: h.words.map((w) => ({ ...w, startMs: w.startMs + ms, endMs: w.endMs + ms })) } : {}),
});

const overlap = (a: LineTime, b: LineTime) => Math.max(0, Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs));

/**
 * The lines copied into each repeat: those whose shifted start falls inside it, onto singing that has
 * no line yet. A copy's end stops at the song's end (an LRC's last line often runs on past it).
 */
function copiesInto(repeats: Repeat[], source: { text: string; from: number; prior: LineTime }[], taken: LineTime[], durationMs: number): Planned[] {
  const out: Planned[] = [];
  const all = [...taken];
  for (const r of repeats) {
    for (const s of source) {
      const at = { startMs: s.prior.startMs + r.lagMs, endMs: Math.min(durationMs, s.prior.endMs + r.lagMs) };
      if (at.startMs < r.startMs - COVER_BEFORE_MS || at.startMs >= r.endMs || at.endMs - at.startMs < MIN_LINE_MS || at.startMs < 0) continue;
      if (all.some((t) => overlap(t, at) > 0.3 * (at.endMs - at.startMs))) continue;
      all.push(at);
      out.push({ text: s.text, from: s.from, prior: at, repeat: r });
    }
  }
  return out;
}

/**
 * A copy of the same recording is timed like its source, moved by the lag: the nearest line it repeats
 * among `all`, outside every repeat.
 */
function timeFromSource(copies: Planned[], all: Planned[] = copies): void {
  for (const p of copies) {
    if (!p.repeat?.same) continue;
    const lag = p.repeat.lagMs;
    const gap = (q: Planned) => Math.abs(q.prior.startMs + lag - p.prior.startMs);
    const src = all.filter((q) => !q.repeat && q.from === p.from && gap(q) < 15_000).sort((x, y) => gap(x) - gap(y))[0];
    if (src?.heard) p.heard = shift(src.heard, lag);
  }
}

/** A line Whisper aligned this well is surely sung in the recording. */
const SURELY_SUNG_SCORE = 0.6;
/** Lyrics are judged only with at least this many lines aligned. */
const MIN_LINES_TO_JUDGE = 8;
/**
 * Below this share of the LRC's lines surely sung, the lyrics are another song's (a search that found the
 * wrong song): the right lyrics have about 2/3 of their lines sure, even on another release; another
 * song's lyrics under 1/10.
 */
export const WRONG_LYRICS_SHARE = 0.25;

/**
 * The share of the lines the forced alignment put surely (Whisper's own aligning, before what it wrote
 * down: another song's lyrics share common words with any song); undefined with too few lines to tell.
 */
export function lyricsHeardShare(forced: (HeardLine | undefined)[]): number | undefined {
  const tried = forced.filter((h): h is HeardLine => !!h);
  if (tried.length < MIN_LINES_TO_JUDGE) return undefined;
  return tried.filter((h) => h.score >= SURELY_SUNG_SCORE && !h.unsung).length / tried.length;
}

/** The lyrics are surely another song's: Whisper ran and found too few of their lines sung. */
export const wrongLyrics = (r: SyncResult) => r.lyricsHeard !== undefined && r.lyricsHeard < WRONG_LYRICS_SHARE;

/** At least this many lines heard, and this share of them far from the LRC, for it to be another release's. */
const MIN_HEARD_TO_RETIME = 4;
const FAR_HEARD_SHARE = 0.3;

/**
 * Times a catalog song's lines from its vocal. Never throws: without Whisper the prior is kept, on the
 * singing.
 *
 * An LRC timed to another release (a longer intro, a chorus sung more times) can be off by a different
 * amount in each part of the song: no one offset fits, and the repeats and copies it suggests are
 * wrong. Whisper still hears the lines where they are sung, as its writing down follows the lyrics in
 * order. So when many of the lines it heard are far from their LRC time, the song is timed again with
 * where it heard them as the prior (one more Whisper run, for such songs only).
 */
export async function syncCatalogLines(input: SyncInput, hear?: Hear, log: TimingLog = (m) => console.info(m)): Promise<SyncResult> {
  const first = await syncOnce(input, hear, log);
  const firstShare = first.result.heard ? lyricsHeardShare(first.forced) : undefined;
  const judged = (r: SyncResult, share: number | undefined): SyncResult => {
    if (share !== undefined && share < WRONG_LYRICS_SHARE) {
      log(`[catalog-sync] ${input.label}: Whisper surely heard only ${Math.round(share * 100)}% of the lyrics' lines: they are another song's.`);
    }
    return share === undefined ? r : { ...r, lyricsHeard: share };
  };
  const heard = first.aligned.flatMap((h, i) => (h?.heard ? [{ i, h }] : []));
  const far = heard.filter(({ i, h }) => Math.abs(h.startMs - input.prior[i].startMs) > PRIOR_FAR_MS);
  if (heard.length < MIN_HEARD_TO_RETIME || far.length < FAR_HEARD_SHARE * heard.length) return judged(first.result, firstShare);
  const prior = heardPrior(input.prior, first.aligned);
  log(
    `[catalog-sync] ${input.label}: ${far.length} of the ${heard.length} lines Whisper heard are over ${PRIOR_FAR_MS / 1000} s from the LRC (timed to another release); ` +
      `timing again from where it heard them (${prior.length} lines).`,
  );
  const second = await syncOnce({ ...input, prior }, hear, log);
  const again = second.result;
  // Whisper failed this time: the first run's lines are better than the heard prior moved onto the singing.
  if (!again.heard) return judged(first.result, firstShare);
  // The lyrics are right when either run found them sung.
  const shares = [firstShare, lyricsHeardShare(second.forced)].filter((x): x is number => x !== undefined);
  return judged({ ...again, before: first.result.before, lines: again.lines.map((l) => ({ ...l, from: prior[l.from].from })) }, shares.length ? Math.max(...shares) : undefined);
}

/**
 * The prior from where Whisper put the LRC's lines: each line it heard, there; each other line where
 * it aligned it, when that falls in order between the lines around it (writing down sometimes misses
 * a line that aligning finds), else at its LRC time moved as the heard lines on both sides are, when
 * they are moved alike (a part both releases sing). Other lines are left out (the other release sings
 * them, this one may not). `from` is the LRC line.
 */
export function heardPrior(prior: TimedText[], aligned: (HeardLine | undefined)[]): (TimedText & { from: number })[] {
  const out: (TimedText & { from: number })[] = [];
  const heardIdx = aligned.flatMap((h, j) => (h?.heard ? [j] : []));
  const offset = (j: number) => aligned[j]!.startMs - prior[j].startMs;
  prior.forEach((p, i) => {
    const h = aligned[i];
    if (!h) return;
    const after = out.at(-1)?.endMs ?? 0;
    const next = heardIdx.find((j) => j > i);
    const nextStart = next !== undefined ? aligned[next]!.startMs : Infinity;
    const fits = (t: LineTime) => t.startMs >= after - COVER_BEFORE_MS && t.endMs <= nextStart + COVER_BEFORE_MS && t.endMs - t.startMs >= MIN_LINE_MS;
    if (h.heard || fits(h)) {
      out.push({ text: p.text, startMs: h.startMs, endMs: h.endMs, from: i });
      return;
    }
    const prev = heardIdx.filter((j) => j < i).at(-1);
    if (prev === undefined || next === undefined || Math.abs(offset(prev) - offset(next)) > NEAR_PRIOR_MS) return;
    const by = (offset(prev) + offset(next)) / 2;
    const moved = { startMs: Math.round(p.startMs + by), endMs: Math.round(Math.min(p.endMs + by, nextStart)) };
    if (fits(moved)) out.push({ text: p.text, ...moved, from: i });
  });
  return out.sort((a, b) => a.startMs - b.startMs);
}

async function syncOnce(
  input: SyncInput,
  hear: Hear | undefined,
  log: TimingLog,
): Promise<{ result: SyncResult; aligned: (HeardLine | undefined)[]; forced: HeardLine[] }> {
  const { track, durationMs } = input;
  const prior: Planned[] = input.prior.map((l, i) => ({ text: l.text, from: i, prior: { startMs: l.startMs, endMs: l.endMs } }));
  const before = syncScore(input.prior, track);
  const repeats = findRepeats(input.prior, track);
  const same = repeats.filter((r) => r.same);
  const copies = copiesInto(repeats, prior, input.prior, durationMs);
  const plan: Planned[] = [...prior, ...copies];

  // Whisper times every line but those in a copy of the same recording, on the audio up to the copies.
  let heardAny = false;
  const own = plan.filter((p) => !p.repeat?.same);
  const lastOwn = Math.max(...own.map((p) => p.prior.endMs));
  const firstSame = Math.min(...same.map((r) => r.startMs).filter((ms) => ms > lastOwn - AFTER_LAST_MS));
  // Never before the last own line ends: a copy of the same recording can start inside it.
  const untilMs = Math.max(lastOwn, Math.min(lastOwn + AFTER_LAST_MS, firstSame));
  let words: HeardWord[] = [];
  let forced: HeardLine[] = [];
  let took: string | undefined;
  const started = Date.now();
  if (hear && input.vocals && own.length) {
    let dir: string | undefined;
    try {
      dir = await mkdtemp(join(tmpdir(), 'songmate-sync-'));
      const mp3 = join(dir, 'vocals.mp3');
      await writeFile(mp3, input.vocals);
      const texts = own.map((p) => p.text);
      const priors = own.map((p) => p.prior);
      // Words are written down only where they help: around lines Whisper is unsure of or moved, and
      // where singing has no line.
      const listen = unlined(plan.map((p) => p.prior), track, MIN_LISTEN_SUNG_MS).filter((s) => s.startMs < untilMs);
      const run = await hear(mp3, texts, input.language, timeoutFor(Math.min(durationMs, untilMs)), { prior: priors, listen, ...(untilMs < durationMs - 1000 ? { untilMs } : {}) });
      words = run.words;
      forced = run.lines;
      const heard = earlierStarts(withWordsIn(texts, run.lines, words, run.listened, priors), track);
      took = run.took;
      own.forEach((p, i) => (p.heard = heard[i]));
      heardAny = true;
    } catch (err) {
      console.warn(`[catalog-sync] ${input.label}: Whisper failed, keeping the LRC times on the singing:`, err instanceof Error ? err.message : err);
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
  const whisperMs = Date.now() - started;
  // Where Whisper put the LRC's own lines, before anything else moves them.
  const aligned = prior.map((p) => p.heard);

  // A copy of another recording is kept only when Whisper found it there.
  let lines = plan.filter((p) => !p.repeat || p.repeat.same || confident(p.heard));
  let merged = withPrior(
    lines.map((p) => p.prior),
    lines.map((p) => p.heard),
  );
  lines.forEach((p, i) => (p.heard = merged[i]));
  timeFromSource(lines);
  // Lines Whisper heard where the lyrics have none, and their copies in the same recording later on.
  // Those copies go where the lines already there really are (a copy's are its source's, moved), not
  // where the LRC put them: a few seconds off, they would seem to take the singing.
  const extras = heardAny ? heardExtras(input.prior.map((l) => l.text), lines.map((p) => p.heard!), words) : [];
  const added: Planned[] = extras.map((x) => ({ text: input.prior[x.from].text, from: x.from, prior: x.heard, heard: x.heard }));
  const addedCopies = copiesInto(same, added, [...lines.map((p) => p.heard!), ...added.map((a) => a.prior)], durationMs);
  lines = [...lines, ...added, ...addedCopies];
  timeFromSource(addedCopies, lines);
  lines.sort((a, b) => (a.heard ?? a.prior).startMs - (b.heard ?? b.prior).startMs);
  const texts = lines.map((p) => p.text);
  merged = lines.map((p) => p.heard ?? { startMs: p.prior.startMs, endMs: p.prior.endMs, score: PRIOR_SCORE });

  const times = placeLines(texts, merged, track);
  if (!times) log(`[catalog-sync] ${input.label}: the lines could not be placed on the singing; keeping their times.`);
  // A line Whisper surely heard ends soon after its last word: the vocal stem often carries some of
  // the music on, which the pitch alone would read as the line held on through the interlude.
  const ends = (times ?? merged).map((t, i) => {
    const h = merged[i];
    if (!times || !confident(h) || t.endMs <= t.startMs) return t;
    return { startMs: t.startMs, endMs: Math.max(Math.min(t.endMs, t.startMs + MIN_LINE_MS), Math.min(t.endMs, h.endMs + HELD_MS)) };
  });
  const finished = finishLines(texts, merged, ends, track, durationMs);
  const out: SyncedLine[] = [];
  const kept: (HeardLine | undefined)[] = [];
  finished.forEach((f, i) => {
    // Left out by placeLines, or put where nobody sings: not a line of this recording.
    if (f.endMs - f.startMs < 4 * MIN_WORD_MS || track.voicedFraction(f.startMs, f.endMs) < MIN_SUNG_SHARE) return;
    const words = f.words ?? estimateWords(texts[i], f, f.notes);
    out.push({ text: texts[i], from: lines[i].from, startMs: f.startMs, endMs: f.endMs, notes: f.notes, ...(words ? { words } : {}) });
    kept.push(heardAny ? merged[i] : undefined);
  });
  const score = syncScore(out, track, kept);
  log(
    `[catalog-sync] ${input.label}: ${out.length} lines from ${input.prior.length} in the LRC (${copies.length} copied into ${repeats.length} repeats` +
      `${repeats.map((r) => ` at ${(r.startMs / 1000).toFixed(1)}-${(r.endMs / 1000).toFixed(1)} s from ${(r.lagMs / 1000).toFixed(2)} s earlier, ${r.similarity.toFixed(2)} alike`).join(',')}; ` +
      `${extras.length} heard where the LRC has none; ${plan.length + added.length + addedCopies.length - out.length} left out); ` +
      `Whisper ${heardAny ? `${(whisperMs / 1000).toFixed(1)} s${took ? ` (${took})` : ''}` : 'not used'}; sync ${Math.round(before * 100)}% -> ${Math.round(score * 100)}%` +
      `${score < POOR_SYNC ? ' (poor: check this song)' : ''}\n${describeLines(texts, merged, ends)}`,
  );
  return { result: { lines: out, before, score, heard: heardAny, repeats }, aligned, forced };
}

/** Below this share of lines in sync, the log says to check the song. */
export const POOR_SYNC = 0.6;
