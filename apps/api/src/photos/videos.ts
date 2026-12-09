/**
 * Slideshow videos from the photos added to an idea (POST /api/photo-videos): a 9:16 MP4 where each
 * photo fills the screen with a slow zoom. With a ready song, the photos change with the song's lines
 * and its music plays, from the first chorus; without one, each photo shows for a few seconds in silence.
 *
 * One video is made at a time on the server (ffmpeg is heavy), and each person has one at a time.
 * The video is saved under videos/<id>.mp4; progress is kept in the repo like a tool run.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MakePhotoVideoInput, Photo, PhotoVideo, Song } from '../shared.ts';
import type { Repo, StoredPhotoVideo } from '../repo.ts';
import type { AudioStorage } from '../storage/storage.ts';
import { HttpError, notFound } from '../errors.ts';
import { ToolError, type Ffmpeg } from '../tools/audio.ts';

export const VIDEO_W = 1080;
export const VIDEO_H = 1920;
const FPS = 30;
/** Each photo without a song. */
const PHOTO_MS = 3500;
/** The longest clip of a song: long enough for a chorus, short enough to share. */
const SONG_CLIP_MS = 30_000;
/** No photo shows for less than this, whatever the lines say. */
const MIN_PHOTO_MS = 1500;
/** A run says it is alive this often; one silent for STALE_MS died with the API. */
const BEAT_MS = 10_000;
const STALE_MS = 120_000;
const INTERRUPTED = 'The server restarted while this was being made. Please try again.';

const AUDIO_EXT: Record<string, string> = { 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/flac': 'flac', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/webm': 'webm' };
const IMAGE_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** The part of the song the video plays, and when each photo starts, both in ms from the clip's start. */
export interface VideoPlan {
  startMs: number;
  durationMs: number;
  /** One per photo: how long it shows. They add up to durationMs. */
  photoMs: number[];
}

/**
 * Plans the clip. Without a song (or its music) each photo shows PHOTO_MS. With one, the clip starts at
 * the first chorus line (else the first line), lasts up to SONG_CLIP_MS, and the photos change on the
 * line starts nearest to equal shares of it, so a photo changes with the words rather than mid-line.
 */
export function planVideo(photos: number, song?: Pick<Song, 'lines' | 'durationMs'>): VideoPlan {
  if (!song) return { startMs: 0, durationMs: photos * PHOTO_MS, photoMs: Array(photos).fill(PHOTO_MS) };
  const lines = song.lines.filter((l) => l.text.trim() && l.endMs > l.startMs);
  const first = lines.find((l) => l.section === 'chorus') ?? lines[0];
  // A little before the first sung word, so it doesn't start mid-breath.
  const startMs = Math.max(0, (first?.startMs ?? 0) - 500);
  const durationMs = Math.max(photos * MIN_PHOTO_MS, Math.min(SONG_CLIP_MS, song.durationMs - startMs));
  const starts = lines.map((l) => l.startMs - startMs).filter((t) => t > 0 && t < durationMs);
  const cuts: number[] = [];
  for (let i = 1; i < photos; i++) {
    const want = (durationMs * i) / photos;
    const prev = cuts.at(-1) ?? 0;
    const near = starts.filter((t) => t - prev >= MIN_PHOTO_MS && durationMs - t >= MIN_PHOTO_MS * (photos - i) && Math.abs(t - want) <= 2500);
    const cut = near.length ? near.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a)) : Math.max(prev + MIN_PHOTO_MS, Math.round(want));
    cuts.push(cut);
  }
  const edges = [0, ...cuts, durationMs];
  return { startMs, durationMs, photoMs: edges.slice(1).map((e, i) => e - edges[i]) };
}

/**
 * ffmpeg arguments for the video: each photo cropped to fill 9:16, zooming slowly in (odd photos) or out
 * (even ones), joined in order; the song's clip under it with a short fade out, or no sound.
 */
