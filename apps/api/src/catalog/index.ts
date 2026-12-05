/**
 * The catalog service behind GET /api/catalog/search and POST /api/catalog/songs.
 *
 * PRIVATE TESTING ONLY: downloading songs from YouTube breaks its terms and the songs' copyright.
 * Licences are needed before anything like this ships to the public.
 */
import { randomUUID } from 'node:crypto';
import type { CatalogHit, CatalogImportResult, Language, Song } from '../shared.ts';
import { HttpError } from '../errors.ts';
import { ActiveJobError } from '../repo.ts';
import type { Repo } from '../repo.ts';
import type { JobRunner } from '../jobs.ts';
import type { AudioStorage } from '../storage/storage.ts';
import type { StemVariants } from '../music/variants.ts';
import { songAudioPrefix } from '../music/acestep.ts';
import type { CatalogService } from './service.ts';
import type { CatalogImporter } from './importer.ts';
import { MAX_SONG_MS, cleanTitle, guessArtist, thumbnailUrl } from './youtube.ts';
import type { YtEntry } from './youtube.ts';

export type { CatalogService } from './service.ts';

/** What the service needs from yt-dlp (YtDlp in youtube.ts). */
export interface CatalogSearcher {
  search(q: string): Promise<CatalogHit[]>;
  info(videoId: string): Promise<YtEntry>;
}

export interface YtCatalogDeps {
  ytdlp: CatalogSearcher;
  repo: Repo;
  jobs: Pick<JobRunner, 'startImport' | 'startReimport' | 'activeJob'>;
  importer: Pick<CatalogImporter, 'run'>;
  /** Where the importer stores the song's audio: a re-import removes the old files from it. */
  storage?: Pick<AudioStorage, 'keyForUrl' | 'delete'>;
  /** Key / tempo variants of the old audio, removed after a re-import. */
  variants?: Pick<StemVariants, 'deleteAll'>;
}

/** Re-imports one user may start per hour (each one downloads and splits the song again on the GPU box). */
export const REIMPORTS_PER_HOUR = 10;

const GRADIENTS: [string, string][] = [
  ['#FF4F81', '#9B6BFF'],
  ['#4F8CFF', '#3DDC97'],
  ['#FF9A4F', '#FF4F81'],
  ['#9B6BFF', '#4F8CFF'],
];

const HIT_CACHE_SIZE = 500;

/** Hindi unless the title is plainly English or Punjabi; the importer refines it from the lyrics. */
function languageFromTitle(text: string): Language {
  if (/[਀-੿]/.test(text) || /\bpunjabi\b/i.test(text)) return 'punjabi';
  return 'hindi';
}

export class YtCatalogService implements CatalogService {
  /** Recent search hits by video id, so an import doesn't have to look the video up again. */
  private hits = new Map<string, CatalogHit>();

  constructor(private deps: YtCatalogDeps) {}

  async search(q: string): Promise<CatalogHit[]> {
    let hits: CatalogHit[];
    try {
      hits = await this.deps.ytdlp.search(q);
    } catch (err) {
      console.warn('[catalog] search:', err instanceof Error ? err.message : err);
      throw new HttpError(502, 'catalog_unavailable', 'Song search is not working right now. Try again in a moment.');
    }
    for (const h of hits) this.remember(h);
    return hits;
  }

  private remember(hit: CatalogHit) {
    this.hits.delete(hit.videoId);
    this.hits.set(hit.videoId, hit);
    while (this.hits.size > HIT_CACHE_SIZE) this.hits.delete(this.hits.keys().next().value!);
  }

  private async lookup(videoId: string): Promise<CatalogHit> {
    const cached = this.hits.get(videoId);
    if (!cached) return this.fetchHit(videoId);
    // Search results can carry YouTube's localised (Devanagari) title; LRCLIB knows songs by their
    // romanised names, which the video page itself usually has. Best effort.
    if (!/[A-Za-z]/.test(cached.title)) {
      const full = await this.fetchHit(videoId).catch(() => undefined);
      if (full && /[A-Za-z]/.test(full.title)) return full;
    }
    return cached;
  }

