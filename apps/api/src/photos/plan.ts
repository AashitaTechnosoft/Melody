/**
 * What a photo video shows when, worked out from the song alone (no files, no ffmpeg): which part of the
 * song plays, when each photo comes in and what part of the song it opens on, how each photo slowly zooms
 * with the song's parts, and the lines, choruses and music-only gaps inside the clip for the overlays.
 *
 * Song times are in ms from the song's start; everything in a VideoPlan except its startMs is in ms from
 * the clip's start ("clip time"), and zoom keys are in ms from their photo's start.
 */
import { storyOnly, videoTurns, VIDEO_RANGE_MIN_MS, type LyricLine, type PhotoGroup, type PhotoOrder, type SectionKind, type Song, type VideoLength, type VideoRange } from '../shared.ts';

/** Each photo without a song. */
export const PHOTO_MS = 3500;
/** The longest clip of a song: long enough for a chorus, short enough to share. */
export const SONG_CLIP_MS = 30_000;
/** No photo shows for less than this, whatever the song says. */
export const MIN_PHOTO_MS = 1500;
/** A gap between sung lines this long is its own "music" part; a shorter one is a breath and belongs to the part before. */
export const MUSIC_MIN_MS = 4000;
/** The closest a photo is shown. Phone photos are only a little bigger than the video, so not much more. */
export const MAX_ZOOM = 1.14;

/** The clip starts this long before its first line, so it doesn't start mid-breath. */
const LEAD_MS = 500;
/** A clip may end up to this much before SONG_CLIP_MS, so it ends after a line rather than mid-word. */
const END_SLACK_MS = 4000;
/** And lets the line's last word ring this long (if the next line doesn't start first). */
const END_TAIL_MS = 800;
/** A part start this close to an equal share (as a part of one share) is where a photo changes. */
const PART_TOLERANCE = 0.4;
/** Else a line start this close. */
const LINE_TOLERANCE_MS = 2500;
/** A part shown for less than this at the edge of a photo doesn't move it or name it. */
const SLIVER_MS = 1000;
/** Without a song: each photo zooms in (or out) this much. */
const PLAIN_PUSH = 0.08;
/** While lines are sung a photo pushes in this much over its time... */
const SUNG_PUSH = 0.08;
/** ...but no faster than this per second, so a short photo doesn't lurch... */
const SUNG_SPEED = 0.02;
/** ...and no closer than this: the closest shot is kept for the outro. */
const SUNG_MAX = 1.1;
/** The outro pushes in to MAX_ZOOM, no faster than this per second. */
const OUTRO_SPEED = 0.03;
/** In a music-only part the whole photo shows, drifting in only this much. */
const MUSIC_DRIFT = 0.03;
const MUSIC_SPEED = 0.01;
/** How long a chorus or a music part takes to ease back to the whole photo. */
const EASE_MS = 800;
/** A full-song video eases back to the whole photo over its last moments. */
const END_EASE_MS = 2000;
/** A photo's zoom never has more keys than this (ffmpeg's expression grows with each). */
const MAX_KEYS = 12;

export type PartKind = SectionKind | 'music';

/** A stretch of the song: a run of lines of one section, or music with no singing. In song time. */
export interface SongPart {
  kind: PartKind;
  startMs: number;
  endMs: number;
}

/** How close the photo is at a moment: ms from the photo's start, and 1 = the whole photo filling 9:16. Linear between keys. */
export interface ZoomKey {
  atMs: number;
  z: number;
}

/** One photo's turn, in clip time. */
export interface VideoSegment {
  photoIndex: number;
  /** Which part of the video it is in (PhotoOrder); `again`: an opening photo come back in the story. */
  group: PhotoGroup;
  again?: boolean;
  startMs: number;
  endMs: number;
  /** The part of the song it opens on: "Verse 1", "Chorus", "Music"; "" without a song. */
  label: string;
  /** From 0 to the photo's length (endMs − startMs), at least two keys. */
  zoom: ZoomKey[];
}

/** A stretch of the clip, in clip time. */
export interface Span {
  startMs: number;
  endMs: number;
}

export interface VideoPlan {
  /** Where in the song the clip starts (song time). */
  startMs: number;
  durationMs: number;
  /** One per turn (each photo once, in order, without groups), back to back over [0, durationMs]. */
  segments: VideoSegment[];
  /** The lines inside the clip, every time in them (line, words, notes) shifted to clip time and cut to the clip. */
  lines: LyricLine[];
  /** Where the choruses are: sparkles show here. */
  chorus: Span[];
  /** Music-only gaps (at least MUSIC_MIN_MS in the song): bars show here. */
  music: Span[];
}

