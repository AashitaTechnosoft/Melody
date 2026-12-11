/**
 * Line and word times from the separated vocal: runs apps/lyrics-align/align.py (forced alignment)
 * on it. Used for every catalog song when set up (synced lyrics are then only the words and their
 * order); without its Python environment songs keep their LRC times and untimed lyrics can't be imported.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LineWord } from '../shared.ts';
import type { LrcEntry } from './lrclib.ts';
import { lastErrorLine } from './process.ts';

export interface AlignedLine {
  startMs: number;
  endMs: number;
  /** 0..1, how sure the model is that the line is sung there. */
  score: number;
  /** When each word is sung: one per whitespace-separated word of the line's text, in order, inside the line. */
  words?: LineWord[];
}

export interface AlignResult {
  /** Median line score. */
  score: number;
  /** One per lyric line; null when the line has nothing to match. */
  lines: (AlignedLine | null)[];
}

export interface LyricsAligner {
  /** Fits each candidate text to the vocal (an MP3); null for a text that can't be fitted. */
  align(vocals: Uint8Array, candidates: string[][]): Promise<(AlignResult | null)[]>;
}

/**
 * Below this median score the words are not what is sung (measured: right words 0.40 to 0.68, another
 * song's words about 0.2). Single lines are kept whatever their score: blurred singing scores near 0
 * and is still mostly placed right.
 */
export const MIN_ALIGN_SCORE = 0.3;
/**
 * To replace an LRC's own times the median must be higher: another song's Hindi words scored 0.33 on
 * "Likhe Jo Khat Tujhe" (its own words 0.77; elsewhere right words measured 0.40 and up).
 */
export const TRUST_ALIGN_SCORE = 0.4;
/** A line the model scores below this was barely heard (or isn't sung at all). */
export const WEAK_LINE_SCORE = 0.1;
/** Forced alignment squeezes words that aren't sung into a few frames each; sung letters take longer. */
export const CRAMMED_MS_PER_LETTER = 40;
/** A line whose span is this little voiced (by the pitch track) is placed where nobody sings. */
const SILENT_VOICED = 0.1;
/** More than this share of weak, crammed or silent lines and the alignment is not trusted. */
export const MAX_BAD_SHARE = 0.25;
/** Singing this far from every line still belongs to one (a held note, a breath early). */
const COVER_PAD_MS = 2000;
/** More than this share of the singing away from every line: the words are only part of what is sung (a video that sings the song twice). */
export const MAX_UNCOVERED = 0.3;

export interface AlignmentVerdict {
  ok: boolean;
  /** Why it is not trusted ('' when it is), and the numbers behind it, for the log. */
  reason: string;
  stats: { score: number; lines: number; weak: number; crammed: number; silent: number; backwards: number; uncovered: number; firstMs: number; lastMs: number };
}

/**
 * Whether an alignment can be used as the song's timing: its words are what is sung (median score),
 * most lines are heard, take a believable time and sit where the vocal is voiced, they come in order,
 * cover most of the singing and all of them fit inside the song. `voiced(a, b)` is the 0..1 voiced
 * share of the vocal in [a, b).
 */
export function judgeAlignment(texts: string[], result: AlignResult, voiced: (startMs: number, endMs: number) => number, songMs: number): AlignmentVerdict {
  const letters = (t: string) => t.normalize('NFKD').replace(/[^\p{L}]/gu, '').length;
  let weak = 0;
  let crammed = 0;
  let silent = 0;
  let backwards = 0;
  let prevStart = -Infinity;
  let firstMs = Infinity;
  let lastMs = -Infinity;
  const spans: [number, number][] = [];
  const counted = texts.filter((t) => letters(t) > 0).length;
  texts.forEach((text, i) => {
    const line = result.lines[i];
    if (!letters(text)) return;
    if (!line) {
      weak++;
      return;
    }
    if (line.score < WEAK_LINE_SCORE) weak++;
    if (line.endMs - line.startMs < CRAMMED_MS_PER_LETTER * letters(text)) crammed++;
    if (voiced(line.startMs, Math.max(line.endMs, line.startMs + 1000)) < SILENT_VOICED) silent++;
    if (line.startMs < prevStart) backwards++;
    prevStart = line.startMs;
    spans.push([line.startMs - COVER_PAD_MS, line.endMs + COVER_PAD_MS]);
    firstMs = Math.min(firstMs, line.startMs);
    lastMs = Math.max(lastMs, line.endMs);
  });
  const uncovered = Math.round(uncoveredShare(spans, voiced, songMs) * 100) / 100;
  const stats = { score: result.score, lines: counted, weak, crammed, silent, backwards, uncovered, firstMs, lastMs };
  const max = Math.floor(counted * MAX_BAD_SHARE);
  const reason =
    !counted || !Number.isFinite(firstMs) ? 'no line was placed'
    : result.score < TRUST_ALIGN_SCORE ? `median score ${result.score} < ${TRUST_ALIGN_SCORE}`
    : weak > max ? `${weak}/${counted} lines barely heard`
    : crammed > max ? `${crammed}/${counted} lines crammed`
    : silent > max ? `${silent}/${counted} lines where nobody sings`
    : backwards > 0 ? `${backwards} lines out of order`
    : uncovered > MAX_UNCOVERED ? `${Math.round(uncovered * 100)}% of the singing is away from every line`
    : firstMs < 0 || lastMs > songMs + 1000 ? `lines run ${firstMs}..${lastMs} ms, outside the ${songMs} ms song`
    : '';
  return { ok: !reason, reason, stats };
}