export function videoArgs(photoPaths: string[], plan: VideoPlan, out: string, audio?: { path: string }): string[] {
  const args: string[] = [];
  photoPaths.forEach((p, i) => args.push('-protocol_whitelist', 'file', '-loop', '1', '-framerate', String(FPS), '-t', (plan.photoMs[i] / 1000).toFixed(3), '-i', p));
  if (audio) args.push('-protocol_whitelist', 'file', '-ss', (plan.startMs / 1000).toFixed(3), '-t', (plan.durationMs / 1000).toFixed(3), '-i', audio.path);
  const filters = photoPaths.map((_, i) => {
    const frames = Math.max(1, Math.round((plan.photoMs[i] / 1000) * FPS));
    // 1.0 → 1.08 (in) or 1.08 → 1.0 (out) over the photo's frames. Scaled up first so the zoom doesn't jitter.
    const zoom = i % 2 === 0 ? `1+0.08*on/${frames}` : `1.08-0.08*on/${frames}`;
    return (
      `[${i}:v]scale=${VIDEO_W * 2}:${VIDEO_H * 2}:force_original_aspect_ratio=increase,crop=${VIDEO_W * 2}:${VIDEO_H * 2},` +
      `zoompan=z='${zoom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${VIDEO_W}x${VIDEO_H}:fps=${FPS},` +
      `trim=end_frame=${frames},setsar=1,scale=out_range=tv,format=yuv420p[v${i}]`
    );
  });
  const joined = `${photoPaths.map((_, i) => `[v${i}]`).join('')}concat=n=${photoPaths.length}:v=1:a=0[v]`;
  const fade = Math.min(1.5, plan.durationMs / 4000);
  const audioFilter = audio ? `;[${photoPaths.length}:a]afade=t=in:d=0.3,afade=t=out:st=${(plan.durationMs / 1000 - fade).toFixed(3)}:d=${fade.toFixed(3)}[a]` : '';
  args.push('-filter_complex', `${filters.join(';')};${joined}${audioFilter}`, '-map', '[v]');
  if (audio) args.push('-map', '[a]', '-c:a', 'aac', '-b:a', '160k');
  args.push('-t', (plan.durationMs / 1000).toFixed(3), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-r', String(FPS), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-map_metadata', '-1', out);
  return args;
}

export interface PhotoVideoDeps {
  repo: Repo;
  storage: AudioStorage;
  ffmpeg: Ffmpeg;
}

const toPublic = ({ userId: _, ...v }: StoredPhotoVideo): PhotoVideo => v;

export class PhotoVideoMaker {
  /** One ffmpeg at a time: each run waits for the one before. */
  private queue: Promise<void> = Promise.resolve();
  /** Runs this process is making (or waiting to make): only these can be "running". */
  private live = new Set<string>();
  /** People whose video is being started or made here: a second POST at the same moment is refused too. */
  private busy = new Set<string>();

  constructor(private deps: PhotoVideoDeps) {}

  async start(userId: string, input: MakePhotoVideoInput): Promise<PhotoVideo> {
    const { repo } = this.deps;
    const ids = [...new Set(input.photoIds)];
    if (ids.length !== input.photoIds.length) throw new HttpError(400, 'validation_error', 'Each photo once.');
    const photos = await repo.getPhotos(userId, ids);
    if (photos.length !== ids.length) throw new HttpError(404, 'not_found', 'One of these photos was deleted. Add it again to use it.');
    let song: Song | undefined;
    if (input.songId) {
      song = await repo.getSong(userId, input.songId);
      if (!song) throw notFound('Song', input.songId);
      if (song.status !== 'ready') throw new HttpError(409, 'song_not_ready', 'The song is still being made. Make the video once it is ready.');
    }
    const busy = () => new HttpError(409, 'video_busy', 'A video is already being made. Wait for it to finish first.');
    if (this.busy.has(userId)) throw busy();
    this.busy.add(userId);
    try {
      const mine = await this.list(userId);
      if (mine.some((v) => v.status === 'queued' || v.status === 'running')) throw busy();
      const at = new Date().toISOString();
      const video: StoredPhotoVideo = { id: randomUUID(), userId, songId: song?.id ?? null, photoIds: ids, status: 'queued', progress: 0, step: 'Waiting to start', createdAt: at, updatedAt: at };
      await repo.createPhotoVideo(video);
      this.live.add(video.id);
      // run() never rejects, but a chain that did would stop every later video (and crash the process).
      this.queue = this.queue
        .then(() => this.run(video, photos, song))
        .catch((err) => console.error(`[video] ${video.id}:`, err instanceof Error ? err.message : err))
        .finally(() => {
          this.live.delete(video.id);
          this.busy.delete(userId);
        });
      return toPublic(video);
    } catch (err) {
      this.busy.delete(userId);
      throw err;
    }
  }

  /** Resolves once every video started so far is made (or failed). For tests and shutdown. */
  idle(): Promise<void> {
    return this.queue;
  }

