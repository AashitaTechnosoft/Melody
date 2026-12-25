/**
 * Removing a user's things. Their rows go by cascade with the user; the audio they stored does not,
 * so it is found from those rows and deleted first (a failed pass leaves the rows for the next one).
 *
 * Device guests (POST /api/auth/guest) unseen for GUEST_KEEP_DAYS are deleted this way.
 */
import type { Song } from './shared.ts';
import type { Repo, StoredTake, StoredTune } from './repo.ts';
import type { AudioStorage } from './storage/storage.ts';
import type { StemVariants } from './music/variants.ts';
import type { ToolRunner } from './tools/runner.ts';
import { songAudioPrefix } from './music/acestep.ts';
import { userPhotoKeys } from './photos/routes.ts';

/** A guest that made no request for this long is deleted with everything it made. */
export const GUEST_KEEP_DAYS = 90;

export interface AccountsDeps {
  repo: Repo;
  storage: AudioStorage;
  stemVariants?: Pick<StemVariants, 'deleteAll'>;
  tools?: Pick<ToolRunner, 'remove'>;
}

export class Accounts {
  constructor(private deps: AccountsDeps) {}

  /**
   * The stored audio of a song and of its takes: generated audio under songs/<id>/ (its
   * other tunes' too), take
   * recordings uploaded through /api/takes/:id/audio and key / tempo variants. Other URLs (demo
   * audio, someone else's recording a take points at) are left alone. `strict`: a storage error
   * throws instead of being logged.
   */
  async deleteSongFiles(song: Song, takes: StoredTake[], tunes: StoredTune[], strict = false) {
    await this.deleteUrls(takes.flatMap((t) => (this.owns(t.audioUrl, `takes/${t.id}-`) ? [t.audioUrl] : [])), strict);
    await this.deleteUrls([song.audio, ...tunes.map((t) => t.data?.audio)].flatMap((a) => Object.values(a ?? {})).filter((u): u is string => this.owns(u, songAudioPrefix(song.id))), strict);
    await this.deps.stemVariants?.deleteAll(song.id);
  }

  /** The user, their rows and their stored audio. */
  async deleteUser(userId: string) {
    const { repo } = this.deps;
    for (const song of await repo.listSongs(userId)) await this.deleteSongFiles(song, [], await repo.listTunes(userId, song.id), true);
    const takes = await repo.listTakes(userId);
    await this.deleteUrls(takes.flatMap((t) => (this.owns(t.audioUrl, `takes/${t.id}-`) ? [t.audioUrl] : [])), true);
    if (this.deps.tools) for (const run of await repo.listToolRuns(userId, 100_000)) await this.deps.tools.remove(userId, run.id);
    const consent = (await repo.getVoiceProfile(userId))?.consentAudioUrl;
    await this.deleteUrls([consent].filter((u): u is string => this.owns(u, `consent/${userId}-`)), true);
    for (const key of await userPhotoKeys(repo, this.deps.storage, userId)) await this.deps.storage.delete(key);
    const videos = await repo.listPhotoVideos(userId, 100_000);
    await this.deleteUrls(videos.flatMap((v) => (this.owns(v.url, 'videos/') ? [v.url] : [])), true);
    await repo.deleteUser(userId);
  }

  /** Deletes device guests unseen for `keepDays`, a batch at a time; returns how many went. */
  async sweepGuests(now = new Date(), keepDays = GUEST_KEEP_DAYS, batch = 50): Promise<number> {
    const ids = await this.deps.repo.staleGuests(new Date(now.getTime() - keepDays * 86_400_000), batch);
    let deleted = 0;
    for (const id of ids) {
      try {
        await this.deleteUser(id);
        deleted++;
      } catch (err) {
        console.warn(`[accounts] could not delete guest ${id}:`, err instanceof Error ? err.message : err);
      }
    }
    return deleted;
  }

  private owns(url: string | undefined, prefix: string): url is string {
    return !!url && !!this.deps.storage.keyForUrl(url)?.startsWith(prefix);
  }

  /** Strict when deleting a user: a storage outage must not delete the rows that lead to the files. */
  private async deleteUrls(urls: string[], strict: boolean) {
    for (const url of urls) {
      const key = this.deps.storage.keyForUrl(url)!;
      try {
        await this.deps.storage.delete(key);
      } catch (err) {
        if (strict) throw err;
        console.warn(`[storage] could not delete ${key}:`, err instanceof Error ? err.message : err);
      }
    }
  }
}
