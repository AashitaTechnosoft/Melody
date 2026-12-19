/**
 * Videos from the photos added to an idea (POST /api/photo-videos): a 9:16 MP4 where each photo fills
 * the screen. With a ready song its music plays (about 30 s from the first chorus, or all of it), the
 * photos change with the song's parts and zoom with them (plan.ts), the sung lines show with each word
 * turning gold (text.ts), and each photo gets a light, measured touch-up (touchup.ts). Without one, each
 * photo shows for a few seconds in silence. POST /api/photo-videos/plan says what a video would be.
 *
 * One video is made at a time on the server (ffmpeg is heavy), and each person has one at a time.
 * The video is saved under videos/<id>.mp4; progress is kept in the repo like a tool run.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { photoOrder, turnCount, type MakePhotoVideoInput, type Photo, type PhotoVideo, type PhotoVideoPlan, type Song, type VideoMotion, type VideoTransition } from '../shared.ts';
import type { Repo, StoredPhotoVideo } from '../repo.ts';
import type { AudioStorage } from '../storage/storage.ts';
import { HttpError, notFound } from '../errors.ts';
import { ToolError, type Ffmpeg } from '../tools/audio.ts';
import type { DedicationMixer } from '../dedications/mix.ts';
import type { ClipMaker } from './clips.ts';
import { renderMockTrack } from '../music/synth.ts';
import { MAX_ZOOM, planVideo, type Span, type VideoPlan, type ZoomKey } from './plan.ts';
import { DEDICATION_Y, creditCard, dedicationCard, lyricTrack, sparkle, titleCard, type Overlay } from './text.ts';
import { clipKey } from './keys.ts';
import { limiter, measureTouchUp, touchUpFilter, touchUpPreview } from './touchup.ts';

export const VIDEO_W = 1080;
export const VIDEO_H = 1920;
const FPS = 30;
/** A run says it is alive this often; one silent for STALE_MS died with the API. */
const BEAT_MS = 10_000;
const STALE_MS = 120_000;
const INTERRUPTED = 'The server restarted while this was being made. Please try again.';

const AUDIO_EXT: Record<string, string> = { 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/flac': 'flac', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/webm': 'webm' };
const IMAGE_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Where the zoom closes in: across the middle, a little above it, where faces usually are. */
const FOCUS_X = 0.5;
const FOCUS_Y = 0.4;
/** The short warm flash a photo ends and the next one starts in. */
const FLASH = '0xFFE3A8';
const FLASH_OUT_S = 0.12;
const FLASH_IN_S = 0.35;
/** How long a crossfade or a slide takes (less when a photo shows for a very short time). */
const BLEND_S = 0.7;
/** A panning photo is shown this close, so there is room to move across it. */
const PAN_ZOOM = 1.12;
/** The title shows this long at the start (and, for a whole song, at the end). */
const TITLE_S = 4;
/** The credit card shows this long at the end, fading in over CREDIT_FADE_S. */
const CREDIT_S = 5;
const CREDIT_FADE_S = 0.5;
/** The framed layout: the photo fits this box (plus a border), its centre at FRAME_CY. */
// Clear of the headline strip above (its text ends near y 350) and of the lyric band below (LYRIC_Y 1380).
const FRAME_W = 960;
const FRAME_H = 960;
const FRAME_CY = 890;
const FRAME_BORDER = 6;
/** Sparkles and music bars come and go over this long. */
const EASE_S = 0.8;
const BARS_H = 140;
const BARS_Y = VIDEO_H - BARS_H - 120;
/** Gold sparkles rising in a chorus: where each starts across the width, and how fast it rises (px/s). */
const SPARKLES = [
  { x: 0.14, speed: 70, offset: 0 },
  { x: 0.3, speed: 95, offset: 520 },
  { x: 0.48, speed: 60, offset: 1040 },
  { x: 0.64, speed: 85, offset: 300 },
  { x: 0.8, speed: 75, offset: 800 },
  { x: 0.9, speed: 100, offset: 1300 },
];
/** Sparkles stay above the lyrics: they rise from this height. */
const SPARKLE_FLOOR = 0.7;

