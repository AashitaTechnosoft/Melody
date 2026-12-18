/** Makes a video of the whole song: the photo and dedication, with the lyrics lit up as they are sung. Runs in the browser only. */

import { wordProgress, wordTimings, type Song, type WordTiming } from "@songmate/shared";
import { groupSections } from "@/lib/songs";
import { tr } from "@/lib/words";
import { drawPictureBase, makeCanvas, pictureFileName, pictureFontReady, PICTURE_SHAPES, writeLine, type PictureBase, type PictureSpec } from "@/lib/lyricPicture";
import { colorOf, drawRow, rowWidth, wrapRich, type Box, type Place, type RichLine, type Row } from "@/lib/pictureText";

/** 1080 wide pictures become 720 wide videos: sharp on a phone, quick to make and small to send. */
const SCALE = 2 / 3;
const FPS = 20;
const VIDEO_BITRATE = 900_000;
const AUDIO_BITRATE = 160_000;
const SAMPLE_RATE = 44_100;

const MAX_LINES = 4;
const MAX_SIZE = 76;
const MIN_SIZE = 24;
/** The line being sung is this much bigger. */
const GROW = 1.07;
/** The next lines appear this long before they are sung, when the lines before them are over. */
const LEAD_MS = 2000;

interface VideoLine {
  id: string;
  text: string;
  startMs: number;
  endMs: number;
  words: WordTiming[];
}

type LaidLine = VideoLine & { rich: RichLine; rows: Row[]; top: number };

/** The timed lines, a few at a time: never two sections together, never more than fit on screen. */
export function videoPages(song: Pick<Song, "lines">): VideoLine[][] {
  const timed = song.lines.filter((l) => l.text.trim() && l.endMs > l.startMs);
  return groupSections(timed).flatMap(({ items }) => {
    const lines = items.map(({ line }) => ({ id: line.id, text: line.text.trim(), startMs: line.startMs, endMs: line.endMs, words: wordTimings(line) }));
    const count = Math.ceil(lines.length / MAX_LINES);
    return Array.from({ length: count }, (_, i) => lines.slice(Math.ceil((i * lines.length) / count), Math.ceil(((i + 1) * lines.length) / count)));
  });
}

/** When each page comes on. The title is shown before the first one. */
export function pageStarts(pages: Pick<VideoLine, "startMs" | "endMs">[][]): number[] {
  let before = 0;
  return pages.map((page) => {
    const first = Math.min(...page.map((l) => l.startMs));
    const at = Math.min(first, Math.max(before, first - LEAD_MS));
    before = Math.max(...page.map((l) => l.endMs));
    return at;
  });
}

export interface LyricFilm {
  /** Draws the video as it is at `ms`; `at` puts the lyrics somewhere else than the design says (while they are dragged). */
  draw: (ms: number, at?: Place | null) => void;
  /** Somewhere the lyrics are lit, for a still preview. */
  previewMs: number;
  movable: boolean;
  /** Where the lyrics shown at `previewMs` are for `at`. */
  place: (at?: Place | null) => { box: Box; center: Place };
}