type SongLike = Pick<Song, 'lines' | 'durationMs'>;

/** The lines that are sung: with words and a time, in time order. */
const sungLines = (song: SongLike) => song.lines.filter((l) => l.text.trim() && l.endMs > l.startMs).sort((a, b) => a.startMs - b.startMs);

/**
 * The song's parts, back to back from 0 to its end: lines of one section in a row make one part, and a
 * gap of MUSIC_MIN_MS or more between them (or before the first line, or after the last) is a music part.
 * A shorter gap is a breath: the part before it runs on to the next one (or the first part starts at 0).
 */
export function songParts(song: SongLike): SongPart[] {
  const end = Math.max(0, song.durationMs);
  const parts: SongPart[] = [];
  /** Where the parts so far end. */
  let at = 0;
  for (const line of sungLines(song)) {
    let from = Math.max(at, line.startMs);
    const to = Math.min(end, line.endMs);
    if (to <= from) continue;
    if (from - at >= MUSIC_MIN_MS) parts.push({ kind: 'music', startMs: at, endMs: from });
    else if (parts.length) parts[parts.length - 1].endMs = from;
    else from = 0;
    const last = parts[parts.length - 1];
    if (last?.kind === line.section) last.endMs = to;
    else parts.push({ kind: line.section, startMs: from, endMs: to });
    at = to;
  }
  if (end - at >= MUSIC_MIN_MS || (!parts.length && end > 0)) parts.push({ kind: 'music', startMs: at, endMs: end });
  else if (parts.length) parts[parts.length - 1].endMs = end;
  return parts;
}

/** "Verse 1", "Chorus"…: what each part is called. Verses are numbered in the song's order; a verse broken only by music stays the same verse. */
function partLabels(parts: SongPart[]): string[] {
  let verse = 0;
  let lastSung: PartKind | undefined;
  const firstSung = parts.findIndex((p) => p.kind !== 'music');
  const lastSungAt = parts.length - 1 - [...parts].reverse().findIndex((p) => p.kind !== 'music');
  return parts.map((p, i) => {
    if (p.kind === 'music') {
      // Music before anything is sung is the intro, after everything the outro.
      if (firstSung < 0) return 'Music';
      return i < firstSung ? 'Intro' : i > lastSungAt ? 'Outro' : 'Music';
    }
    if (p.kind === 'verse' && lastSung !== 'verse') verse++;
    lastSung = p.kind;
    return p.kind === 'verse' ? `Verse ${verse}` : NAMES[p.kind];
  });
}

const NAMES: Record<SectionKind, string> = { intro: 'Intro', verse: 'Verse', prechorus: 'Pre-chorus', chorus: 'Chorus', bridge: 'Bridge', outro: 'Outro' };

/** In clip time: where the singing proper starts (after music and any spoken or sung intro), if inside the clip. */
function introEnd(parts: { kind: PartKind; startMs: number; endMs: number }[], durationMs: number): number | undefined {
  const first = parts.find((p) => p.kind !== 'music' && p.kind !== 'intro' && p.endMs > 0);
  return first && first.startMs > 0 && first.startMs < durationMs ? first.startMs : undefined;
}

/** In clip time: where the singing proper ends (before an outro and the music after it), if inside the clip. */
function outroStart(parts: { kind: PartKind; startMs: number; endMs: number }[], durationMs: number): number | undefined {
  const last = [...parts].reverse().find((p) => p.kind !== 'music' && p.kind !== 'outro' && p.startMs < durationMs);
  return last && last.endMs > 0 && last.endMs < durationMs ? last.endMs : undefined;
}

/**
 * Plans the video. Without a song (or its music) each photo shows PHOTO_MS in silence. With one, the
 * clip is the whole song ('full'), about SONG_CLIP_MS from just before the first chorus ('clip'), or the
 * part the person picked ('custom', `range` in song time; without one, as 'clip'), and the photos change on the starts of the song's parts where one is near an equal share, else on a line
 * start, so a photo changes with the song rather than mid-line.
 *
 * `order` (default: every photo in the story, in order): the opening photos fill the clip up to where the
 * singing proper starts and the closing ones from where it ends, when the clip has room there; else each
 * group takes its share of the clip like any other photos.
 */