  async get(userId: string, id: string): Promise<PhotoVideo> {
    const v = await this.deps.repo.getPhotoVideo(userId, id);
    if (!v) throw notFound('Video', id);
    return toPublic(await this.settle(v));
  }

  async list(userId: string, songId?: string): Promise<PhotoVideo[]> {
    const all = await this.deps.repo.listPhotoVideos(userId, 50);
    const wanted = songId ? all.filter((v) => v.songId === songId) : all;
    return Promise.all(wanted.map(async (v) => toPublic(await this.settle(v))));
  }

  async remove(userId: string, id: string): Promise<void> {
    const v = await this.deps.repo.getPhotoVideo(userId, id);
    if (!v) return;
    await this.deps.repo.deletePhotoVideo(userId, id);
    await this.deleteFile(v.url);
  }

  /** A run this process doesn't know, quiet for STALE_MS, died with an earlier API: it failed. */
  private async settle(v: StoredPhotoVideo): Promise<StoredPhotoVideo> {
    if ((v.status !== 'queued' && v.status !== 'running') || this.live.has(v.id)) return v;
    if (Date.now() - Date.parse(v.updatedAt) < STALE_MS) return v;
    const failed: StoredPhotoVideo = { ...v, status: 'failed', error: INTERRUPTED, step: '', updatedAt: new Date().toISOString() };
    await this.deps.repo.updatePhotoVideo(failed);
    return failed;
  }

  private async run(video: StoredPhotoVideo, photos: Photo[], song?: Song): Promise<void> {
    const { repo, storage, ffmpeg } = this.deps;
    let v = video;
    let gone = false;
    const save = async (patch: Partial<StoredPhotoVideo>) => {
      v = { ...v, ...patch, updatedAt: new Date().toISOString() };
      if (!(await repo.updatePhotoVideo(v))) gone = true;
    };
    const beat = setInterval(() => void save({}).catch(() => {}), BEAT_MS);
    let dir: string | undefined;
    try {
      dir = await mkdtemp(join(tmpdir(), 'melody-video-'));
      await save({ status: 'running', progress: 5, step: 'Getting your photos' });
      const paths: string[] = [];
      for (const [i, p] of photos.entries()) {
        const file = await this.read(p.url);
        if (!file) throw new ToolError('One of the photos could not be read. Add it again and retry.');
        const path = join(dir, `photo-${i}.${IMAGE_EXT[file.contentType] ?? 'jpg'}`);
        await writeFile(path, file.bytes);
        paths.push(path);
      }
      if (gone) return;

      let audio: { path: string } | undefined;
      if (song) {
        await save({ progress: 15, step: 'Getting the song' });
        const url = song.audio?.full ?? song.audio?.instrumental;
        const file = url ? await this.read(url) : undefined;
        if (file) {
          audio = { path: join(dir, `song.${AUDIO_EXT[file.contentType] ?? 'mp3'}`) };
          await writeFile(audio.path, file.bytes);
        }
      }
      const plan = planVideo(paths.length, audio ? song : undefined);
      if (gone) return;

      await save({ progress: 25, step: audio ? 'Putting your photos to the song' : 'Putting your photos together' });
      const out = join(dir, 'video.mp4');
      await ffmpeg(videoArgs(paths, plan, out, audio));
      if (gone) return;

      await save({ progress: 90, step: 'Saving the video' });
      const url = await storage.put(`videos/${v.id}.mp4`, await readFile(out), 'video/mp4', { userId: v.userId });
      await save({ status: 'done', progress: 100, step: audio ? 'Done' : 'Done, without music', url, durationMs: plan.durationMs });
      // Deleted while it was saving: the file goes too.
      if (gone) await this.deleteFile(url);
    } catch (err) {
      const message = err instanceof ToolError ? err.message : 'The video could not be made. Please try again.';
      if (!(err instanceof ToolError)) console.error(`[video] ${v.id}:`, err instanceof Error ? err.message : err);
      await save({ status: 'failed', step: '', error: message }).catch(() => {});
    } finally {
      clearInterval(beat);
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** A file this storage issued, or undefined (another site's URL, or gone). */
  private async read(url: string) {
    const key = this.deps.storage.keyForUrl(url);
    return key ? this.deps.storage.get(key) : undefined;
  }

  private async deleteFile(url: string | undefined) {
    const key = url ? this.deps.storage.keyForUrl(url) : undefined;
    if (!key?.startsWith('videos/')) return;
    await this.deps.storage.delete(key).catch((err) => console.warn(`[video] could not delete ${key}:`, err instanceof Error ? err.message : err));
  }
}