const sec = (ms: number) => (ms / 1000).toFixed(3);

/** zoompan's zoom for a segment: straight lines between its keys, by output frame. */
export function zoomExpr(keys: ZoomKey[]): string {
  const pts = keys.map((k) => ({ f: Math.round((k.atMs / 1000) * FPS), z: Math.min(MAX_ZOOM, Math.max(1, k.z)) }));
  let expr = pts.at(-1)!.z.toFixed(4);
  for (let i = pts.length - 2; i >= 0; i--) {
    const a = pts[i];
    const b = pts[i + 1];
    if (b.f <= a.f) continue;
    const line = a.z === b.z ? a.z.toFixed(4) : `${a.z.toFixed(4)}+${(b.z - a.z).toFixed(4)}*(on-${a.f})/${b.f - a.f}`;
    expr = `if(lt(on,${b.f}),${line},${expr})`;
  }
  return expr;
}

/** Fades in over EASE_S at each span's start and out at its end: 0..1 at time T (in seconds). */
const spansEnvelope = (spans: Span[], v = 'T') =>
  spans.map((s) => `clip((${v}-${sec(s.startMs)})/${EASE_S},0,1)*clip((${sec(s.endMs)}-${v})/${EASE_S},0,1)`).join('+') || '0';

/** Everything that goes into one video. */
export interface VideoParts {
  /**
   * One per photo, in order; `touchUp` is touchUpFilter's fragment ('' for none). `clip`: the photo's AI
   * clip made into a back-and-forth loop (pingPongArgs), shown in its place, looped for as long as it shows.
   */
  photos: { path: string; touchUp: string; clip?: string }[];
  plan: VideoPlan;
  out: string;
  audio?: { path: string };
  /** The title card (a 9:16 PNG); `again` also shows it at the end. */
  title?: { path: string; again: boolean };
  lyrics?: Overlay;
  /** The sparkle PNG, for choruses. */
  sparkle?: string;
  /** Defaults to 'zoom' (the plan's zoom keys). 'animate' zooms the photos that have no clip. */
  motion?: VideoMotion;
  /** Defaults to 'flash'; one photo has none. */
  transition?: VideoTransition;
  /** One per gap between photos; overrides `transition`. */
  transitions?: VideoTransition[];
  /** The dedication strip (dedicationCard's PNG), at the top for the whole video. */
  dedication?: string;
  /**
   * 'framed' fits each photo whole inside a border over a blurred copy of it; default 'fill' crops it to the screen.
   * A photo is drawn that way once, before the video (framedStillArgs), and goes through the fill path from there;
   * only a photo with an AI clip is framed in this graph, since its picture moves.
   */
  frame?: 'fill' | 'framed';
  /** The closing credit card (creditCard's PNG): over the last CREDIT_S, topmost. */
  credit?: string;
}

/** The filters that draw one framed picture: the blurred, darkened copy filling the screen, the photo fitted in a bordered frame over it. */
function framing(bg: string, fg: string, out: string, n: number): string[] {
  return [
    `${bg}scale=${VIDEO_W}:${VIDEO_H}:force_original_aspect_ratio=increase,crop=${VIDEO_W}:${VIDEO_H},boxblur=30:2,eq=brightness=-0.18[bgb${n}]`,
    `${fg}scale=${FRAME_W}:${FRAME_H}:force_original_aspect_ratio=decrease,pad=iw+${2 * FRAME_BORDER}:ih+${2 * FRAME_BORDER}:${FRAME_BORDER}:${FRAME_BORDER}:color=white@0.85[fgb${n}]`,
    `[bgb${n}][fgb${n}]overlay=(W-w)/2:${FRAME_CY}-h/2:eof_action=repeat${out}`,
  ];
}

/**
 * One framed picture, drawn once (a 1080x1920 high-quality JPEG: the video re-reads a looped still on every frame,
 * and a PNG of this size cost 3x the render time to decode): the photo touched up, then framed over its own blurred copy.
 */