export function planVideo(photos: number, song?: SongLike, length: VideoLength = 'clip', range?: VideoRange, order: PhotoOrder = storyOnly(photos)): VideoPlan {
  const turns = videoTurns(order);
  const n = turns.length;
  const turn = (i: number) => ({ photoIndex: turns[i].photoIndex, group: turns[i].group, ...(turns[i].again && { again: true }) });
  if (!song) {
    const segments = Array.from({ length: n }, (_, i) => {
      // Alternately in and out, so one photo doesn't seem to jump into the next.
      const zoom = i % 2 === 0 ? [key(0, 1), key(PHOTO_MS, 1 + PLAIN_PUSH)] : [key(0, 1 + PLAIN_PUSH), key(PHOTO_MS, 1)];
      return { ...turn(i), startMs: i * PHOTO_MS, endMs: (i + 1) * PHOTO_MS, label: '', zoom };
    });
    return { startMs: 0, durationMs: n * PHOTO_MS, segments, lines: [], chorus: [], music: [] };
  }

  const lines = sungLines(song);
  const { startMs, durationMs } = clipWindow(n, song, lines, length, range);
  const parts = songParts(song);
  const labels = partLabels(parts);
  // The parts in clip time (they may run before 0 or past the end).
  const clipParts = parts.map((p, i) => ({ kind: p.kind, startMs: p.startMs - startMs, endMs: p.endMs - startMs, label: labels[i] }));

  const partStarts = clipParts.map((p) => p.startMs);
  const lineStarts = lines.map((l) => l.startMs - startMs);
  /** Where `count` photos change between `from` and `to`. */
  const cutsIn = (count: number, from: number, to: number) =>
    photoCuts(
      count,
      to - from,
      partStarts.map((t) => t - from),
      lineStarts.map((t) => t - from),
    ).map((t) => t + from);

  // Where the opening ends and the closing starts: at the singing's own start and end when the clip has
  // room there for every photo, else where an equal share of the clip would put them.
  const o = order.opening.length;
  const c = order.closing.length;
  const middle = n - o - c;
  const even = [0, ...cutsIn(n, 0, durationMs), durationMs];
  let a = even[o];
  let b = even[n - c];
  if (middle > 0) {
    const intro = o ? introEnd(clipParts, durationMs) : undefined;
    if (intro !== undefined && intro >= o * MIN_PHOTO_MS && durationMs - intro >= (n - o) * MIN_PHOTO_MS) a = intro;
    const outro = c ? outroStart(clipParts, durationMs) : undefined;
    if (outro !== undefined && durationMs - outro >= c * MIN_PHOTO_MS && outro - a >= middle * MIN_PHOTO_MS) b = outro;
  }
  // Group by group; with no story between them, the opening ends where the closing starts (a = b).
  const edges = [0, ...cutsIn(o, 0, a), ...(o && middle + c ? [a] : []), ...cutsIn(middle, a, b), ...(c && middle ? [b] : []), ...cutsIn(c, b, durationMs), durationMs];
  const segments: VideoSegment[] = [];
  for (let i = 0; i < n; i++) {
    const s = edges[i];
    const e = edges[i + 1];
    const shown = clipParts.filter((p) => p.endMs > s && p.startMs < e);
    const onScreen = (p: { startMs: number; endMs: number }) => Math.min(p.endMs, e) - Math.max(p.startMs, s);
    const seen = shown.filter((p) => onScreen(p) >= Math.min(SLIVER_MS, (e - s) / 2));
    // Named for the part it opens on; but music (the intro or a break), followed by a sung part the
    // photo shows for longer, names it for that part (it is mostly that verse or chorus).
    const sung = seen.find((p) => p.kind !== 'music');
    const opens = seen[0]?.kind === 'music' && sung && onScreen(sung) > onScreen(seen[0]) ? sung : (seen[0] ?? shown[0] ?? clipParts.at(-1));
    const easeOut = length === 'full' && i === n - 1;
    segments.push({ ...turn(i), startMs: s, endMs: e, label: opens?.label ?? '', zoom: zoomKeys(s, e, shown, easeOut) });
  }

  const spans = (kind: PartKind) =>
    clipParts
      .filter((p) => p.kind === kind)
      .map((p) => ({ startMs: clamp(p.startMs, 0, durationMs), endMs: clamp(p.endMs, 0, durationMs) }))
      .filter((p) => p.endMs - p.startMs >= SLIVER_MS);
  return { startMs, durationMs, segments, lines: clipLines(song.lines, startMs, durationMs), chorus: spans('chorus'), music: spans('music') };
}

