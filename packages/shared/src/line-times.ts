import type { LineWord, LyricLine } from './types.ts';

/**
 * Fixing one line's timing by hand (the studio's "Fix timing"): the line moves as a whole, its words
 * with it, and the lines next to it make room. PUT /api/songs/:id/line-times stores the result.
 */

/** New times for one line, as PUT /api/songs/:id/line-times takes them. Without `words`, the server moves the stored ones with the line. */
export interface LineTimeFix {
  id: string;
  startMs: number;
  endMs: number;
  words?: LineWord[];
}

/** A neighbour can squeeze a line to no shorter than this. */
export const MIN_FIXED_LINE_MS = 300;

type TimedLine = Pick<LyricLine, 'id' | 'startMs' | 'endMs' | 'words'>;

const timed = (l: Pick<LyricLine, 'startMs' | 'endMs'>) => l.endMs > l.startMs;

/**
 * Words moved by `deltaMs`; if they then run outside `startMs`..`endMs`, squeezed in, keeping their order
 * and proportions. Undefined stays undefined.
 */
export function fitWords(words: LineWord[] | undefined, deltaMs: number, startMs: number, endMs: number): LineWord[] | undefined {
  if (!words?.length) return words;
  const moved = words.map((w) => ({ startMs: w.startMs + deltaMs, endMs: Math.max(w.startMs, w.endMs) + deltaMs }));
  const a = Math.min(startMs, moved[0].startMs);
  const b = Math.max(endMs, ...moved.map((w) => w.endMs));
  const k = b > a ? (endMs - startMs) / (b - a) : 0;
  const at = (t: number) => Math.round(a === startMs && b === endMs ? t : startMs + (t - a) * k);
  return moved.map((w) => ({ startMs: at(w.startMs), endMs: at(w.endMs) }));
}

/**
 * The fixes for moving line `id` to start at `startMs`: the line moves whole (its words too), but it
 * can't start before the previous line has had MIN_FIXED_LINE_MS, nor so late that it has less than that
 * before the next line or the end of the song. If it now starts before the previous line ends, that line
 * ends there; if it now runs into the next line, it ends where that one starts. Empty when nothing moves.
 */
export function moveLineStart(lines: TimedLine[], id: string, startMs: number, songMs: number): LineTimeFix[] {
  const i = lines.findIndex((l) => l.id === id);
  const line = lines[i];
  if (!line || !timed(line)) return [];
  const prev = lines.slice(0, i).reverse().find(timed);
  const next = lines.slice(i + 1).find(timed);
  const limit = next ? next.startMs : Math.max(songMs, line.endMs);
  const lo = prev ? prev.startMs + MIN_FIXED_LINE_MS : 0;
  const hi = limit - MIN_FIXED_LINE_MS;
  if (hi < lo) return [];
  const s = Math.round(Math.max(lo, Math.min(hi, startMs)));
  const d = s - line.startMs;
  if (!d) return [];
  const e = Math.min(line.endMs + d, limit);
  const fixes: LineTimeFix[] = [{ id, startMs: s, endMs: e, ...(line.words ? { words: fitWords(line.words, d, s, e) } : {}) }];
  if (prev && prev.endMs > s) fixes.unshift({ id: prev.id, startMs: prev.startMs, endMs: s, ...(prev.words ? { words: fitWords(prev.words, 0, prev.startMs, s) } : {}) });
  return fixes;
}

/** The lines as they are now, for `fixes`' lines: what puts them back (undo). */
export function lineTimesOf(lines: TimedLine[], fixes: Pick<LineTimeFix, 'id'>[]): LineTimeFix[] {
  return fixes.flatMap((f) => {
    const l = lines.find((x) => x.id === f.id);
    return l ? [{ id: l.id, startMs: l.startMs, endMs: l.endMs, ...(l.words ? { words: l.words } : {}) }] : [];
  });
}

/**
 * `fixes` applied to `lines`, with no fixed line running into the next timed one: an end that does is cut
 * back to that line's start (its words squeezed in). Undo uses this, as a song's times from before a fix
 * may have overlapped a little, which the server no longer accepts.
 */
export function applyLineTimes<L extends TimedLine>(lines: L[], fixes: LineTimeFix[]): { lines: L[]; fixes: LineTimeFix[] } {
  const by = new Map(fixes.map((f) => [f.id, f]));
  const out = lines.map((l) => {
    const f = by.get(l.id);
    if (!f) return l;
    const { words, ...rest } = l;
    return { ...rest, startMs: f.startMs, endMs: f.endMs, ...((f.words ?? words) ? { words: f.words ?? words } : {}) } as L;
  });
  const fixed: LineTimeFix[] = [];
  out.forEach((l, i) => {
    const f = by.get(l.id);
    if (!f) return;
    const next = out.slice(i + 1).find(timed);
    if (next && l.endMs > next.startMs && next.startMs > l.startMs) {
      const words = fitWords(l.words, 0, l.startMs, next.startMs);
      out[i] = { ...l, endMs: next.startMs, ...(words ? { words } : {}) };
      fixed.push({ ...f, endMs: next.startMs, ...(words ? { words } : {}) });
    } else fixed.push(f);
  });
  return { lines: out, fixes: fixed };
}
