/**
 * A catalog song's audio and video lookups from more than one place, so an import almost never
 * fails: YouTube through the GPU box, YouTube here, then JioSaavn by the song's name. Each place
 * gets a couple of tries when the failure looks passing (a timeout, a dropped connection, a busy
 * server); a refusal that will not change (blocked address, missing video, song not found) moves
 * on at once.
 *
 * PRIVATE TESTING ONLY, like the rest of the catalog.
 */
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import type { WantedSong } from './saavn.ts';
import type { YtEntry } from './youtube.ts';

export interface SongToFetch extends WantedSong {
  videoId: string;
}

/** One place to get the audio from. Writes into `dir` (empty, its own) and returns the file. */
export interface AudioSource {
  name: string;
  download(song: SongToFetch, dir: string, onProgress?: (fraction: number) => void): Promise<string>;
}

export interface RetryOptions {
  /** Tries per source for passing failures. Default 3. */
  attempts?: number;
  /** Wait before try n+1 (ms). Default 2 s, 6 s. */
  delaysMs?: number[];
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Failures that may well go away on a quick second try: a dropped connection, a busy server. Not a
 * timeout (the next place is a better bet than waiting as long again), nor a refusal that will not
 * change (YouTube blocking this address, a video that is gone, a song JioSaavn does not have).
 */
export function isPassing(err: unknown): boolean {
  if (err && typeof err === 'object' && 'permanent' in err && err.permanent) return false;
  const m = message(err);
  if (/not a bot|sign in|unavailable|private|not exist|removed|terminated|confirm your age|copyright|not on jiosaavn|not a valid/i.test(m)) return false;
  if (/took too long|timed? ?out|timeout|aborted/i.test(m)) return false;
  return /ECONN|ENOTFOUND|EAI_AGAIN|EPIPE|socket|network|fetch failed|HTTP 5\d\d|HTTP 429|\b50[0234]\b|temporar|unreadable|connection|reset|empty/i.test(m);
}

const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Runs `work` up to `attempts` times while its failures look passing. */
export async function withRetries<T>(work: (attempt: number) => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const attempts = Math.max(1, opts.attempts ?? 3);
  const delays = opts.delaysMs ?? [2000, 6000];
  for (let i = 0; ; i++) {
    try {
      return await work(i);
    } catch (err) {
      if (i + 1 >= attempts || !isPassing(err)) throw err;
      await (opts.sleep ?? sleepMs)(delays[Math.min(i, delays.length - 1)] ?? 0);
    }
  }
}

/** Shortens a source's error for the one-line summary shown to the user. */
function short(m: string): string {
  if (/not a bot|sign in/i.test(m)) return 'blocked';
  if (/unavailable|private|not exist|removed|terminated/i.test(m)) return 'video unavailable';
  if (/not on jiosaavn/i.test(m)) return 'not found';
  if (/took too long|timed? ?out|timeout|aborted/i.test(m)) return 'timed out';
  return m.replace(/^Could not download the song:\s*/i, '').replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/, '').slice(0, 80);
}

/** Tries each source in turn (each with retries) until one hands over the audio. */
export class FallbackAudio {
  constructor(
    private sources: AudioSource[],
    private opts: RetryOptions = {},
  ) {}

  async downloadAudio(song: SongToFetch, dir: string, onProgress?: (fraction: number) => void): Promise<string> {
    const log = this.opts.log ?? ((m: string) => console.warn(m));
    const failed: string[] = [];
    for (const source of this.sources) {
      try {
        const file = await withRetries(async (attempt) => {
          // A fresh folder per try, so a half-written file from the last one is never picked up.
          const own = await mkdtemp(join(dir, `${source.name.replace(/\W+/g, '-')}-${attempt}-`));
          return source.download(song, own, onProgress);
        }, this.opts);
        if (failed.length) log(`[catalog] ${song.videoId}: got the audio from ${source.name} after ${failed.join('; ')}`);
        return file;
      } catch (err) {
        log(`[catalog] ${song.videoId}: ${source.name} failed: ${message(err)}`);
        failed.push(`${source.name}: ${short(message(err))}`);
      }
    }
    throw new Error(`Could not download the song right now (${failed.join('; ')}). Try again in a few minutes.`);
  }
}

/** One way to look a video up (yt-dlp here or on the GPU box, a search for its id). */
export type VideoLookup = { name: string; info(videoId: string): Promise<YtEntry> };

/**
 * Video metadata from the first lookup that answers. A missing video is reported as soon as one
 * lookup says so plainly; a blocked or failing one moves on to the next.
 */
export class FallbackInfo {
  constructor(
    private lookups: VideoLookup[],
    private opts: RetryOptions = {},
  ) {}

  async info(videoId: string): Promise<YtEntry> {
    const errors: string[] = [];
    for (const l of this.lookups) {
      try {
        const e = await withRetries(() => l.info(videoId), { ...this.opts, attempts: this.opts.attempts ?? 2 });
        if (e?.title) return e;
        errors.push(`${l.name}: no title`);
      } catch (err) {
        const m = message(err);
        if (!/not a bot|you.re human/i.test(m) && /unavailable|private|not exist|removed|terminated|confirm your age/i.test(m)) throw err;
        errors.push(`${l.name}: ${m}`);
      }
    }
    throw new Error(`Looking up the video failed: ${errors.join('; ')}`);
  }
}
