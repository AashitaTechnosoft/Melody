/**
 * PUT /api/songs/:id/line-times: a user fixing when lines are sung (the studio's "Fix timing"). The
 * times come from automatic alignment and can be a line or a second or two off.
 *
 * Each fixed line must be timed (end after start), inside the song, and must not run into the timed
 * lines before and after it (by position, as they are after the fixes). Its words are given, or moved
 * with the line. The melody notes are not moved, since they are the pitch where it is really sung:
 * a note goes to whichever of the fixed lines and their neighbours now covers more of it.
 */
import { fitWords } from './shared.ts';
import type { LineTimeFix, LyricLine, MelodyNote, Song } from './shared.ts';

export class LineTimesError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const timed = (l: Pick<LyricLine, 'startMs' | 'endMs'>) => l.endMs > l.startMs;
const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;
const overlap = (n: MelodyNote, l: Pick<LyricLine, 'startMs' | 'endMs'>) => Math.max(0, Math.min(n.startMs + n.durMs, l.endMs) - Math.max(n.startMs, l.startMs));

/** The song's lines with `fixes` applied, or a LineTimesError saying what is wrong with them. Only lines that changed are returned in `changed`. */
export function fixLineTimes(song: Pick<Song, 'lines' | 'durationMs'>, fixes: LineTimeFix[]): { lines: LyricLine[]; changed: LyricLine[] } {
  const index = new Map(song.lines.map((l, i) => [l.id, i]));
  const songMs = Math.max(song.durationMs, ...song.lines.map((l) => l.endMs));
  const seen = new Set<string>();
  const lines = song.lines.map((l) => ({ ...l }));
  for (const f of fixes) {
    const i = index.get(f.id);
    if (i === undefined) throw new LineTimesError('unknown_line', `This song has no line ${f.id}.`);
    if (seen.has(f.id)) throw new LineTimesError('duplicate_line', `Line ${f.id} is given twice.`);
    seen.add(f.id);
    if (f.endMs <= f.startMs) throw new LineTimesError('bad_line_time', 'A line must end after it starts.');
    if (f.startMs < 0 || f.endMs > songMs) throw new LineTimesError('bad_line_time', 'A line must be inside the song.');
    const line = lines[i];
    let words = f.words ?? fitWords(line.words, f.startMs - line.startMs, f.startMs, f.endMs);
    if (f.words) {
      if (f.words.length !== wordCount(line.text)) throw new LineTimesError('bad_word_times', `Give one time per word of the line (${wordCount(line.text)}).`);
      f.words.forEach((w, k) => {
        if (w.endMs < w.startMs || w.startMs < f.startMs || w.endMs > f.endMs || (k > 0 && w.startMs < f.words![k - 1].startMs))
          throw new LineTimesError('bad_word_times', 'Words must be in order and inside their line.');
      });
    }
    if (words && words.length !== wordCount(line.text)) words = undefined;
    lines[i] = { ...line, startMs: f.startMs, endMs: f.endMs, ...(words ? { words } : {}) };
    if (!words) delete lines[i].words;
  }

  // Each fixed line keeps clear of the timed lines on either side of it.
  const near = new Set<number>();
  for (const id of seen) {
    const i = index.get(id)!;
    near.add(i);
    let p = i - 1;
    while (p >= 0 && !timed(lines[p])) p--;
    let n = i + 1;
    while (n < lines.length && !timed(lines[n])) n++;
    if (p >= 0) {
      near.add(p);
      if (lines[p].endMs > lines[i].startMs) throw new LineTimesError('lines_overlap', `Line ${id} would start before the line before it ends.`);
    }
    if (n < lines.length) {
      near.add(n);
      if (lines[i].endMs > lines[n].startMs) throw new LineTimesError('lines_overlap', `Line ${id} would run into the line after it.`);
    }
  }

  // The notes stay where they are sung; one the moved lines now cover more of goes with that line.
  const around = [...near].sort((a, b) => a - b);
  const notes = new Map(around.map((i) => [i, [] as MelodyNote[]]));
  for (const i of around)
    for (const n of song.lines[i].notes) {
      let best = i;
      for (const j of around) if (overlap(n, lines[j]) > overlap(n, lines[best])) best = j;
      notes.get(best)!.push(n);
    }
  for (const i of around) lines[i] = { ...lines[i], notes: notes.get(i)!.sort((a, b) => a.startMs - b.startMs) };

  const same = (a: LyricLine, b: LyricLine) =>
    a.startMs === b.startMs && a.endMs === b.endMs && JSON.stringify(a.words ?? null) === JSON.stringify(b.words ?? null) && JSON.stringify(a.notes) === JSON.stringify(b.notes);
  return { lines, changed: around.map((i) => lines[i]).filter((l, k) => !same(l, song.lines[around[k]])) };
}
