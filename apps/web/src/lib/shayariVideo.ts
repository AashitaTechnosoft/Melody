/** Makes a short video of a shayari card with a piece of a song: the lines appear one by one. Browser only. */

import { breathe, LyricVideoError } from "@/lib/lyricVideo";
import { tr } from "@/lib/words";
import { makeCanvas, pictureFileName, PICTURE_SHAPES } from "@/lib/lyricPicture";
import { cardFontReady, prepareCard, type CardWords, type ShayariDesign, type SongLength } from "@/lib/shayariCard";

const SCALE = 2 / 3;
const FPS = 20;
const VIDEO_BITRATE = 900_000;
const AUDIO_BITRATE = 160_000;
const SAMPLE_RATE = 44_100;
const FADE_IN = 0.4;
const FADE_OUT = 1.5;
/** How long a line takes to appear. */
const APPEAR_MS = 700;

/** The music to play: a SongMate song (by its link) or a file from the device. */
export type ShayariMusic = { kind: "song"; url: string; title: string } | { kind: "file"; file: File };

/**
 * How much of each part shows at `ms`: the parts come one after another over the first 70% of the clip,
 * so the last line has time to be read with the music.
 */
export function revealAt(ms: number, steps: number, totalMs: number) {
  const span = Math.max(APPEAR_MS, totalMs * 0.7 - 500);
  const every = span / Math.max(1, steps);
  return (step: number) => Math.max(0, Math.min(1, (ms - 500 - step * every) / APPEAR_MS));
}

/** The whole music file, decoded to stereo at the video's sample rate. */
export async function decodeMusic(music: ShayariMusic, signal?: AbortSignal): Promise<AudioBuffer> {
  let data: ArrayBuffer;
  try {
    if (music.kind === "file") data = await music.file.arrayBuffer();
    else {
      const res = await fetch(music.url, { signal });
      if (!res.ok) throw new Error(`${res.status}`);
      data = await res.arrayBuffer();
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new LyricVideoError(tr("shayariParts", music.kind === "file" ? "fileUnreadable" : "songUnloadable"));
  }
  try {
    // Decoding also changes it to this many channels and this sample rate.
    return await new OfflineAudioContext({ numberOfChannels: 2, sampleRate: SAMPLE_RATE, length: 1 }).decodeAudioData(data);
  } catch {
    throw new LyricVideoError(tr("shayariParts", "audioUnplayable"));
  }
}

/** The piece from `startMs`, `lengthSec` long (less if the song ends first), faded in and out. */
export async function cutMusic(full: AudioBuffer, startMs: number, lengthSec: SongLength): Promise<AudioBuffer> {
  const start = Math.min(startMs / 1000, Math.max(0, full.duration - 1));
  const length = Math.min(lengthSec, full.duration - start);
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, sampleRate: SAMPLE_RATE, length: Math.ceil(length * SAMPLE_RATE) });
  const source = ctx.createBufferSource();
  source.buffer = full;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, 0);
  gain.gain.linearRampToValueAtTime(1, FADE_IN);
  gain.gain.setValueAtTime(1, Math.max(FADE_IN, length - FADE_OUT));
  gain.gain.linearRampToValueAtTime(0, length);
  source.connect(gain).connect(ctx.destination);
  source.start(0, start, length);
  return ctx.startRendering();
}

/** Makes the MP4 of the card with `clip` playing. `onProgress` gets 0 to 1. */
export async function makeShayariVideo(
  words: CardWords,
  design: ShayariDesign,
  photo: ImageBitmap | null,
  clip: AudioBuffer,
  { signal, onProgress }: { signal: AbortSignal; onProgress: (done: number) => void },
): Promise<File> {
  if (typeof VideoEncoder === "undefined") throw new LyricVideoError(tr("shayariParts", "noVideo"));

  const { AudioBufferSource, BufferTarget, canEncodeAudio, canEncodeVideo, CanvasSource, Mp4OutputFormat, Output, Quality } = await import("mediabunny");
  const { w, h } = PICTURE_SHAPES[design.shape];
  const size = { width: Math.round(w * SCALE), height: Math.round(h * SCALE) };
  const video = { codec: "avc" as const, quality: new Quality({ bitrate: VIDEO_BITRATE }) };
  if (!(await canEncodeVideo("avc", { ...size, quality: video.quality }))) throw new LyricVideoError(tr("shayariParts", "noVideo"));
  const audio = { codec: "aac" as const, quality: new Quality({ bitrate: AUDIO_BITRATE }) };
  // Firefox and older iPhones have no AAC of their own.
  if (!(await canEncodeAudio("aac", { numberOfChannels: 2, sampleRate: SAMPLE_RATE, quality: audio.quality }))) (await import("@mediabunny/aac-encoder")).registerAacEncoder();

  await cardFontReady(words, design);
  const canvas = makeCanvas(size.width, size.height);
  const card = prepareCard(canvas, words, design, photo, SCALE);
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const frames = new CanvasSource(canvas, video);
  const sound = new AudioBufferSource(audio);
  output.addVideoTrack(frames, { frameRate: FPS });
  output.addAudioTrack(sound);
  try {
    await output.start();
    const totalMs = clip.duration * 1000;
    const total = Math.ceil(clip.duration * FPS);
    const addSound = async () => {
      await sound.add(clip);
      sound.close();
    };
    const addFrames = async () => {
      for (let i = 0; i < total; i++) {
        signal.throwIfAborted();
        card.draw(revealAt((i * 1000) / FPS, card.steps, totalMs));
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
  return new File([output.target.buffer!], pictureFileName(words.title || "shayari", undefined, "mp4").replace("-songmate", "-shayari"), { type: "video/mp4" });
}