/** Gets `canvas` ready to show any moment of the video. Wait for `pictureFontReady` first. */
export function prepareFilm(canvas: HTMLCanvasElement, spec: PictureSpec, song: Pick<Song, "lines">): LyricFilm {
  const base = drawPictureBase(canvas, spec, SCALE);
  const { ctx, w, rowsOf, write, top, bottom, measure: m } = base;
  const space = bottom - top;
  const pages = videoPages(song);
  const starts = pageStarts(pages);

  /** Each page's lines at `size`, from the top of the page, and how big the page is. */
  const lay = (size: number): { lines: LaidLine[]; width: number; height: number }[] | null => {
    let fits = true;
    const laid = pages.map((page) => {
      let at = 0;
      let widest = 0;
      const lines = page.map((l) => {
        const rich = base.lineOf(l.id, l.text);
        const rows = wrapRich(rich, size, base.width, m, false);
        const line = { ...l, rich, rows, top: at };
        const wd = Math.max(0, ...rows.map((r) => rowWidth(rich, r, size, m)));
        widest = Math.max(widest, wd);
        if (wd * GROW > w - 40) fits = false;
        at += rows.length * size * 1.4 + size * 0.35;
        return line;
      });
      const height = at - size * 0.35;
      if (height > space) fits = false;
      return { lines, width: widest, height };
    });
    return fits || size <= MIN_SIZE ? laid : null;
  };
  let most = MAX_SIZE;
  let laid = lay(most);
  while (!laid) laid = lay((most -= 2));
  const size = Math.max(MIN_SIZE, Math.round((most * spec.size) / 100));
  const placed = size === most ? laid : (lay(size) ?? laid);

  let titleSize = 110;
  while (titleSize > MIN_SIZE) {
    const rows = rowsOf(spec.title, titleSize, 800);
    if (rows.length * titleSize * 1.4 <= space && rows.every((r) => ctx.measureText(r).width <= base.width)) break;
    titleSize -= 4;
  }
  const titleRows = rowsOf(spec.title, titleSize, 800);
  ctx.font = base.font(titleSize, 800);
  const titleW = Math.max(0, ...titleRows.map((r) => Math.min(base.width, ctx.measureText(r).width)));
  const titleH = titleRows.length * titleSize * 1.4;

  // One place for every page, as big as the biggest: the panel and the dedication stay still while pages turn.
  const slotW = Math.max(titleW, ...placed.map((pg) => pg.width * GROW));
  const slotH = Math.min(space, Math.max(titleH, ...placed.map((pg) => pg.height)));
  const slot: Box = { x: w / 2 - slotW / 2, y: top + Math.max(0, (space - slotH) / 2), w: slotW, h: slotH };
  const pageAt = (ms: number) => starts.findLastIndex((at) => ms >= at);

  const draw = (ms: number, at?: Place | null) => {
    base.clear();
    const where = base.place(slot, at);
    base.surround(where);
    const x = where.lyrics.x + where.lyrics.w / 2;
    const dx = x - w / 2;
    const page = pageAt(ms);
    if (page < 0) {
      write(titleRows, titleSize, 800, where.lyrics.y + Math.max(0, (slotH - titleH) / 2), 1, dx);
      return;
    }
    const { lines, height } = placed[page];
    const dy = where.lyrics.y + Math.max(0, (slotH - height) / 2);
    const now = lines.findLastIndex((l) => ms >= l.startMs && ms < l.endMs);
    lines.forEach((line, i) => {
      if (i === now) drawLine(base, line, size, ms, dx, dy);
      else writeLine(base, line.rich, line.rows, size, line.top + dy, x, ms >= line.endMs ? 0.45 : 0.85);
    });
  };

  const first = pages.flat()[0];
  return { draw, previewMs: first ? (first.startMs + first.endMs) / 2 : 0, movable: base.movable, place: (at) => base.place(slot, at) };
}

/** The line being sung: bigger, and filled with colour up to where the singer is. */
function drawLine(base: PictureBase, line: LaidLine, size: number, ms: number, dx: number, dy: number) {
  const { ctx, w, ink, fill, rtl, lyricFont, measure: m, fakeBold } = base;
  const { index, frac } = wordProgress(line.words, ms);
  const top = line.top + dy;
  const x = w / 2 + dx;
  ctx.save();
  // Grown from its middle, so it never wraps differently.
  const middle = top + (line.rows.length * size * 1.4) / 2;
  ctx.translate(x, middle);
  ctx.scale(GROW, GROW);
  ctx.translate(-x, -middle);

  line.rows.forEach((row, i) => {
    const y = top + i * size * 1.4 + size * 1.05;
    const edges = drawRow(ctx, line.rich, row, size, m, lyricFont, x, y, "center", rtl, (s) => colorOf(s, ink, fill), fakeBold);
    const at = index - row[0];
    if (at < 0 || !edges.length) return;
    const left = Math.min(...edges.map((e) => e.l));
    const right = Math.max(...edges.map((e) => e.r));
    // Words before the one being sung, then the sung share of that one, from where reading starts.
    const e = edges[Math.min(at, edges.length - 1)];
    const part = at >= edges.length ? 1 : frac;
    const cut = rtl ? e.r - (e.r - e.l) * part : e.l + (e.r - e.l) * part;
    // Cut by width: each word is still drawn whole, so Hindi letters join up.
    ctx.save();
    ctx.beginPath();
    if (rtl) ctx.rect(cut, y - size * 1.4, right - cut + size, size * 2.2);
    else ctx.rect(left - size, y - size * 1.4, cut - left + size, size * 2.2);
    ctx.clip();
    ctx.shadowColor = "transparent";
    drawRow(ctx, line.rich, row, size, m, lyricFont, x, y, "center", rtl, () => fill, fakeBold);
    ctx.restore();
  });
  ctx.restore();
}

