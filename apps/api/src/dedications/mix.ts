import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpError } from '../errors.ts';
import type { Repo } from '../repo.ts';
import type { AudioStorage } from '../storage/storage.ts';
import type { Ffmpeg } from '../tools/audio.ts';
import { DEDICATION_VIDEO_MS, OPENING_SPOKEN_MS, tributeKey, videoLengthMs } from '../shared.ts';
import type { LyricLine, Recitation, RecitedPart, Song } from '../shared.ts';

export const MIX = {
  bedVolume: 0.12,
  songFadeInMs: 1500,
  closingOverlapMs: 0,
  closingBedVolume: 0.12,
  tailMs: 4000,
  /** The most a song, or the shayari before it, is sped up to keep the video to its length. */
  songMaxSpeed: 1.1,
  voiceMaxSpeed: 1.2,
  songFadeOutMs: 1500,
  /** The song always gets at least this much, however long the words around it are. */
  songMinMs: 30_000,
} as const;

/** Marker for `audio.full` of the combined song; the caller stores the mixed bytes and swaps in the real URL. */
export const COMBINED_AUDIO_MARKER = 'dedication://combined';

export interface MixTimes {
  songStartMs: number;
  closingStartMs: number;
  durationMs: number;
  /** A song too long for the video plays this much faster. */
  songSpeed?: number;
  /** Still too long: it stops here (ms of the song as played), faded out. */
  songStopMs?: number;
  /** A shayari well past its time is spoken this much faster. */
  voiceSpeed?: number;
}

/**
 * The song fades in under the last `songFadeInMs` of the voice; the closing follows the song, then `tailMs` of
 * quiet so the credit card never lies over the last greeting. With `videoMs` (a dedication's length for its
 * photos) the track is held to it: a long song plays a little faster and, if still too long, fades out early;
 * a shayari well over its 35 s is spoken a little faster; and a track under two minutes runs on to two.
 */
export function mixTimes(o: { openingMs: number; songMs: number; closingMs: number; videoMs?: number }): MixTimes {
  const voiceSpeed = o.videoMs && o.openingMs > OPENING_SPOKEN_MS * 1.1 ? Math.min(MIX.voiceMaxSpeed, o.openingMs / OPENING_SPOKEN_MS) : 1;
  const songStartMs = Math.max(0, Math.round(o.openingMs / voiceSpeed) - MIX.songFadeInMs);
  let songMs = o.songMs;
  let songSpeed = 1;
  let songStopMs: number | undefined;
  if (o.videoMs) {
    const room = Math.max(MIX.songMinMs, o.videoMs - songStartMs - (o.closingMs > 0 ? o.closingMs + MIX.tailMs : 0));
    if (songMs > room) {
      songSpeed = Math.min(MIX.songMaxSpeed, songMs / room);
      songMs = Math.round(songMs / songSpeed);
      if (songMs > room) songStopMs = songMs = room;
    }
  }
  const songEnd = songStartMs + songMs;
  const closingStartMs = Math.max(0, songEnd - MIX.closingOverlapMs);
  let durationMs = o.closingMs > 0 ? closingStartMs + o.closingMs + MIX.tailMs : songEnd;
  if (o.videoMs) durationMs = Math.max(durationMs, DEDICATION_VIDEO_MS.min);
  return { songStartMs, closingStartMs, durationMs, ...(songSpeed > 1 && { songSpeed }), ...(songStopMs !== undefined && { songStopMs }), ...(voiceSpeed > 1 && { voiceSpeed }) };
}

const FMT = 'aformat=sample_rates=44100:channel_layouts=stereo';
const sec = (ms: number) => (ms / 1000).toFixed(3).replace(/\.?0+$/, '');
const tempo = (speed: number | undefined) => (speed ? [`atempo=${speed.toFixed(4)}`] : []);

