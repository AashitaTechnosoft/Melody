import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpError } from '../errors.ts';
import type { Repo } from '../repo.ts';
import type { AudioStorage } from '../storage/storage.ts';
import type { Ffmpeg } from '../tools/audio.ts';
import { tributeKey } from '../shared.ts';
import type { LyricLine, Recitation, RecitedPart, Song } from '../shared.ts';

export const MIX = { bedVolume: 0.12, songFadeInMs: 1500, closingOverlapMs: 0, closingBedVolume: 0.12, tailMs: 4000 } as const;

/** Marker for `audio.full` of the combined song; the caller stores the mixed bytes and swaps in the real URL. */
export const COMBINED_AUDIO_MARKER = 'dedication://combined';

export interface MixTimes {
  songStartMs: number;
  closingStartMs: number;
  durationMs: number;
}

/** The song fades in under the last `songFadeInMs` of the voice; the closing follows the song, then `tailMs` of quiet so the credit card never lies over the last greeting. */
export function mixTimes(o: { openingMs: number; songMs: number; closingMs: number }): MixTimes {
  const songStartMs = Math.max(0, o.openingMs - MIX.songFadeInMs);
  const songEnd = songStartMs + o.songMs;
  const closingStartMs = Math.max(0, songEnd - MIX.closingOverlapMs);
  return { songStartMs, closingStartMs, durationMs: o.closingMs > 0 ? closingStartMs + o.closingMs + MIX.tailMs : songEnd };
}

const FMT = 'aformat=sample_rates=44100:channel_layouts=stereo';
const sec = (ms: number) => (ms / 1000).toFixed(3).replace(/\.?0+$/, '');

/** The ffmpeg arguments for one track. Inputs: opening, song, [closing], [bed, bed again for the closing]. */
export function mixArgs(o: { opening: string; closing?: string; song: string; bed?: string; times: MixTimes; out: string }): string[] {
  const { times: t } = o;
  const args: string[] = ['-y', '-i', o.opening, '-i', o.song];
  let next = 2;
  const closingIx = o.closing ? next++ : -1;
  const bedIx = o.bed ? next++ : -1;
  const bed2Ix = o.bed && o.closing ? next++ : -1;
  if (o.closing) args.push('-i', o.closing);
  if (o.bed) args.push('-i', o.bed);
  if (o.bed && o.closing) args.push('-i', o.bed);

  // The closing's own length: the rest of the track is the quiet tail, where the bed fades out.
  const closingMs = Math.max(0, t.durationMs - t.closingStartMs - MIX.tailMs);
  const openingMs = t.songStartMs + MIX.songFadeInMs;
  const fadeOutStart = Math.max(0, openingMs - 1000);
  const f: string[] = [];
  const labels: string[] = [];
  f.push(`[0:a]${FMT}[open]`);
  labels.push('[open]');
  f.push(`[1:a]afade=t=in:st=0:d=${sec(MIX.songFadeInMs)},${FMT},adelay=${t.songStartMs}|${t.songStartMs}[song]`);
  labels.push('[song]');
  if (o.bed) {
    f.push(`[${bedIx}:a]${FMT},volume=${MIX.bedVolume},atrim=0:${sec(openingMs)},afade=t=out:st=${sec(fadeOutStart)}:d=1,asetpts=PTS-STARTPTS[bed1]`);
    labels.push('[bed1]');
  }
  if (o.closing) {
    f.push(`[${closingIx}:a]${FMT},adelay=${t.closingStartMs}|${t.closingStartMs}[close]`);
    labels.push('[close]');
    if (o.bed) {
      f.push(`[${bed2Ix}:a]${FMT},volume=${MIX.closingBedVolume},atrim=0:${sec(closingMs + MIX.tailMs)},afade=t=out:st=${sec(closingMs)}:d=${sec(MIX.tailMs)},asetpts=PTS-STARTPTS,adelay=${t.closingStartMs}|${t.closingStartMs}[bed2]`);
      labels.push('[bed2]');
    }
  }
  f.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0:duration=longest,alimiter=limit=0.95,apad[out]`);
  args.push('-filter_complex', f.join(';'), '-map', '[out]', '-ar', '44100', '-ac', '2', '-c:a', 'aac', '-b:a', '160k', '-t', sec(t.durationMs), o.out);
  return args;
}

const shift = (l: LyricLine, by: number): LyricLine => ({
  ...l,
  startMs: l.startMs + by,
  endMs: l.endMs + by,
  ...(l.words ? { words: l.words.map((w) => ({ startMs: w.startMs + by, endMs: w.endMs + by })) } : {}),
});

function spokenLines(part: RecitedPart, prefix: string, section: 'intro' | 'outro', by: number, from: LyricLine | undefined): LyricLine[] {
  return part.lines.map((l, i) => ({
    id: `${prefix}-${i}`,
    section,
    text: l.text,
    part: from?.part ?? 'female',
    startMs: l.startMs + by,
    endMs: l.endMs + by,
    notes: [],
    spoken: true,
  }));
}

/** One song that holds the opening lines, the song's own lines (shifted) and the closing lines. */
export function combinedSong(song: Song, r: Recitation, times: MixTimes): Song {
  const first = song.lines[0];
  return {
    ...song,
    title: '',
    durationMs: times.durationMs,
    audio: { full: COMBINED_AUDIO_MARKER },
    lines: [
      ...spokenLines(r.opening, 'ded-o', 'intro', 0, first),
      ...song.lines.map((l) => shift(l, times.songStartMs)),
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

    const times = mixTimes({ openingMs: r.opening.durationMs, songMs: song.durationMs, closingMs: closing && r.closing ? r.closing.durationMs : 0 });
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
