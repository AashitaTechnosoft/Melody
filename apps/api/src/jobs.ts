import { randomUUID } from 'node:crypto';
import type { Song } from './shared.ts';
import { ActiveJobError, JobFinishedError } from './repo.ts';
import type { Repo } from './repo.ts';
import type { GenerationProgress, GenerationStep, MusicProvider } from './music/provider.ts';
import { messages } from './notify.ts';
import { SongTunes, withTimes } from './tunes.ts';
import type { Notifier, PushMessage } from './notify.ts';

export type JobStatus = 'queued' | 'running' | 'done' | 'failed';

export interface Job {
  id: string;
  /** `import_catalog`: a catalog song being downloaded, split and analysed (apps/api/src/catalog). */
  kind: 'generate_song' | 'import_catalog';
  /** Owner of the song. */
  userId: string;
  songId: string;
  status: JobStatus;
  /** 0..100 */
  progress: number;
  step: GenerationStep;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

/** What GET /api/jobs/:id returns. `song` is included once the job is done. */
export interface JobView {
  id: string;
  songId: string;
  status: JobStatus;
  progress: number;
  step: GenerationStep;
  error?: string;
  song?: Song;
}

/** What an import task hands back: the song fields it worked out (lines, audio, …). */
export interface ImportOutcome {
  patch: Partial<Song>;
  /** Removes the stored audio again (the song was deleted while importing). */
  discard(): Promise<void>;
}

/**
 * The work of an `import_catalog` job (catalog/importer.ts). It reports progress and throws an
 * Error with a message fit for the user when the song can't be imported.
 */
export type ImportTask = (onProgress: (p: GenerationProgress) => Promise<void>) => Promise<ImportOutcome>;

const STUCK_MESSAGE = 'Making the music took too long. Please try again.';

/** A running job is saved this often, so a quiet one is known to have died with its server. */
const BEAT_MS = 10_000;
const STALE_MS = 60_000;
export const INTERRUPTED = 'The server restarted while this was running. Please try again.';

const active = (job: Job) => job.status === 'queued' || job.status === 'running';

export class JobRunner {
  /** Jobs this process is running, each with its chain of saves (a newer save never lands before an older one). */
  private saves = new Map<string, Promise<unknown>>();
  /** The songs' other tunes: what is kept when music is made again, and alternatives. */
  readonly tunes: SongTunes;

  constructor(
    private repo: Repo,
    private provider: MusicProvider,
    /** Told about work that outlives its request, so serverless hosts don't stop it. */
    private background: (work: Promise<unknown>) => void = () => {},
    /** Give up on jobs that have reported nothing for this long (serverless hosts can stop one midway). Unset: never. */
    private staleAfterMs?: number,
    /** Tells the owner's devices when a song is ready or failed (push.ts). Unset: nobody is told. */
    private notifier?: Notifier,
    /** Clock and heartbeat timings (tests shorten them). */
    private opts: { now?: () => number; staleMs?: number; beatMs?: number } = {},
  ) {
    this.tunes = new SongTunes(repo, provider, background, opts);
  }

  /** Best effort: a message that can't be sent never changes how the job ended. */
  private async tell(userId: string, message: PushMessage) {
    try {
      await this.notifier?.send(userId, message);
    } catch (err) {
      console.warn('[jobs] could not send a notification:', err instanceof Error ? err.message : err);
    }
  }

  /**
   * Starts a catalog import (catalog/index.ts) and saves the song as `generating`. Free: no
   * credits are spent. On success the song becomes `ready` with the task's fields; on failure it
   * goes back to `draft` without audio and the job carries the task's error message.
   */
  async startImport(userId: string, song: Song, task: ImportTask): Promise<Job> {
    const now = new Date().toISOString();
    const job: Job = {
      id: `job-${randomUUID()}`,
      kind: 'import_catalog',
      userId,
      songId: song.id,
      status: 'queued',
      progress: 0,
      step: 'downloading',
      createdAt: now,
      updatedAt: now,
    };
    // A `generating` song without a live job is taken for one whose server died, so the job is saved
    // before the song turns `generating` (and after it exists: jobs.song_id references songs).
    await this.repo.saveSong(userId, { ...song, status: 'draft' });
    await this.repo.saveJob(job);
    await this.repo.saveSong(userId, { ...song, status: 'generating' });
    this.background(this.tracked(job, () => this.runImport(job, task)));
    return job;
  }