  private async fetchHit(videoId: string): Promise<CatalogHit> {
    let e: YtEntry;
    try {
      e = await this.deps.ytdlp.info(videoId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // "Sign in to confirm you're not a bot" / "... you're human" is YouTube blocking this server, not a missing video.
      if (!/not a bot|you.re human/i.test(message) && /unavailable|private|not exist|removed|terminated|confirm your age|sign in/i.test(message)) {
        throw new HttpError(404, 'not_found', 'That video is not available.');
      }
      console.warn('[catalog] info:', message);
      throw new HttpError(502, 'catalog_unavailable', 'Could not look up that video. Try again in a moment.');
    }
    if (!e?.title) throw new HttpError(404, 'not_found', 'That video is not available.');
    const durationMs = Math.round((e.duration ?? 0) * 1000);
    const hit: CatalogHit = {
      videoId,
      title: cleanTitle(e.title),
      artist: guessArtist(e.title, e.uploader ?? e.channel),
      originalTitle: e.title,
      durationMs,
      thumbnailUrl: thumbnailUrl(videoId),
    };
    this.remember(hit);
    return hit;
  }

  async importSong(userId: string, videoId: string): Promise<CatalogImportResult> {
    const hit = await this.lookup(videoId);
    if (hit.durationMs > MAX_SONG_MS) throw new HttpError(422, 'too_long', 'That video is longer than 12 minutes; pick the song itself.');
    // yt-dlp reports no duration for live streams and premieres.
    if (hit.durationMs <= 0) throw new HttpError(422, 'not_a_song', 'Live streams cannot be imported.');

    // One library song per video: follow an import in progress, and retry a failed one in place
    // (a new song per Retry left a draft copy behind each time).
    const mine = (await this.deps.repo.listSongs(userId)).filter((s) => s.source === 'catalog' && s.catalog?.videoId === videoId);
    if (mine.some((s) => s.status === 'ready')) throw new HttpError(409, 'already_imported', 'That song is already in your library.');
    for (const s of mine.filter((s) => s.status === 'generating')) {
      const job = await this.deps.jobs.activeJob(s.id);
      if (job) return { song: s, jobId: job.id };
    }
    const earlier = mine[0];

    const id = earlier?.id ?? `song-${randomUUID()}`;
    const hash = [...videoId].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
    const song: Song = {
      id,
      title: hit.title.slice(0, 120) || 'Untitled',
      thoughts: `${hit.title} — ${hit.artist}`,
      mood: 'romantic',
      genre: 'bollywood',
      language: languageFromTitle(`${hit.title} ${hit.originalTitle}`),
      bpm: 90,
      key: 'C major',
      durationMs: hit.durationMs,
      isDuet: false,
      rhythm: 'auto',
      light: false,
      source: 'catalog',
      catalog: { videoId, artist: hit.artist, originalTitle: hit.originalTitle, thumbnailUrl: hit.thumbnailUrl },
      instruments: [],
      ownVoice: false,
      createdAt: earlier?.createdAt ?? new Date().toISOString(),
      coverGradient: GRADIENTS[hash % GRADIENTS.length],
      lines: [],
      status: 'generating',
      archived: false,
      picture: null,
    };
    const job = await this.deps.jobs.startImport(userId, song, (onProgress) => this.deps.importer.run(song, onProgress));
    return { song, jobId: job.id };
  }

  async reimportSong(userId: string, songId: string): Promise<CatalogImportResult> {
    const { repo, jobs } = this.deps;
    const song = await repo.getSong(userId, songId);
    if (!song) throw new HttpError(404, 'not_found', `Song ${songId} was not found.`);
    if (song.source !== 'catalog' || !song.catalog) throw new HttpError(422, 'not_catalog_song', 'Only songs found through search can be fetched again.');
    const running = await jobs.activeJob(song.id);
    if (running) throw new HttpError(409, 'import_running', 'This song is already being fetched. Wait for it to finish.', { jobId: running.id });
    if (song.status !== 'ready') throw new HttpError(409, 'not_ready', 'This song is not ready yet. Get it ready first.');
    if ((await repo.countUse(`reimport:${userId}`, 3_600_000)) > REIMPORTS_PER_HOUR) {
      throw new HttpError(429, 'too_many_requests', 'That’s a lot of re-timing. Try again in an hour.');
    }
    let job;
    try {
      job = await jobs.startReimport(userId, song, (onProgress) => this.deps.importer.run(song, onProgress), (old, now) => this.removeOldAudio(old, now));
    } catch (err) {
      if (!(err instanceof ActiveJobError)) throw err;
      // Another request started one at the same moment.
      const other = await jobs.activeJob(song.id);
      throw new HttpError(409, 'import_running', 'This song is already being fetched. Wait for it to finish.', other ? { jobId: other.id } : undefined);
    }
    return { song, jobId: job.id };
  }

  /** The audio files of `old` that `now` no longer uses, and the key / tempo variants made from them. */
  private async removeOldAudio(old: Song, now: Song) {
    const { storage, variants } = this.deps;
    if (!storage) return;
    const prefix = songAudioPrefix(old.id);
    const kept = new Set(Object.values(now.audio ?? {}));
    for (const url of Object.values(old.audio ?? {})) {
      if (!url || kept.has(url)) continue;
      const key = storage.keyForUrl(url);
      if (!key?.startsWith(prefix)) continue; // not ours (demo audio, another song's)
      await storage.delete(key).catch((err) => console.warn(`[catalog] could not delete ${key}:`, err instanceof Error ? err.message : err));
    }
    // Variants are named after the stems they were made from, so every one left belongs to the old audio.
    await variants?.deleteAll(old.id);
  }
}

