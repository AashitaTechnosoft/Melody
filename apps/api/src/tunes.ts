/**
 * Other tunes of a song. A song plays one piece of music; the rest are kept here: an alternative made in the
 * background after the first, and whatever the song played before its music was made again or switched.
 * Not in `jobs`: a song has one running job there, and the song itself stays ready while a tune is made.
 */
import { randomUUID } from 'node:crypto';
import type { LyricLine, Song, SongTune } from './shared.ts';
import type { MusicProvider } from './music/provider.ts';
import type { Repo, StoredTune, TuneData } from './repo.ts';
import type { AudioStorage } from './storage/storage.ts';
import { songAudioPrefix } from './music/acestep.ts';

/** The most tunes kept beside the one the song plays; the oldest go first. */
export const TUNES_MAX = 6;

const BEAT_MS = 10_000;
const STALE_MS = 60_000;

/** `lines` with the times, notes and word times of the same lines in `timed` (a line edited meanwhile keeps its own). */
export function withTimes(lines: LyricLine[], timed: LyricLine[] = []): LyricLine[] {
  return lines.map((line) => {
    const t = timed.find((x) => x.id === line.id && x.text === line.text);
    if (!t) return line;
    // Word times belong to the audio they were measured on: none from the new audio means none at all.
    const { words: _old, ...l } = line;
    return { ...l, startMs: t.startMs, endMs: t.endMs, notes: t.notes, ...(t.words ? { words: t.words } : {}) };
  });
}

/** What changes with the music; the rest (title, photos, picture, thoughts) is the song's own. */
function dataOf(song: Song): TuneData {
  const { audio, lines, bpm, key, durationMs, isDuet, genre, blendGenres, rhythm, light, instruments, ownVoice, styleText } = song;
  return { audio: audio ?? {}, lines, bpm, key, durationMs, isDuet, genre, blendGenres, rhythm, light, instruments, ownVoice, styleText };
}

const sameWords = (a: LyricLine[], b: LyricLine[]) => a.length === b.length && a.every((l, i) => l.text === b[i]!.text);
const urlsOf = (audio: Song['audio']) => Object.values(audio ?? {}).filter((u): u is string => !!u);
const sameAudio = (a: Song['audio'], b: Song['audio']) => urlsOf(a).some((u) => urlsOf(b).includes(u));

export class SongTunes {
  /** Where the audio is, to delete it with its tune. Unset (some tests): files stay. */
  storage?: AudioStorage;
  /** Tunes this process is making. */
  private making = new Set<string>();

  constructor(
    private repo: Repo,
    private provider: MusicProvider,
    private background: (work: Promise<unknown>) => void,
    private opts: { now?: () => number; staleMs?: number; beatMs?: number } = {},
  ) {}

  /** The song's other tunes as its owner sees them, newest first. One left by a server that stopped, or that failed, is not shown. */
  async list(userId: string, song: Song): Promise<SongTune[]> {
    return (await this.repo.listTunes(userId, song.id)).flatMap((t): SongTune[] => {
      if (t.status === 'making') return this.alive(t) ? [{ id: t.id, status: 'making', createdAt: t.createdAt }] : [];
      if (t.status !== 'ready' || !t.data || sameAudio(t.data.audio, song.audio)) return [];
      return [{ id: t.id, status: 'ready', createdAt: t.createdAt, durationMs: t.data.durationMs, audio: t.data.audio, ...(sameWords(t.data.lines, song.lines) ? {} : { otherLyrics: true }) }];
    });
  }

  /** Keeps the music the song plays now, before it gets other music or none. */
  async keep(userId: string, song: Song): Promise<void> {
    if (song.source === 'catalog' || !urlsOf(song.audio).length) return;
    const kept = await this.repo.listTunes(userId, song.id);
    if (kept.some((t) => sameAudio(t.data?.audio, song.audio))) return;
    const now = this.time();
    await this.repo.addTune(userId, { id: randomUUID(), songId: song.id, status: 'ready', data: dataOf(song), createdAt: now, updatedAt: now });
  }

  /** Makes one more tune for the song in the background. Best effort: a failure is only logged, the song is there. */
  start(userId: string, song: Song): void {
    this.background(this.make(userId, song).catch((err) => console.warn(`[tunes] ${song.id}:`, err instanceof Error ? err.message : err)));
  }