export function framedStillArgs(src: string, touchUp: string, out: string): string[] {
  const graph = [`[0:v]${touchUp ? `${touchUp},` : ''}split=2[bg][fg]`, ...framing('[bg]', '[fg]', '[framed]', 0)].join(';');
  return ['-y', '-protocol_whitelist', 'file', '-i', src, '-filter_complex', graph, '-map', '[framed]', '-frames:v', '1', '-q:v', '2', out];
}

/**
 * ffmpeg arguments for the video. Each photo is touched up, cropped to fill 9:16 and zoomed by its
 * segment's keys toward FOCUS (or panned, or still); between two photos, a short warm flash, a crossfade,
 * a slide or a cut, each gap its own. Over the photos, in order: music bars (music-only gaps), the
 * lyrics, the dedication, sparkles (choruses), the title, the credit. The song's
 * part plays under it; the picture and sound fade out at the end.
 */
export function videoArgs(v: VideoParts): string[] {
  const { plan } = v;
  const args: string[] = [];
  const filters: string[] = [];
  let n = 0;
  const input = (a: string[]) => {
    args.push(...a);
    return n++;
  };

  const last = plan.segments.length - 1;
  const motion = v.motion === 'animate' ? 'zoom' : (v.motion ?? 'zoom');
  // The transition into each photo after the first: its own, else the one for all, else a flash.
  const gaps = plan.segments.slice(1).map((_, i) => v.transitions?.[i] ?? v.transition ?? 'flash');
  const blends = (t: VideoTransition | undefined) => t === 'fade' || t === 'slide';
  // A crossfade or slide overlaps two photos: the photo before it runs on by `xs` under the next one.
  const xs = gaps.some(blends) ? Math.min(BLEND_S, ...plan.segments.map((s) => (s.endMs - s.startMs) / 2000)) : 0;
  const parts = plan.segments.map((s, i) => {
    const before = i > 0 ? gaps[i - 1] : undefined;
    const after = i < last ? gaps[i] : undefined;
    const ms = s.endMs - s.startMs + (blends(after) ? xs * 1000 : 0);
    const frames = Math.max(1, Math.round((ms / 1000) * FPS));
    const own = Math.max(1, Math.round(((s.endMs - s.startMs) / 1000) * FPS));
    const photo = v.photos[s.photoIndex];
    const k = photo.clip
      ? input(['-protocol_whitelist', 'file', '-stream_loop', '-1', '-t', sec(ms), '-i', photo.clip])
      : input(['-protocol_whitelist', 'file', '-loop', '1', '-framerate', String(FPS), '-t', sec(ms), '-i', photo.path]);
    const touch = photo.touchUp;
    const framed = v.frame === 'framed' && !!photo.clip;
    const fades = [
      before === 'flash' ? `fade=t=in:st=0:d=${FLASH_IN_S}:c=${FLASH}` : '',
      after === 'flash' ? `fade=t=out:st=${(frames / FPS - FLASH_OUT_S).toFixed(3)}:d=${FLASH_OUT_S}:c=${FLASH}` : '',
    ].filter(Boolean);
    // A clip moves by itself: it only fills 9:16 at the video's rate.
    const clip = photo.clip ? `fps=${FPS},scale=${VIDEO_W}:${VIDEO_H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${VIDEO_W}:${VIDEO_H},setpts=PTS-STARTPTS,` : '';
    const fill = `${touch ? `${touch},` : ''}scale=${VIDEO_W * 2}:${VIDEO_H * 2}:force_original_aspect_ratio=increase,crop=${VIDEO_W * 2}:${VIDEO_H * 2},`;
    // Scaled up 2x first so the slow zoom or pan doesn't jitter. A pan goes across the photo, close enough
    // to have room to move, one way and then the other.
    const move =
      motion === 'still'
        ? `scale=${VIDEO_W}:${VIDEO_H},fps=${FPS},`
        : motion === 'pan'
          ? `zoompan=z='${PAN_ZOOM}':x='(iw-iw/zoom)*${i % 2 === 0 ? '' : '(1-'}min(1,on/${own})${i % 2 === 0 ? '' : ')'}':y='(ih-ih/zoom)*${FOCUS_Y}':d=1:s=${VIDEO_W}x${VIDEO_H}:fps=${FPS},`
          : `zoompan=z='${zoomExpr(s.zoom)}':x='(iw-iw/zoom)*${FOCUS_X}':y='(ih-ih/zoom)*${FOCUS_Y}':d=1:s=${VIDEO_W}x${VIDEO_H}:fps=${FPS},`;
    let src = `[${k}:v]`;
    let body = clip || `${fill}${move}`;
    if (framed) {
      // The clip fitted whole in a bordered frame over a blurred, darkened copy that fills the screen; it keeps its own motion.
      filters.push(
        `${src}fps=${FPS},setpts=PTS-STARTPTS,split=2[bg${i}][fg${i}]`,
        ...framing(`[bg${i}]`, `[fg${i}]`, `[fr${i}]`, i),
      );
      src = `[fr${i}]`;
      body = '';
    }
    filters.push(`${src}${body}trim=end_frame=${frames},setsar=1${fades.map((f) => `,${f}`).join('')},scale=out_range=tv,format=yuv420p,settb=1/${FPS}[p${i}]`);
    return `[p${i}]`;
  });
  if (!gaps.some(blends)) {
    filters.push(`${parts.join('')}concat=n=${parts.length}:v=1:a=0[base]`);
  } else {
    // Photo by photo: a crossfade or slide starts where the plan changes photo and lasts `xs` (the photo
    // before ran on by that much); a flash or cut joins the next photo on the end.
    let acc = parts[0];
    for (let i = 1; i < parts.length; i++) {
      const out = i === last ? '[base]' : `[x${i}]`;
      const t = gaps[i - 1];
      filters.push(
        blends(t)
          ? `${acc}${parts[i]}xfade=transition=${t === 'fade' ? 'fade' : 'slideleft'}:duration=${xs.toFixed(3)}:offset=${sec(plan.segments[i - 1].endMs)}${out}`
          : // Back to the photos' timebase, which concat changes and a crossfade after it needs.
            `${acc}${parts[i]}concat=n=2:v=1:a=0,settb=1/${FPS}${out}`,
      );
      acc = out;
    }
  }
  let cur = '[base]';
  let step = 0;
  const over = (layer: string, at: string) => {
    const next = `[o${step++}]`;
    filters.push(`${cur}${layer}overlay=${at}:eof_action=pass${next}`);
    cur = next;
  };

  const audio = v.audio ? input(['-protocol_whitelist', 'file', ...(plan.startMs > 0 ? ['-ss', sec(plan.startMs)] : []), '-t', sec(plan.durationMs), '-i', v.audio.path]) : -1;
  const bars = v.audio ? plan.music.filter((m) => m.endMs - m.startMs >= 2 * EASE_S * 1000) : [];
  const fade = Math.min(1.5, plan.durationMs / 4000);
  if (v.audio) {
    filters.push(`[${audio}:a]${bars.length ? 'asplit=2[sound][forbars];[sound]' : ''}afade=t=in:d=0.3,afade=t=out:st=${sec(plan.durationMs - fade * 1000)}:d=${fade.toFixed(3)}[a]`);
  }
  if (bars.length) {
    // 36 gold bars drawn from the music (painted gold: showfreqs ignores colours), spread to full
    // width with clear gaps cut between them, faded in and out over each music-only gap.
    filters.push(
      `[forbars]aresample=11025,showfreqs=s=36x${BARS_H}:mode=bar:ascale=cbrt:fscale=log:win_size=1024:averaging=3:cmode=combined,fps=${FPS},` +
        `format=rgba,lutrgb=r=246:g=213:b=142,scale=${VIDEO_W}:${BARS_H}:flags=neighbor,drawgrid=w=30:h=1000:t=8:c=black@0:replace=1,` +
        `split=${bars.length}${bars.map((_, i) => `[b${i}]`).join('')}`,
    );
    bars.forEach((m, i) => {
      const d = (m.endMs - m.startMs) / 1000;
      filters.push(
        `[b${i}]trim=start=${sec(m.startMs)}:end=${sec(m.endMs)},setpts=PTS-STARTPTS,fade=t=in:d=${EASE_S}:alpha=1,` +
          `fade=t=out:st=${(d - EASE_S).toFixed(3)}:d=${EASE_S}:alpha=1,setpts=PTS+${sec(m.startMs)}/TB[bar${i}]`,
      );
      over(`[bar${i}]`, `0:${BARS_Y}`);
    });
  }

  if (v.lyrics) {
    const k = input(v.lyrics.inputArgs);
    filters.push(`[${k}:v]format=rgba[lyrics]`);
    over('[lyrics]', `${v.lyrics.x}:${v.lyrics.y}`);
  }

  if (v.dedication) {
    const k = input(['-protocol_whitelist', 'file', '-loop', '1', '-framerate', String(FPS), '-t', sec(plan.durationMs), '-i', v.dedication]);
    filters.push(`[${k}:v]format=rgba,fade=t=in:d=0.6:alpha=1[dedication]`);
    over('[dedication]', `0:${DEDICATION_Y}`);
  }

  if (v.sparkle && plan.chorus.length) {
    const k = input(['-protocol_whitelist', 'file', '-loop', '1', '-framerate', String(FPS), '-t', sec(plan.durationMs), '-i', v.sparkle]);
    // The sprite is tiny, so fading it by time pixel by pixel costs little.
    filters.push(
      `[${k}:v]format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*min(1,${spansEnvelope(plan.chorus)})',` +
        `split=${SPARKLES.length}${SPARKLES.map((_, i) => `[s${i}]`).join('')}`,
    );
    SPARKLES.forEach((s, i) => {
      const floor = `H*${SPARKLE_FLOOR}`;
      over(`[s${i}]`, `x='W*${s.x}+24*sin(t*0.8+${i * 1.7})-w/2':y='${floor}-mod(t*${s.speed}+${s.offset},${floor}+h)'`);
    });
  }

  if (v.title) {
    const shows = [0, ...(v.title.again && plan.durationMs > 3 * TITLE_S * 1000 ? [plan.durationMs / 1000 - TITLE_S] : [])];
    shows.forEach((at, i) => {
      const k = input(['-protocol_whitelist', 'file', '-loop', '1', '-framerate', String(FPS), '-t', String(TITLE_S), '-i', v.title!.path]);
      filters.push(`[${k}:v]format=rgba,fade=t=in:d=0.6:alpha=1,fade=t=out:st=${TITLE_S - 0.8}:d=0.8:alpha=1,setpts=PTS+${at.toFixed(3)}/TB[title${i}]`);
      over(`[title${i}]`, '0:0');
    });
  }

  if (v.credit) {
    const at = Math.max(0, plan.durationMs / 1000 - CREDIT_S);
    const k = input(['-protocol_whitelist', 'file', '-loop', '1', '-framerate', String(FPS), '-t', sec(Math.min(CREDIT_S * 1000, plan.durationMs)), '-i', v.credit]);
    filters.push(`[${k}:v]format=rgba,fade=t=in:d=${CREDIT_FADE_S}:alpha=1,setpts=PTS+${at.toFixed(3)}/TB[credit]`);
    over('[credit]', `0:0:enable='gte(t,${+at.toFixed(3)})'`);
  }

  filters.push(`${cur}fade=t=out:st=${sec(plan.durationMs - fade * 1000)}:d=${fade.toFixed(3)},format=yuv420p[v]`);
  args.push('-filter_complex', filters.join(';'), '-map', '[v]');
  if (v.audio) args.push('-map', '[a]', '-c:a', 'aac', '-b:a', '160k');
  args.push('-t', sec(plan.durationMs), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-r', String(FPS), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-map_metadata', '-1', v.out);
  return args;
}