/**
 * The part of the song the video plays. 'full': all of it. 'custom': the picked range, kept inside the song
 * and at least VIDEO_RANGE_MIN_MS. 'clip': from just before the first chorus line (else the first line), up
 * to SONG_CLIP_MS, ending just after a line near the SONG_CLIP_MS mark when one ends there. Whichever,
 * long enough to give every photo MIN_PHOTO_MS (the video runs on in silence).
 */
function clipWindow(photos: number, song: SongLike, lines: LyricLine[], length: VideoLength, range?: VideoRange) {
  const least = photos * MIN_PHOTO_MS;
  if (length === 'full') return { startMs: 0, durationMs: Math.max(least, song.durationMs) };
  if (length === 'custom' && range) {
    const shortest = Math.min(VIDEO_RANGE_MIN_MS, song.durationMs);
    const startMs = Math.round(clamp(range.startMs, 0, song.durationMs - shortest));
    const endMs = Math.round(clamp(range.endMs, startMs + shortest, song.durationMs));
    return { startMs, durationMs: Math.max(least, endMs - startMs) };
  }
  const first = lines.find((l) => l.section === 'chorus') ?? lines[0];
  const startMs = Math.max(0, Math.min(song.durationMs, (first?.startMs ?? 0) - LEAD_MS));
  const left = song.durationMs - startMs;
  let durationMs = Math.min(SONG_CLIP_MS, left);
  if (left > SONG_CLIP_MS) {
    // The latest line end (with a little ring) that fits, if it is close enough to the mark.
    const ends = lines
      .map((l, i) => Math.min(l.endMs + END_TAIL_MS, lines[i + 1]?.startMs ?? Infinity) - startMs)
      .filter((t) => t >= SONG_CLIP_MS - END_SLACK_MS && t <= SONG_CLIP_MS);
    if (ends.length) durationMs = Math.max(...ends);
  }
  return { startMs, durationMs: Math.max(least, durationMs) };
}

/**
 * Where photos change, in clip time: for each equal share, the nearest part start within PART_TOLERANCE
 * of a share, else the nearest line start within LINE_TOLERANCE_MS, else the share itself. Each photo keeps
 * at least MIN_PHOTO_MS and leaves room for the ones after it.
 */
function photoCuts(photos: number, durationMs: number, partStarts: number[], lineStarts: number[]): number[] {
  const share = durationMs / Math.max(1, photos);
  const cuts: number[] = [];
  for (let i = 1; i < photos; i++) {
    const want = share * i;
    const lo = (cuts.at(-1) ?? 0) + MIN_PHOTO_MS;
    const hi = durationMs - MIN_PHOTO_MS * (photos - i);
    const nearest = (ts: number[], within: number) =>
      ts.filter((t) => t >= lo && t <= hi && Math.abs(t - want) <= within).reduce<number | undefined>((a, t) => (a === undefined || Math.abs(t - want) < Math.abs(a - want) ? t : a), undefined);
    const cut = nearest(partStarts, share * PART_TOLERANCE) ?? nearest(lineStarts, LINE_TOLERANCE_MS) ?? clamp(want, lo, hi);
    cuts.push(Math.round(cut));
  }
  return cuts;
}

/**
 * How one photo zooms over [s, e] (clip time) as the song's parts go by. It starts on the whole photo;
 * while lines are sung it pushes in slowly; a chorus or a music part first eases back to the whole photo
 * (a chorus then pushes in again, music only drifts); an outro pushes in closest. The last photo of a
 * full-song video eases back to the whole photo at the very end.
 */