/** 0..1: the share of the vocal's voiced time outside all `spans`. */
function uncoveredShare(spans: [number, number][], voiced: (startMs: number, endMs: number) => number, songMs: number): number {
  const total = voiced(0, songMs) * songMs;
  if (total <= 0) return 0;
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  let out = 0;
  let at = 0;
  for (const [a, b] of sorted) {
    if (a > at) out += voiced(at, a) * (a - at);
    at = Math.max(at, b);
  }
  if (songMs > at) out += voiced(at, songMs) * (songMs - at);
  return out / total;
}

/** A held last syllable rings on after the model hears its letter; beyond this the line is over. */
const HOLD_MS = 2500;

/** The words of a line, split as the client splits them (packages/shared/src/words.ts). */
export const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean);

/**
 * The aligner's word times for a line when they fit it: one per word of `text`, in order, inside the
 * line, and the line was heard. Anything else is dropped (the client then estimates the words from the notes).
 */
export function checkedWords(text: string, line: AlignedLine): LineWord[] | undefined {
  const words = line.words;
  if (line.score < WEAK_LINE_SCORE || !Array.isArray(words) || !words.length || words.length !== wordsOf(text).length) return undefined;
  let prev = line.startMs;
  for (const w of words) {
    if (!w || !Number.isFinite(w.startMs) || !Number.isFinite(w.endMs)) return undefined;
    if (w.startMs < prev || w.endMs < w.startMs || w.endMs > line.endMs) return undefined;
    prev = w.endMs;
  }
  return words.map((w) => ({ startMs: Math.round(w.startMs), endMs: Math.round(w.endMs) }));
}

/** Timed entries (with gap markers after lines that end well before the next) for analyseCatalogSong. */
export function entriesFromAlignment(texts: string[], result: AlignResult): LrcEntry[] {
  const sung = texts
    .map((text, i) => ({ text, line: result.lines[i] }))
    .filter((x): x is { text: string; line: AlignedLine } => !!x.line)
    .sort((a, b) => a.line.startMs - b.line.startMs);
  const out: LrcEntry[] = [];
  sung.forEach(({ text, line }, i) => {
    const words = checkedWords(text, line);
    out.push(words ? { startMs: line.startMs, text, words } : { startMs: line.startMs, text });
    const gapMs = line.endMs + HOLD_MS;
    const next = sung[i + 1]?.line.startMs ?? Infinity;
    if (gapMs < next) out.push({ startMs: gapMs, text: '' });
  });
  return out;
}

export interface PythonAlignerOptions {
  python: string;
  script: string;
  ffmpeg: string;
  tmpRoot?: string;
  /** The first run also downloads the model (1.2 GB). */
  timeoutMs?: number;
}

export class PythonAligner implements LyricsAligner {
  constructor(private opts: PythonAlignerOptions) {}

  async align(vocals: Uint8Array, candidates: string[][]): Promise<(AlignResult | null)[]> {
    const dir = await mkdtemp(join(this.opts.tmpRoot ?? tmpdir(), 'songmate-align-'));
    try {
      const audio = join(dir, 'vocals.mp3');
      await writeFile(audio, vocals);
      const stdout = await runPython(this.opts.python, [this.opts.script, audio, '--ffmpeg', this.opts.ffmpeg], JSON.stringify({ candidates }), this.opts.timeoutMs ?? 900_000);
      const results = (JSON.parse(stdout) as { results?: (AlignResult | null)[] }).results;
      if (!Array.isArray(results) || results.length !== candidates.length) throw new Error('unexpected answer');
      return results;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

/**
 * Runs a Python script with `input` on stdin and answers its stdout; the last error line on failure.
 * `onStderr` gets the end of what it wrote to stderr when it succeeds (notes such as how long it took).
 */
export function runPython(python: string, args: string[], input: string, timeoutMs: number, onStderr?: (stderr: string) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(python, args, { stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (c: string) => (stdout += c));
    child.stderr.setEncoding('utf8').on('data', (c: string) => (stderr = (stderr + c).slice(-20_000)));
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error('it took too long'));
      else if (code !== 0) reject(new Error(lastErrorLine(stderr) || `the aligner exited with ${code}`));
      else {
        onStderr?.(stderr);
        resolve(stdout);
      }
    });
    // A process that dies early closes its stdin; the exit code reports that.
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