/**
 * ffmpeg arguments that turn a model's clip into a seamless loop: played forward, then backward, silent,
 * at the video's rate and at most 540 px wide (the reverse holds every frame in memory).
 */
export function pingPongArgs(src: string, out: string): string[] {
  return [
    '-protocol_whitelist', 'file', '-i', src,
    '-filter_complex', `[0:v]fps=${FPS},scale='min(540,iw)':-2,setsar=1,split[f][b];[b]reverse[r];[f][r]concat=n=2:v=1:a=0,format=yuv420p[v]`,
    '-map', '[v]', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-map_metadata', '-1', out,
  ];
}

/** New AI clips one person can have made in an hour (each is a paid call). */
const CLIPS_PER_HOUR = 24;
/** Clips asked of the model at once. */
const CLIPS_AT_ONCE = 4;

export interface PhotoVideoDeps {
  repo: Repo;
  storage: AudioStorage;
  ffmpeg: Ffmpeg;
  /** The video model for motion 'animate'; without one, those photos zoom. */
  clips?: ClipMaker;
  /** How long each clip is asked to be (VIDEO_CLIP_SECONDS); default 10. */
  clipSeconds?: number;
  /** Joins a dedication's recitation and song into one track (DedicationMixer.combined); without it, dedication videos are refused. */
  dedications?: { combined: DedicationMixer['combined'] };
}