/** The ffmpeg arguments for one track. Inputs: opening, song, [closing], [bed, bed again for the end]. */
export function mixArgs(o: { opening: string; closing?: string; song: string; bed?: string; times: MixTimes; out: string }): string[] {
  const { times: t } = o;
  // The instrumental comes back under the closing, and through any time left after the song.
  const bedAfter = !!o.bed && (!!o.closing || t.durationMs > t.closingStartMs);
  const args: string[] = ['-y', '-i', o.opening, '-i', o.song];
  let next = 2;
  const closingIx = o.closing ? next++ : -1;
  const bedIx = o.bed ? next++ : -1;
  const bed2Ix = bedAfter ? next++ : -1;
  if (o.closing) args.push('-i', o.closing);
  if (o.bed) args.push('-i', o.bed);
  if (o.bed && bedAfter) args.push('-i', o.bed);

  // What is left after the song: the closing, then the quiet tail. The bed plays through it and fades out at the end.
  const afterMs = Math.max(0, t.durationMs - t.closingStartMs);
  const fadeMs = Math.min(MIX.tailMs, afterMs);
  const openingMs = t.songStartMs + MIX.songFadeInMs;
  const fadeOutStart = Math.max(0, openingMs - 1000);
  const f: string[] = [];
  const labels: string[] = [];
  f.push(`[0:a]${[...tempo(t.voiceSpeed), FMT].join(',')}[open]`);
  labels.push('[open]');
  const stop = t.songStopMs === undefined ? [] : [`atrim=0:${sec(t.songStopMs)}`, `afade=t=out:st=${sec(t.songStopMs - MIX.songFadeOutMs)}:d=${sec(MIX.songFadeOutMs)}`];
  f.push(`[1:a]${[...tempo(t.songSpeed), ...stop, `afade=t=in:st=0:d=${sec(MIX.songFadeInMs)}`, FMT, `adelay=${t.songStartMs}|${t.songStartMs}`].join(',')}[song]`);
  labels.push('[song]');
  if (o.bed) {
    f.push(`[${bedIx}:a]${FMT},volume=${MIX.bedVolume},atrim=0:${sec(openingMs)},afade=t=out:st=${sec(fadeOutStart)}:d=1,asetpts=PTS-STARTPTS[bed1]`);
    labels.push('[bed1]');
  }
  if (o.closing) {
    f.push(`[${closingIx}:a]${FMT},adelay=${t.closingStartMs}|${t.closingStartMs}[close]`);
    labels.push('[close]');
  }
  if (bedAfter) {
    f.push(`[${bed2Ix}:a]${FMT},volume=${MIX.closingBedVolume},atrim=0:${sec(afterMs)},afade=t=out:st=${sec(afterMs - fadeMs)}:d=${sec(fadeMs)},asetpts=PTS-STARTPTS,adelay=${t.closingStartMs}|${t.closingStartMs}[bed2]`);
    labels.push('[bed2]');
  }
  f.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0:duration=longest,alimiter=limit=0.95,apad[out]`);
  args.push('-filter_complex', f.join(';'), '-map', '[out]', '-ar', '44100', '-ac', '2', '-c:a', 'aac', '-b:a', '160k', '-t', sec(t.durationMs), o.out);
  return args;
}

/** A line's times in a track played `speed` times as fast. */
const faster = (l: LyricLine, speed: number): LyricLine => ({
  ...l,
  startMs: Math.round(l.startMs / speed),
  endMs: Math.round(l.endMs / speed),
  ...(l.words ? { words: l.words.map((w) => ({ startMs: Math.round(w.startMs / speed), endMs: Math.round(w.endMs / speed) })) } : {}),
});

const shift = (l: LyricLine, by: number): LyricLine => ({
  ...l,
  startMs: l.startMs + by,
  endMs: l.endMs + by,
  ...(l.words ? { words: l.words.map((w) => ({ startMs: w.startMs + by, endMs: w.endMs + by })) } : {}),
});

function spokenLines(part: RecitedPart, prefix: string, section: 'intro' | 'outro', by: number, from: LyricLine | undefined, speed = 1): LyricLine[] {
  return part.lines.map((l, i) => ({
    id: `${prefix}-${i}`,
    section,
    text: l.text,
    part: from?.part ?? 'female',
    startMs: Math.round(l.startMs / speed) + by,
    endMs: Math.round(l.endMs / speed) + by,
    notes: [],
    spoken: true,
  }));
}

/** One song that holds the opening lines, the song's own lines (shifted) and the closing lines. */
export function combinedSong(song: Song, r: Recitation, times: MixTimes): Song {
  const first = song.lines[0];
  const stop = times.songStopMs;
  const sung = song.lines
    .map((l) => (times.songSpeed ? faster(l, times.songSpeed) : l))
    // Lines the fade-out takes are not shown.
    .filter((l) => stop === undefined || l.startMs < stop - MIX.songFadeOutMs)
    .map((l) => (stop !== undefined && l.endMs > stop ? { ...l, endMs: stop } : l));
  return {
    ...song,
    title: '',
    durationMs: times.durationMs,
    audio: { full: COMBINED_AUDIO_MARKER },
    lines: [
      ...spokenLines(r.opening, 'ded-o', 'intro', 0, first, times.voiceSpeed),
      ...sung.map((l) => shift(l, times.songStartMs)),
      ...(r.closing ? spokenLines(r.closing, 'ded-c', 'outro', times.closingStartMs, first) : []),
    ],
  };
}

const missing = () => new HttpError(409, 'recitation_missing', 'Recite the shayari again: it was changed after it was spoken.');

export class DedicationMixer {
  constructor(private deps: { repo: Repo; storage: AudioStorage; ffmpeg: Ffmpeg }) {}

  private async bytes(url: string | undefined): Promise<Uint8Array | undefined> {
    if (!url) return undefined;
    const key = this.deps.storage.keyForUrl(url);
    if (!key) return undefined;
    return (await this.deps.storage.get(key))?.bytes;
  }

  async combined(userId: string, dedicationId: string, song: Song): Promise<{ song: Song; audio: { bytes: Uint8Array; contentType: 'audio/mp4' } }> {
    const d = await this.deps.repo.getDedication(userId, dedicationId);
    const r = d?.recitation;
    if (!d || !r || !d.tribute || r.tributeKey !== tributeKey(d.tribute)) throw missing();
    const opening = await this.bytes(r.opening.url);
    const closing = r.closing ? await this.bytes(r.closing.url) : undefined;
    if (!opening || (r.closing && !closing)) throw missing();
    const songBytes = await this.bytes(song.audio?.full);
    if (!songBytes) throw new HttpError(409, 'song_not_ready', 'The song has no audio yet.');
    const bedBytes = await this.bytes(song.audio?.instrumental).catch(() => undefined);

    // The sung lines can run past the planned length: the closing must not speak over them.
    const songMs = Math.max(song.durationMs, (song.lines.at(-1)?.endMs ?? 0) + 1000);
    const times = mixTimes({ openingMs: r.opening.durationMs, songMs, closingMs: closing && r.closing ? r.closing.durationMs : 0, videoMs: videoLengthMs(d.photoIds.length) });
    const dir = await mkdtemp(join(tmpdir(), 'dedication-mix-'));
    try {
      const put = async (name: string, b: Uint8Array | undefined) => {
        if (!b) return undefined;
        const p = join(dir, name);
        await writeFile(p, b);
        return p;
      };
      const out = join(dir, 'out.m4a');
      const args = mixArgs({
        opening: (await put('opening', opening))!,
        closing: await put('closing', closing),
        song: (await put('song', songBytes))!,
        bed: await put('bed', bedBytes),
        times,
        out,
      });
      await this.deps.ffmpeg(args);
      const bytes = new Uint8Array(await readFile(out));
      return { song: combinedSong(song, { ...r, closing: closing ? r.closing : null }, times), audio: { bytes, contentType: 'audio/mp4' } };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
