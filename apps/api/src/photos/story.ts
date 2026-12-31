/**
 * A "For someone" video told as a story: the words go two lines at a time (a sher, a couplet), spoken
 * first and then sung, each pair over one photo, and the photo changes with the pair. Pure: no files, no
 * ffmpeg, no AI.
 */
import type { LyricLine } from '../shared.ts';
import { MIN_PHOTO_MS, type VideoSegment } from './plan.ts';

/** Two lines shown together; one when a part has an odd line left over. */
export interface Pair {
  lines: LyricLine[];
  startMs: number;
  endMs: number;
}

/** A silence this long between two lines also keeps them apart. */
const PAIR_GAP_MS = 3000;
/** A photo comes in this much before its pair, so the crossfade is half done as the first word comes. */
const LEAD_MS = 350;
/** A photo is not held longer than this: in a long stretch (music, the end) the others come round. */
const MAX_HOLD_MS = 11_000;
const HOLD_MS = 6500;
/** How long the words stay on screen after they end, before another photo may come. */
const AFTER_WORDS_MS = 800;
/** Each photo drifts in, or out, this close. */
const ZOOM = 1.065;

/** The lines in pairs, in time order. A pair never crosses from one part to another, or from voice to song. */
export function linePairs(lines: LyricLine[]): Pair[] {
  const out: Pair[] = [];
  for (const line of lines.filter((l) => l.text.trim() && l.endMs > l.startMs).sort((a, b) => a.startMs - b.startMs)) {
    const last = out.at(-1);
    const first = last?.lines[0];
    if (last && first && last.lines.length < 2 && first.section === line.section && !!first.spoken === !!line.spoken && line.startMs - last.endMs < PAIR_GAP_MS) {
      last.lines.push(line);
      last.endMs = Math.max(last.endMs, line.endMs);
    } else out.push({ lines: [line], startMs: line.startMs, endMs: line.endMs });
  }
  return out;
}

/**
 * The photo (from 0) for each pair: the AI's pick, or the photos in their order where it gave none; then
 * made fair: every photo gets a turn when there are pairs enough, and none keeps three pairs running.
 */
export function photosForPairs(pairs: number, photos: number, picks?: readonly number[] | null): number[] {
  const n = Math.max(1, photos);
  const out = Array.from({ length: pairs }, (_, i) => {
    const p = picks?.[i];
    return p !== undefined && Number.isInteger(p) && p >= 0 && p < n ? p : i % n;
  });
  for (let p = 0; p < n && pairs >= n; p++) {
    if (out.includes(p)) continue;
    // It takes a turn from the photo with the most, the one nearest to its own place in the order.
    const count = new Map<number, number>();
    for (const q of out) count.set(q, (count.get(q) ?? 0) + 1);
    const most = Math.max(...count.values());
    const want = ((p + 0.5) * pairs) / n - 0.5;
    let best = -1;
    out.forEach((q, i) => {
      if (count.get(q) === most && (best < 0 || Math.abs(i - want) < Math.abs(best - want))) best = i;
    });
    out[best] = p;
  }
  for (let i = 2; n > 1 && i < out.length; i++) {
    if (out[i] === out[i - 1] && out[i] === out[i - 2]) out[i - 1] = (out[i - 1] + 1) % n;
  }
  return out;
}

/** Which photo shows when, back to back over [0, durationMs]: a new one as its pair begins. */
export function storySegments(pairs: Pair[], photoOfPair: number[], photos: number, durationMs: number): VideoSegment[] {
  /** `wordsEnd`: where the last words shown over this photo end. */
  const turns: { photo: number; at: number; wordsEnd: number }[] = [];
  pairs.forEach((pair, i) => {
    const photo = photoOfPair[i] ?? 0;
    const last = turns.at(-1);
    if (!last) return void turns.push({ photo, at: 0, wordsEnd: pair.endMs });
    const at = Math.max(last.at + MIN_PHOTO_MS, pair.startMs - LEAD_MS);
    // The same photo again, or too near the end for another: the one on screen stays.
    if (photo === last.photo || at > durationMs - MIN_PHOTO_MS) last.wordsEnd = pair.endMs;
    else turns.push({ photo, at, wordsEnd: pair.endMs });
  });
  if (!turns.length) turns.push({ photo: 0, at: 0, wordsEnd: 0 });

  const cuts: { photo: number; at: number }[] = [];
  turns.forEach((turn, i) => {
    cuts.push(turn);
    const next = turns[i + 1];
    const end = next?.at ?? durationMs;
    if (photos < 2 || end - turn.at <= MAX_HOLD_MS) return;
    let photo = turn.photo;
    for (let at = Math.max(turn.at + HOLD_MS, turn.wordsEnd + AFTER_WORDS_MS); end - at >= 2 * MIN_PHOTO_MS; at += HOLD_MS) {
      photo = (photo + 1) % photos;
      // Not the one that comes next anyway, when there is another to show.
      if (next && photos > 2 && end - at < HOLD_MS + 2 * MIN_PHOTO_MS && photo === next.photo) photo = (photo + 1) % photos;
      cuts.push({ photo, at: Math.round(at) });
    }
  });

  // With two photos the one brought round can be the one that comes next: it then simply comes early.
  const shown = cuts.filter((c, i) => c.photo !== cuts[i - 1]?.photo);
  return shown.map((c, i) => {
    const endMs = shown[i + 1]?.at ?? durationMs;
    const len = endMs - c.at;
    const zoom = i % 2 === 0 ? [{ atMs: 0, z: 1 }, { atMs: len, z: ZOOM }] : [{ atMs: 0, z: ZOOM }, { atMs: len, z: 1 }];
    return { photoIndex: c.photo, group: 'story', startMs: c.at, endMs, label: '', zoom };
  });
}