const toPublic = ({ userId: _, ...v }: StoredPhotoVideo): PhotoVideo => v;

export class PhotoVideoMaker {
  /** One ffmpeg at a time: each run waits for the one before. */
  private queue: Promise<void> = Promise.resolve();
  /** Runs this process is making (or waiting to make): only these can be "running". */
  private live = new Set<string>();
  /** People whose video is being started or made here: a second POST at the same moment is refused too. */
  private busy = new Set<string>();

  /** Touch-up previews are small ffmpeg runs, but a page can ask for several at once. */
  private previews = limiter(2);

  constructor(private deps: PhotoVideoDeps) {}

  /** The photo as its video touch-up would show it (GET /api/photos/:id/touch-up): a JPEG, longer side at most 900. */
  async touchUp(photo: Photo): Promise<Uint8Array> {
    const file = await this.read(photo.url);
    if (!file) throw notFound('Photo', photo.id);
    return this.previews(() => touchUpPreview(this.deps.ffmpeg, file.bytes, IMAGE_EXT[file.contentType] ?? 'jpg'));
  }

  /** The photos (in the order asked) and the ready song a video is made from. */
  private async sources(userId: string, input: MakePhotoVideoInput) {
    const { repo } = this.deps;
    const ids = [...new Set(input.photoIds)];
    if (ids.length !== input.photoIds.length) throw new HttpError(400, 'validation_error', 'Each photo once.');
    if ((input.transitions?.length ?? 0) >= Math.max(1, turnCount(photoOrder(ids, input)))) throw new HttpError(400, 'validation_error', 'More transitions than gaps between photos.');
    const found = await repo.getPhotos(userId, ids);
    const photos = ids.map((id) => found.find((p) => p.id === id)).filter((p): p is Photo => !!p);
    if (photos.length !== ids.length) throw new HttpError(404, 'not_found', 'One of these photos was deleted. Add it again to use it.');
    let song: Song | undefined;
    if (input.songId) {
      song = await repo.getSong(userId, input.songId);
      if (!song) throw notFound('Song', input.songId);
      if (song.status !== 'ready') throw new HttpError(409, 'song_not_ready', 'The song is still being made. Make the video once it is ready.');
    }
    return { ids, photos, song };
  }