/** Lets the page respond. Unlike a timer, this isn't slowed down in a hidden tab. */
export const breathe = () =>
  new Promise<void>((done) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      done();
    };
    channel.port2.postMessage(0);
  });

/** Thrown with a message to show to the user. */
export class LyricVideoError extends Error {}

/** Makes the MP4. `onProgress` gets 0 to 1. */
export async function makeLyricVideo(
  song: Song,
  spec: PictureSpec,
  { signal, onProgress }: { signal: AbortSignal; onProgress: (done: number) => void },
): Promise<File> {
  if (!song.audio?.full) throw new LyricVideoError(tr("makeLib", "videoNoMusic"));
  if (typeof VideoEncoder === "undefined") throw new LyricVideoError(tr("makeLib", "videoCantMake"));

  const { AudioBufferSource, BufferTarget, canEncodeAudio, canEncodeVideo, CanvasSource, Mp4OutputFormat, Output, Quality } = await import("mediabunny");
  const { w, h } = PICTURE_SHAPES[spec.shape];
  const size = { width: Math.round(w * SCALE), height: Math.round(h * SCALE) };
  const video = { codec: "avc" as const, quality: new Quality({ bitrate: VIDEO_BITRATE }) };
  if (!(await canEncodeVideo("avc", { ...size, quality: video.quality }))) throw new LyricVideoError(tr("makeLib", "videoCantMake"));
  const audio = { codec: "aac" as const, quality: new Quality({ bitrate: AUDIO_BITRATE }) };
  const stereo = { numberOfChannels: 2, sampleRate: SAMPLE_RATE };
  // Firefox and older iPhones have no AAC of their own.
  if (!(await canEncodeAudio("aac", { ...stereo, quality: audio.quality }))) (await import("@mediabunny/aac-encoder")).registerAacEncoder();

  let music: AudioBuffer;
  try {
    const res = await fetch(song.audio.full, { signal });
    if (!res.ok) throw new Error(`${res.status}`);
    // Decoding also changes the song to this many channels and this sample rate.
    const ctx = new OfflineAudioContext({ ...stereo, length: 1 });
    music = await ctx.decodeAudioData(await res.arrayBuffer());
  } catch (err) {
    if (signal.aborted) throw err;
    throw new LyricVideoError(tr("makeLib", "videoCantLoad"));
  }

  // Hindi letters drawn before their font has loaded would come out in another one.
  await pictureFontReady(spec, song.lines.map((l) => l.text));
  await document.fonts.ready;
  const canvas = makeCanvas(size.width, size.height);
  const film = prepareFilm(canvas, spec, song);
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const frames = new CanvasSource(canvas, video);
  const sound = new AudioBufferSource(audio);
  output.addVideoTrack(frames, { frameRate: FPS });
  output.addAudioTrack(sound);
  try {
    await output.start();
    const total = Math.ceil(music.duration * FPS);
    const addSound = async () => {
      await sound.add(music);
      sound.close();
    };
    const addFrames = async () => {
      for (let i = 0; i < total; i++) {
        signal.throwIfAborted();
        // Each frame is on screen for 1 / FPS: drawn as the song is halfway through it, a word lights at most half a frame early or late.
        film.draw(((i + 0.5) * 1000) / FPS);
        await frames.add(i / FPS, 1 / FPS);
        if (i % 8 === 0) {
          onProgress(i / total);
          await breathe();
        }
      }
      frames.close();
    };
    await Promise.all([addSound(), addFrames()]);
    await output.finalize();
  } catch (err) {
    if (output.state !== "finalized" && output.state !== "canceled") await output.cancel().catch(() => {});
    throw err;
  }
  signal.throwIfAborted();
  onProgress(1);
  return new File([output.target.buffer!], pictureFileName(song.title, undefined, "mp4"), { type: "video/mp4" });
}