function zoomKeys(s: number, e: number, shown: { kind: PartKind; startMs: number; endMs: number }[], easeOut: boolean): ZoomKey[] {
  const len = e - s;
  const keys: ZoomKey[] = [key(0, 1)];
  let z = 1;
  const to = (atMs: number, zz: number) => {
    z = clamp(zz, 1, MAX_ZOOM);
    keys.push(key(atMs, z));
  };
  // The same speed for every sung part of this photo, so the push doesn't change pace between them.
  const sungSpeed = Math.min(SUNG_PUSH / Math.max(1, len), SUNG_SPEED / 1000);
  for (const p of shown) {
    const a = Math.max(p.startMs, s) - s;
    const b = Math.min(p.endMs, e) - s;
    // A sliver of a part at the edge: hold still through it.
    if (b - a < SLIVER_MS && shown.length > 1) {
      to(a, z);
      to(b, z);
      continue;
    }
    to(a, z);
    let from = a;
    if (p.kind === 'chorus' || p.kind === 'music') {
      if (z > 1) {
        from = a + Math.min(EASE_MS, (b - a) / 2);
        to(from, 1);
      }
    }
    if (p.kind === 'music') to(b, z + Math.min(MUSIC_DRIFT, (MUSIC_SPEED / 1000) * (b - from)));
    else if (p.kind === 'outro') to(b, z + Math.min(MAX_ZOOM - z, (OUTRO_SPEED / 1000) * (b - from)));
    else if (p.kind === 'chorus') to(b, z + sungSpeed * (b - from));
    else to(b, Math.min(Math.max(z, SUNG_MAX), z + sungSpeed * (b - from)));
  }
  // Past the song's end (a short song with many photos): hold.
  to(len, z);
  if (easeOut) {
    const at = Math.max(0, len - Math.min(END_EASE_MS, len / 2));
    const zAt = zoomAt(keys, at);
    keys.splice(0, keys.length, ...keys.filter((k) => k.atMs < at), key(at, zAt), key(len, 1));
  }
  return tidy(keys, len);
}

/** One key per moment (the last one wins), none that a straight line already gives, at most MAX_KEYS. */
function tidy(raw: ZoomKey[], len: number): ZoomKey[] {
  let keys: ZoomKey[] = [];
  for (const k of raw.map((k) => key(clamp(k.atMs, 0, len), k.z))) {
    if (keys.length && keys[keys.length - 1].atMs >= k.atMs) keys[keys.length - 1] = { atMs: keys[keys.length - 1].atMs, z: k.z };
    else keys.push(k);
  }
  if (keys.length < 2) keys = [key(0, keys[0]?.z ?? 1), key(len, keys[0]?.z ?? 1)];
  // Too many: drop the middle key that changes the motion least, until few enough.
  const off = (i: number) => Math.abs(keys[i].z - zoomAt([keys[i - 1], keys[i + 1]], keys[i].atMs));
  for (;;) {
    let worst = -1;
    for (let i = 1; i < keys.length - 1; i++) if (worst < 0 || off(i) < off(worst)) worst = i;
    if (worst < 0 || (off(worst) > 1e-4 && keys.length <= MAX_KEYS)) break;
    keys.splice(worst, 1);
  }
  return keys;
}

/** The zoom at a moment, between the keys around it. */
function zoomAt(keys: ZoomKey[], atMs: number): number {
  const after = keys.findIndex((k) => k.atMs >= atMs);
  if (after < 0) return keys[keys.length - 1].z;
  if (after === 0) return keys[0].z;
  const a = keys[after - 1];
  const b = keys[after];
  return b.atMs === a.atMs ? b.z : a.z + ((b.z - a.z) * (atMs - a.atMs)) / (b.atMs - a.atMs);
}

/** The sung lines inside the clip, with every time in them moved to clip time and cut to the clip. */
function clipLines(all: LyricLine[], startMs: number, durationMs: number): LyricLine[] {
  const at = (ms: number) => clamp(ms - startMs, 0, durationMs);
  const out: LyricLine[] = [];
  for (const l of [...all].sort((a, b) => a.startMs - b.startMs)) {
    if (!l.text.trim()) continue;
    const line: LyricLine = {
      ...l,
      startMs: at(l.startMs),
      endMs: at(l.endMs),
      notes: l.notes
        .map((n) => ({ ...n, startMs: at(n.startMs), durMs: at(n.startMs + n.durMs) - at(n.startMs) }))
        .filter((n) => n.durMs > 0),
    };
    // Every word is kept (so they still match the text), even one cut to nothing.
    if (l.words) line.words = l.words.map((w) => ({ startMs: at(w.startMs), endMs: at(w.endMs) }));
    if (line.endMs > line.startMs) out.push(line);
  }
  return out;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const key = (atMs: number, z: number): ZoomKey => ({ atMs: Math.round(atMs), z: Math.round(z * 10_000) / 10_000 });