  /** What the video would be (POST /api/photo-videos/plan): which photo shows when, on which part. */
  async plan(userId: string, input: MakePhotoVideoInput): Promise<PhotoVideoPlan> {
    const { ids, song } = await this.sources(userId, input);
    const withMusic = !!(song?.audio?.full ?? song?.audio?.instrumental);
    const plan = planVideo(ids.length, withMusic ? song : undefined, input.length ?? 'clip', input.range, photoOrder(ids, input));
    return {
      startMs: plan.startMs,
      durationMs: plan.durationMs,
      withMusic,
      segments: plan.segments.map((s) => ({ photoId: ids[s.photoIndex], group: s.group, ...(s.again && { again: true }), startMs: s.startMs, endMs: s.endMs, label: s.label })),
    };
  }

  async start(userId: string, input: MakePhotoVideoInput): Promise<PhotoVideo> {
    const { repo } = this.deps;
    if (input.dedicationId && !this.deps.dedications) throw new HttpError(503, 'dedications_unavailable', 'Dedication videos are not available right now.');
    const { ids, photos, song } = await this.sources(userId, input);
    if (input.dedicationId && !song) throw new HttpError(400, 'validation_error', 'A dedication video needs its song.');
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
        .then(() => this.run(video, photos, song, input))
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

  private async run(video: StoredPhotoVideo, photos: Photo[], stored: Song | undefined, input: MakePhotoVideoInput): Promise<void> {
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
      let song = stored;
      // A dedication plays its whole combined track (the recitation, the song, the closing lines).
      const length = input.dedicationId ? 'full' : (input.length ?? 'clip');
      if (song) {
        await save({ progress: 15, step: 'Getting the song' });
        let file: { bytes: Uint8Array; contentType: string } | undefined;
        if (input.dedicationId && this.deps.dedications) {
          const mixed = await this.deps.dedications.combined(v.userId, input.dedicationId, song);
          song = mixed.song;
          file = mixed.audio;
        } else file = await this.songAudio(song);
        if (file) {
          audio = { path: join(dir, `song.${AUDIO_EXT[file.contentType] ?? 'mp3'}`) };
          await writeFile(audio.path, file.bytes);
        }
      }
      const plan = planVideo(paths.length, audio ? song : undefined, length, input.range, photoOrder(photos.map((p) => p.id), input));
      if (gone) return;

      // A photo that can't be measured is used as it is.
      const touchUps: string[] = [];
      if (input.touchUp !== false) await save({ progress: 18, step: 'Touching up your photos' });
      for (const path of paths) touchUps.push(input.touchUp === false ? '' : await measureTouchUp(ffmpeg, path).then(touchUpFilter, () => ''));
      if (gone) return;

      // Each photo's AI clip, as a back-and-forth loop: the one kept from before, or a new one.
      const clips: (string | undefined)[] = [];
      if (input.motion === 'animate') {
        await save({ progress: 19, step: photos.length === 1 ? 'Bringing your picture to life' : 'Bringing your pictures to life' });
        clips.push(...(await this.clips(v.userId, photos, dir, (done) => save({ progress: 19 + Math.round((done / photos.length) * 2) }))));
      }
      if (gone) return;
      const still = input.motion === 'animate' && clips.some((c) => !c);

      // A framed photo is drawn once here, so the video's own filters work on a plain 9:16 picture.
      if (input.frame === 'framed') {
        await save({ progress: 20, step: 'Framing your photos' });
        for (const [i, path] of paths.entries()) {
          if (clips[i]) continue;
          const framed = join(dir, `framed-${i}.jpg`);
          await ffmpeg(framedStillArgs(path, touchUps[i], framed));
          paths[i] = framed;
          touchUps[i] = '';
        }
        if (gone) return;
      }

      // The words and title only go with the song they belong to.
      const parts: VideoParts = {
        photos: paths.map((path, i) => ({ path, touchUp: touchUps[i], clip: clips[i] })),
        plan,
        out: join(dir, 'video.mp4'),
        audio,
        motion: input.motion,
        transition: input.transition,
        transitions: input.transitions,
        frame: input.frame,
      };
      const serif = input.font === 'serif';
      if (input.dedication) parts.dedication = await dedicationCard(input.dedication, dir, serif);
      if (audio && song) {
        await save({ progress: 22, step: input.lyrics === false ? 'Getting the title ready' : 'Writing the words on' });
        const title = song.title.trim();
        if (title) parts.title = { path: await titleCard(title, dir), again: length === 'full' };
        if (input.lyrics !== false) {
          parts.lyrics = await lyricTrack(plan.lines, plan.durationMs, dir, {
            font: input.font ?? 'sans',
            color: input.textColor ?? 'gold',
            effect: input.lyricEffect,
            size: input.lyricSize,
            place: input.lyricPlace,
            back: input.lyricBack,
            standOut: input.standOut,
            standOutColor: input.standOutColor,
            wordColors: input.wordColors,
            dedication: !!parts.dedication,
          });
        }
        if (plan.chorus.length) parts.sparkle = await sparkle(dir);
      }
      if (input.credit?.length) parts.credit = await creditCard(input.credit, dir);
      if (gone) return;

      await save({ progress: 25, step: audio ? 'Putting your photos to the song' : 'Putting your photos together' });
      const out = parts.out;
      await ffmpeg(videoArgs(parts));
      if (gone) return;

      await save({ progress: 90, step: 'Saving the video' });
      const url = await storage.put(`videos/${v.id}.mp4`, await readFile(out), 'video/mp4', { userId: v.userId });
      const step = [audio ? 'Done' : 'Done, without music', still ? (clips.some(Boolean) ? 'some pictures zoom instead of moving' : 'the pictures zoom: AI video could not be made just now') : ''].filter(Boolean).join('; ');
      await save({ status: 'done', progress: 100, step, url, durationMs: plan.durationMs });
      // Deleted while it was saving: the file goes too.
      if (gone) await this.deleteFile(url);
    } catch (err) {
      const message = err instanceof ToolError || err instanceof HttpError ? err.message : 'The video could not be made. Please try again.';
      // The person sees only the safe text; the log keeps the cause of anything that is not their doing.
      if (!(err instanceof ToolError || err instanceof HttpError) || (err instanceof HttpError && err.status >= 500)) console.error(`[video] ${v.id}:`, err instanceof Error ? err.message : err);
      await save({ status: 'failed', step: '', error: message }).catch(() => {});
    } finally {
      clearInterval(beat);
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * Each photo's clip as a back-and-forth loop in `dir`, or undefined for one without (no model, over the
   * hourly limit, or the model failed). A clip made before is used again; a new one is kept for next time.
   */
  private async clips(userId: string, photos: Photo[], dir: string, onDone: (done: number) => Promise<unknown>): Promise<(string | undefined)[]> {
    const { storage, ffmpeg, repo } = this.deps;
    const seconds = this.deps.clipSeconds ?? 10;
    const out: (string | undefined)[] = photos.map(() => undefined);
    let done = 0;
    let next = 0;
    const one = async (i: number) => {
      const p = photos[i];
      try {
        let bytes = (await storage.get(clipKey(p.id)))?.bytes;
        if (!bytes && this.deps.clips) {
          const used = await repo.countUse(`clips:${userId}`, 3_600_000);
          if (used > CLIPS_PER_HOUR) return;
          const file = await this.read(p.url);
          if (!file) return;
          bytes = await this.deps.clips.make({ image: file.bytes, mimeType: file.contentType, description: p.description, seconds });
          await storage.put(clipKey(p.id), bytes, 'video/mp4', { userId });
        }
        if (!bytes) return;
        const raw = join(dir, `clip-${i}.mp4`);
        await writeFile(raw, bytes);
        const loop = join(dir, `loop-${i}.mp4`);
        await ffmpeg(pingPongArgs(raw, loop));
        out[i] = loop;
      } catch (err) {
        console.warn(`[video] no clip for photo ${p.id}: ${err instanceof Error ? err.message : err}`);
      } finally {
        await onDone(++done).catch(() => {});
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(CLIPS_AT_ONCE, photos.length) }, async () => {
        while (next < photos.length) await one(next++);
      }),
    );
    return out;
  }

  /**
   * The song's music, or undefined when it has none. Mock music (MUSIC_PROVIDER=mock) is rendered here, as
   * its URL would be. Music the song has but that can't be read stops the video: the plan promised it.
   */
  private async songAudio(song: Song) {
    const url = song.audio?.full ?? song.audio?.instrumental;
    if (!url) return undefined;
    if (new URL(url, 'http://localhost').pathname.startsWith('/api/audio/mock/')) {
      return { bytes: renderMockTrack(song, song.audio?.full ? 'full' : 'instrumental'), contentType: 'audio/wav' };
    }
    const file = await this.read(url);
    if (!file) throw new ToolError("We couldn't get the song's music, so the video wasn't made. Please try again.");
    return file;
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
