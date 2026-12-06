/**
 * Line times for lyrics that have none: runs apps/lyrics-align/align.py (forced alignment) on the
 * separated vocal. Optional: without its Python environment such songs can't be imported.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LrcEntry } from './lrclib.ts';
import { lastErrorLine } from './process.ts';

export interface AlignedLine {
  startMs: number;
  endMs: number;
  /** 0..1, how sure the model is that the line is sung there. */
  score: number;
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
/** A held last syllable rings on after the model hears its letter; beyond this the line is over. */
const HOLD_MS = 2500;

/** Timed entries (with gap markers after lines that end well before the next) for analyseCatalogSong. */
export function entriesFromAlignment(texts: string[], result: AlignResult): LrcEntry[] {
  const sung = texts
    .map((text, i) => ({ text, line: result.lines[i] }))
    .filter((x): x is { text: string; line: AlignedLine } => !!x.line)
    .sort((a, b) => a.line.startMs - b.line.startMs);
  const out: LrcEntry[] = [];
  sung.forEach(({ text, line }, i) => {
    out.push({ startMs: line.startMs, text });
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