  private async make(userId: string, song: Song): Promise<void> {
    for (const t of await this.repo.listTunes(userId, song.id)) if (t.status === 'making' && !this.alive(t)) await this.repo.deleteTune(userId, t.id);
    const now = this.time();
    const tune: StoredTune = { id: randomUUID(), songId: song.id, status: 'making', data: null, createdAt: now, updatedAt: now };
    if (!(await this.repo.addTune(userId, tune))) return; // one is being made already
    this.making.add(tune.id);
    const beat = setInterval(() => void this.repo.updateTune(userId, { ...tune, updatedAt: this.time() }).catch(() => {}), this.opts.beatMs ?? BEAT_MS);
    beat.unref?.();
    try {
      const voiceReferenceUrl = song.ownVoice ? (await this.repo.getVoiceProfile(userId))?.consentAudioUrl : undefined;
      const { audio, lines } = await this.provider.generate(song, () => {}, { voiceReferenceUrl });
      clearInterval(beat);
      const data = dataOf({ ...song, audio, lines: withTimes(song.lines, lines) });
      // Gone: the song was deleted meanwhile, and its other files with it.
      if (!(await this.repo.updateTune(userId, { ...tune, status: 'ready', data, updatedAt: this.time() }))) await this.deleteFiles(song.id, audio);
      else await this.prune(userId, song.id);
    } catch (err) {
      clearInterval(beat);
      await this.repo.updateTune(userId, { ...tune, status: 'failed', updatedAt: this.time() }).catch(() => {});
      throw err;
    } finally {
      this.making.delete(tune.id);
    }
  }

  /** The song playing that tune; what it played is kept in its place. Undefined: no such tune, or not ready. */
  async use(userId: string, song: Song, tuneId: string): Promise<Song | undefined> {
    const tune = (await this.repo.listTunes(userId, song.id)).find((t) => t.id === tuneId);
    if (tune?.status !== 'ready' || !tune.data) return undefined;
    // Kept first, removed last: a crash in between leaves a tune twice, never not at all.
    await this.keep(userId, song);
    // Cleared first: what the tune was made without is absent from its data, and must not stay from the other music.
    const own = { ...song };
    for (const k of ['blendGenres', 'rhythm', 'light', 'instruments', 'ownVoice', 'styleText'] as const) delete own[k];
    const saved = await this.repo.saveSong(userId, { ...own, ...tune.data, status: 'ready' });
    await this.repo.deleteTune(userId, tune.id);
    await this.prune(userId, song.id);
    return saved;
  }

  /** Drops the oldest tunes over the limit, and failed ones, with their files unless the song or a kept tune plays them. */
  async prune(userId: string, songId: string): Promise<void> {
    const all = await this.repo.listTunes(userId, songId);
    const ready = all.filter((t) => t.status === 'ready');
    const old = [...ready.slice(TUNES_MAX), ...all.filter((t) => t.status === 'failed')];
    if (!old.length) return;
    const song = await this.repo.getSong(userId, songId);
    const used = new Set([...urlsOf(song?.audio), ...ready.slice(0, TUNES_MAX).flatMap((t) => urlsOf(t.data?.audio))]);
    for (const t of old) {
      await this.repo.deleteTune(userId, t.id);
      await this.deleteFiles(songId, t.data?.audio, used);
    }
  }

  private async deleteFiles(songId: string, audio: Song['audio'], used = new Set<string>()) {
    for (const url of urlsOf(audio)) {
      const key = used.has(url) ? undefined : this.storage?.keyForUrl(url);
      if (!key?.startsWith(songAudioPrefix(songId))) continue;
      await this.storage!.delete(key).catch((err) => console.warn(`[tunes] could not delete ${key}:`, err instanceof Error ? err.message : err));
    }
  }

  private alive(t: StoredTune): boolean {
    return this.making.has(t.id) || this.now() - Date.parse(t.updatedAt) < (this.opts.staleMs ?? STALE_MS);
  }

  private now() {
    return this.opts.now?.() ?? Date.now();
  }

  private time() {
    return new Date(this.now()).toISOString();
  }
}