  /**
   * Runs a ready catalog song's import again in place (same song id, so its links and takes stay).
   * The song stays `ready` with its old lines and audio until the new ones are saved, so it can be
   * sung meanwhile and a failure (or a server that stops) leaves it as it was. After the save,
   * `replaced` gets the song as it was, to remove its old audio. Throws ActiveJobError when the song
   * already has a job.
   */
  async startReimport(userId: string, song: Song, task: ImportTask, replaced: (old: Song, now: Song) => Promise<void>): Promise<Job> {
    const now = new Date().toISOString();
    const job: Job = {
      id: `job-${randomUUID()}`,
      kind: 'import_catalog',
      userId,
      songId: song.id,
      status: 'queued',
      progress: 0,
      step: 'downloading',
      createdAt: now,
      updatedAt: now,
    };
    await this.repo.saveJob(job);
    this.background(this.tracked(job, () => this.runImport(job, task, replaced)));
    return job;
  }

  /** `replaced` set: a re-import of a ready song (startReimport), which a failure leaves untouched. */
  private async runImport(job: Job, task: ImportTask, replaced?: (old: Song, now: Song) => Promise<void>) {
    // Progress can be reported from timers; chain the writes so an old one never lands after a newer one.
    let writes: Promise<unknown> = Promise.resolve();
    const progress = (p: GenerationProgress) => {
      const next = writes.then(() => this.update(job, { step: p.step, progress: Math.round(Math.max(job.progress, Math.min(99, p.progress))) }));
      writes = next.catch(() => {});
      return next;
    };
    try {
      await this.update(job, { status: 'running' });
      const outcome = await task(progress);
      await writes;
      const latest = await this.repo.getSong(job.userId, job.songId);
      if (!latest) {
        // Deleted while importing: its job row went with it, so only the stored audio is left to remove.
        await outcome.discard().catch((err) => console.warn(`[jobs] ${job.id} cleanup:`, err instanceof Error ? err.message : err));
        return;
      }
      const ready = await this.repo.saveSong(job.userId, { ...latest, ...outcome.patch, status: 'ready' });
      // Best effort: old audio left behind costs storage, not the song.
      await replaced?.(latest, ready).catch((err) => console.warn(`[jobs] ${job.id} cleanup:`, err instanceof Error ? err.message : err));
      await this.update(job, { status: 'done', step: 'done', progress: 100 });
      if (!replaced) await this.tell(job.userId, messages.songReady(ready)); // a re-import is watched on the song's page
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[jobs] ${job.id} failed:`, message);
      await writes;
      if (replaced) {
        // The song keeps its lines and audio; only the job tells what went wrong.
        await this.update(job, { status: 'failed', error: message }).catch((e) => console.warn(`[jobs] ${job.id} could not be ended:`, e instanceof Error ? e.message : e));
        return;
      }
      const latest = await this.repo.getSong(job.userId, job.songId);
      if (!latest) return;
      const draft: Song = { ...latest, status: 'draft' };
      delete draft.audio;
      await this.repo.saveSong(job.userId, draft);
      await this.update(job, { status: 'failed', error: message });
      await this.tell(job.userId, messages.importFailed(latest, message));
    }
  }

  /**
   * Starts generation for a song (or returns the job already running for it). `alternative`: once the song has
   * its first music, another tune is made in the background.
   */
  async startGeneration(userId: string, song: Song, { alternative = false } = {}): Promise<{ job: Job; existing: boolean }> {
    if (this.staleAfterMs !== undefined) {
      // Whatever the song's status: a job can also die after its song was saved as ready.
      await this.repo.recoverStuckSong(song.id, this.staleAfterMs, STUCK_MESSAGE);
      song = (await this.repo.getSong(userId, song.id)) ?? song;
    }
    const running = await this.activeJob(song.id);
    if (running) return { job: running, existing: true };

    const now = new Date().toISOString();
    const job: Job = {
      id: `job-${randomUUID()}`,
      kind: 'generate_song',
      userId,
      songId: song.id,
      status: 'queued',
      progress: 0,
      step: 'composing',
      createdAt: now,
      updatedAt: now,
    };
    try {
      await this.repo.saveJob(job);
    } catch (err) {
      // Another request started it at the same moment: join that one.
      const other = err instanceof ActiveJobError ? await this.repo.activeJobForSong(song.id) : undefined;
      if (other) return { job: other, existing: true };
      throw err;
    }
    await this.repo.saveSong(userId, { ...song, status: 'generating' });
    this.background(this.tracked(job, () => this.run(job, song, alternative)));
    return { job, existing: false };
  }

  /** The song's queued or running job, if one is still alive (a dead one is failed on the way). */
  async activeJob(songId: string): Promise<Job | undefined> {
    const job = await this.repo.activeJobForSong(songId);
    return job && (await this.checkAlive(job)).status !== 'failed' ? job : undefined;
  }

  /**
   * The song as it should be read: one left `generating` by a server that stopped goes back to
   * what it was (ready if it had audio before, else draft), and its job fails with INTERRUPTED.
   */
  async settle(userId: string, song: Song): Promise<Song> {
    song = await this.refresh(userId, song);
    if (song.status !== 'generating' || (await this.activeJob(song.id))) return song;
    // Jobs are saved before their song turns `generating`, so no live job here means none is coming.
    const now = await this.repo.getSong(userId, song.id);
    if (now?.status !== 'generating' || (await this.activeJob(song.id))) return now ?? song;
    console.warn(`[jobs] ${song.id} was left generating without a job`);
    return this.putBack(userId, now);
  }

  /** The song, freed first if it is stuck on a job that has been quiet for `staleAfterMs` (when set). */
  async refresh(userId: string, song: Song): Promise<Song> {
    if (song.status !== 'generating' || this.staleAfterMs === undefined) return song;
    await this.repo.recoverStuckSong(song.id, this.staleAfterMs, STUCK_MESSAGE);
    return (await this.repo.getSong(userId, song.id)) ?? song;
  }

  /** A song whose job died: ready again if it was a made song with music before, else a draft without audio. */
  private async putBack(userId: string, song: Song): Promise<Song> {
    const back: Song = { ...song, status: song.source !== 'catalog' && song.audio ? 'ready' : 'draft' };
    if (back.status === 'draft') delete back.audio;
    return this.repo.saveSong(userId, back);
  }

  /** Runs a job's work with a heartbeat; its saves stay in order until the last one. */
  private async tracked(job: Job, work: () => Promise<void>) {
    this.saves.set(job.id, Promise.resolve());
    const beat = setInterval(() => void this.update(job, {}).catch((err) => console.warn(`[jobs] ${job.id} beat:`, err instanceof Error ? err.message : err)), this.opts.beatMs ?? BEAT_MS);
    beat.unref?.(); // a job that never ends must not keep the process alive
    try {
      await work();
    } finally {
      clearInterval(beat);
      await this.saves.get(job.id);
      this.saves.delete(job.id);
    }
  }

  private update(job: Job, patch: Partial<Job>): Promise<void> {
    Object.assign(job, patch, { updatedAt: new Date(this.now()).toISOString() });
    // Each save writes the job as it is by then, after the save before it.
    const next = (this.saves.get(job.id) ?? Promise.resolve()).then(async () => void (await this.repo.saveJob(job)));
    if (this.saves.has(job.id)) this.saves.set(job.id, next.catch(() => {}));
    return next;
  }

  private now() {
    return this.opts.now?.() ?? Date.now();
  }

  /** A queued or running job nobody saved for a minute, and not running here: fail it and put its song back. */
  private async checkAlive(job: Job): Promise<Job> {
    if (!active(job) || this.saves.has(job.id) || this.now() - Date.parse(job.updatedAt) < (this.opts.staleMs ?? STALE_MS)) return job;
    console.warn(`[jobs] ${job.id} was left ${job.status} by a server that stopped`);
    const song = await this.repo.getSong(job.userId, job.songId);
    if (song?.status === 'generating') await this.putBack(job.userId, song);
    const failed: Job = { ...job, status: 'failed', error: INTERRUPTED, updatedAt: new Date(this.now()).toISOString() };
    await this.repo.saveJob(failed);
    return failed;
  }

  private async run(job: Job, song: Song, alternative: boolean) {
    let saved = false;
    try {
      await this.update(job, { status: 'running' });
      const voiceReferenceUrl = song.ownVoice ? (await this.repo.getVoiceProfile(job.userId))?.consentAudioUrl : undefined;
      const { audio, lines } = await this.provider.generate(
        song,
        (p) => this.update(job, { step: p.step, progress: Math.round(Math.max(job.progress, Math.min(99, p.progress))) }),
        { voiceReferenceUrl },
      );
      await this.update(job, { progress: 99 }); // throws if the job was given up meanwhile
      // Re-read: the song may have been edited while generating; keep the latest fields.
      const latest = await this.repo.getSong(job.userId, song.id);
      if (!latest) return; // deleted while generating (its job row went with it)
      await this.tunes.keep(job.userId, latest);
      const made = await this.repo.saveSong(job.userId, { ...latest, status: 'ready', audio, lines: withTimes(latest.lines, lines) });
      saved = true;
      await this.update(job, { status: 'done', step: 'done', progress: 100 });
      if (alternative && !song.audio && !song.ownVoice) this.tunes.start(job.userId, made);
      else await this.tunes.prune(job.userId, song.id).catch((err) => console.warn('[tunes]', err instanceof Error ? err.message : err));
      await this.tell(job.userId, messages.songReady(latest));
    } catch (err) {
      if (err instanceof JobFinishedError) return; // given up as stuck: the song may have a newer job by now
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[jobs] ${job.id} failed:`, message);
      try {
        // The song is there: only this last write is missing.
        if (saved) {
          await this.update(job, { status: 'done', step: 'done', progress: 100 });
          const ready = await this.repo.getSong(job.userId, song.id);
          if (ready) await this.tell(job.userId, messages.songReady(ready));
          return;
        }
        const latest = await this.repo.getSong(job.userId, song.id);
        if (!latest) return;
        // The job first: if it was given up meanwhile, the song may have a newer one and is left alone.
        await this.update(job, { status: 'failed', error: message });
        await this.repo.saveSong(job.userId, { ...latest, status: song.audio ? 'ready' : 'draft' });
        await this.tell(job.userId, messages.songFailed(latest));
      } catch (err) {
        if (!(err instanceof JobFinishedError)) console.error(`[jobs] ${job.id} could not be ended:`, err instanceof Error ? err.message : err);
      }
    }
  }

  /** The job as its owner sees it; undefined for unknown ids and other users' jobs. */
  async view(userId: string, id: string): Promise<JobView | undefined> {
    let stored = await this.repo.getJob(id);
    if (!stored || stored.userId !== userId) return undefined;
    if (active(stored) && this.staleAfterMs !== undefined && Date.parse(stored.updatedAt) < Date.now() - this.staleAfterMs) {
      await this.repo.recoverStuckSong(stored.songId, this.staleAfterMs, STUCK_MESSAGE);
      stored = (await this.repo.getJob(id)) ?? stored;
    }
    const job = await this.checkAlive(stored);
    const view: JobView = { id: job.id, songId: job.songId, status: job.status, progress: job.progress, step: job.step };
    if (job.error) view.error = job.error;
    if (job.status === 'done') view.song = await this.repo.getSong(userId, job.songId);
    return view;
  }
}
