/**
 * Times the lines and words of a catalog song that is already imported again from its vocal, as
 * imports now do (sync.ts). The stored lines are the prior. Each new line keeps the section and part
 * of the line it is (or repeats), so a part the user corrected stays; notes come from the pitch again.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LyricLine, Song } from '../shared.ts';
import type { AudioStorage } from '../storage/storage.ts';
import { ACESTEP_LANGUAGE } from '../music/acestep.ts';
import type { FfmpegRunner } from '../music/own-voice.ts';
import type { StemSplitClient } from '../music/split.ts';
import { vocalPitch, type Hear, type TimingLog } from '../music/timing.ts';
import { syncCatalogLines, wrongLyrics, type SyncResult, type SyncedLine } from './sync.ts';

/** The song's lines as timed: ids in order, section and part from the line each one comes from. */
export function retimedLines(song: Pick<Song, 'id' | 'lines'>, synced: SyncedLine[]): LyricLine[] {
  return synced.map((s, i) => {
    const from = song.lines[s.from];
    return {
      id: `${song.id}-l${i}`,
      section: from?.section ?? 'verse',
      text: s.text,
      part: from?.part ?? 'both',
      startMs: s.startMs,
      endMs: s.endMs,
      notes: s.notes,
      ...(s.words ? { words: s.words } : {}),
    };
  });
}

export interface RetimeDeps {
  storage: Pick<AudioStorage, 'get' | 'keyForUrl'>;
  splitter: Pick<StemSplitClient, 'splitAudio'>;
  ffmpeg?: FfmpegRunner;
  hear?: Hear;
  log?: TimingLog;
}

export interface Retimed {
  lines: LyricLine[];
  sync: SyncResult;
}

/** A retime giving fewer lines than this, or under this share of the stored ones, is not saved. */
const MIN_LINES = 4;
const KEEP_SHARE = 0.5;

/**
 * The song's lines timed from its stored vocal. Throws when the song has no vocal to time from, or
 * when far fewer lines come back than it has.
 */
export async function retimeSong(song: Song, deps: RetimeDeps): Promise<Retimed> {
  if (song.source !== 'catalog') throw new Error(`${song.id} is not a catalog song`);
  if (song.lines.length < MIN_LINES) throw new Error(`${song.id} has too few lines`);
  const url = song.audio?.maleVocal ?? song.audio?.femaleVocal;
  const key = url && deps.storage.keyForUrl(url);
  const stored = key ? await deps.storage.get(key) : undefined;
  if (!stored) throw new Error(`${song.id} has no stored vocal`);
  const dir = await mkdtemp(join(tmpdir(), 'songmate-retime-'));
  try {
    const mp3 = join(dir, 'vocals.mp3');
    await writeFile(mp3, stored.bytes);
    const track = await vocalPitch(mp3, join(dir, 'vocals.flac'), deps.splitter, deps.ffmpeg);
    const prior = [...song.lines].sort((a, b) => a.startMs - b.startMs);
    const sync = await syncCatalogLines(
      { prior, track, durationMs: song.durationMs || track.durationMs, vocals: stored.bytes, language: ACESTEP_LANGUAGE[song.language], label: `${song.id} "${song.title}"` },
      deps.hear,
      deps.log,
    );
    if (wrongLyrics(sync)) throw new Error(`${song.id}'s lyrics are not the words sung in its recording (another song's); keeping the stored lines`);
    const lines = retimedLines({ id: song.id, lines: prior }, sync.lines);
    // As the importer: too few lines back means the timing went wrong, not that the song lost its words.
    if (lines.length < MIN_LINES || lines.length < KEEP_SHARE * song.lines.length) {
      throw new Error(`${song.id} came back with ${lines.length} of its ${song.lines.length} lines; keeping the stored ones`);
    }
    return { lines, sync };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
