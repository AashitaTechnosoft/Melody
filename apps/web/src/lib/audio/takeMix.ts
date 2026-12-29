/**
 * A take after it is sung: the voice and the music, recorded apart, put together again with the singer's choice
 * of loudness, timing and voice effect, to hear at once and to save as the take's audio (Ogg Opus).
 */
import { TAKE_MUSIC_GAIN, TAKE_VOICE_GAIN } from "./synth";

export type VoiceEffect = "none" | "studio" | "hall" | "echo";
export const VOICE_EFFECTS: VoiceEffect[] = ["none", "studio", "hall", "echo"];

export interface TakeParts {
  voice: Blob;
  music: Blob;
  /** How late the voice is against the music as recorded. */
  delaySec: number;
}

export interface MixSettings {
  /** 1 is how the take was first mixed. */
  voice: number;
  music: number;
  /** The voice later (+) or earlier (−) than it was first mixed. */
  syncMs: number;
  effect: VoiceEffect;
}

export const DEFAULT_MIX: MixSettings = { voice: 1, music: 1, syncMs: 0, effect: "none" };

/**
 * Records the voice and the music apart, in step with the take's own recorder: they start, pause and stop with it.
 * Resolves when it stops; null when either came out empty.
 */
export function recordParts(main: MediaRecorder, voice: MediaStream, music: MediaStream, delaySec: number): Promise<TakeParts | null> {
  const recorders = [voice, music].map((stream) => new MediaRecorder(stream, { audioBitsPerSecond: 96_000 }));
  const blobs = recorders.map(
    (rec) =>
      new Promise<Blob>((resolve) => {
        const chunks: Blob[] = [];
        rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType || "audio/webm" }));
      }),
  );
  const each = (act: (rec: MediaRecorder) => void) => () => recorders.forEach(act);
  main.addEventListener("start", each((r) => r.state === "inactive" && r.start(1000)), { once: true });
  main.addEventListener("pause", each((r) => r.state === "recording" && r.pause()));
  main.addEventListener("resume", each((r) => r.state === "paused" && r.resume()));
  main.addEventListener("stop", each((r) => r.state !== "inactive" && r.stop()), { once: true });
  return Promise.all(blobs).then(([v, m]) => (v.size && m.size ? { voice: v, music: m, delaySec } : null));
}

export interface DecodedParts {
  voice: AudioBuffer;
  music: AudioBuffer;
  delaySec: number;
}

export async function decodeParts(ctx: BaseAudioContext, parts: TakeParts): Promise<DecodedParts> {
  const decode = async (b: Blob) => ctx.decodeAudioData(await b.arrayBuffer());
  const [voice, music] = await Promise.all([decode(parts.voice), decode(parts.music)]);
  return { voice, music, delaySec: parts.delaySec };
}

/** A room's echo, made up: noise that dies away over `seconds`. */
function roomImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const length = Math.ceil(ctx.sampleRate * seconds);
  const out = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = out.getChannelData(c);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
  }
  return out;
}

const ROOMS = { studio: { seconds: 0.8, wet: 0.3 }, hall: { seconds: 2.4, wet: 0.45 } } as const;
const ECHO = { delaySec: 0.28, feedback: 0.35, wet: 0.4 };
/** How long an effect still sounds after the last note. */
const TAIL_SEC = 2.5;

/** Wires the mix into `ctx` and starts it at once. `stop` silences it. */
export function playMix(ctx: BaseAudioContext, parts: DecodedParts, settings: MixSettings): { stop: () => void; ended: Promise<void> } {
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -3;
  limit.knee.value = 0;
  limit.ratio.value = 20;
  limit.attack.value = 0.003;
  limit.connect(ctx.destination);

  const source = (buffer: AudioBuffer) => {
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    return node;
  };
  const gain = (value: number) => {
    const node = ctx.createGain();
    node.gain.value = value;
    return node;
  };
  const voice = source(parts.voice);
  const music = source(parts.music);
  const voiceOut = gain(TAKE_VOICE_GAIN * settings.voice);
  voice.connect(voiceOut);
  voiceOut.connect(limit);
  music.connect(gain(TAKE_MUSIC_GAIN * settings.music)).connect(limit);

  if (settings.effect === "studio" || settings.effect === "hall") {
    const room = ROOMS[settings.effect];
    const reverb = ctx.createConvolver();
    reverb.buffer = roomImpulse(ctx, room.seconds);
    voiceOut.connect(reverb).connect(gain(room.wet)).connect(limit);
  } else if (settings.effect === "echo") {
    const delay = ctx.createDelay(1);
    delay.delayTime.value = ECHO.delaySec;
    voiceOut.connect(delay);
    delay.connect(gain(ECHO.feedback)).connect(delay);
    delay.connect(gain(ECHO.wet)).connect(limit);
  }

  // The voice reached the recorder late, so the music waits for it; moved further by the singer's own setting.
  const musicLag = parts.delaySec - settings.syncMs / 1000;
  const t0 = ctx.currentTime + 0.05;
  music.start(t0 + Math.max(0, musicLag));
  voice.start(t0 + Math.max(0, -musicLag));
  const ended = new Promise<void>((resolve) => (voice.onended = () => resolve()));

  return {
    ended,
    stop: () => {
      for (const s of [voice, music]) {
        try {
          s.stop();
        } catch {
          // already stopped
        }
      }
      limit.disconnect();
    },
  };
}

const RATE = 48_000;

/** The mix as one buffer, rendered faster than it plays. */
export async function renderMix(parts: DecodedParts, settings: MixSettings): Promise<AudioBuffer> {
  const tail = settings.effect === "none" ? 0.1 : TAIL_SEC;
  const seconds = parts.voice.duration + Math.abs(parts.delaySec - settings.syncMs / 1000) + tail;
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
  playMix(ctx, parts, settings);
  return ctx.startRendering();
}

/** Only where the browser can write Opus itself (Chrome, Edge, newer Firefox and Safari). */
export const canSaveMix = () => typeof window !== "undefined" && "AudioEncoder" in window && "AudioData" in window;

const CRC = Array.from({ length: 256 }, (_, i) => {
  let r = i << 24;
  for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
  return r >>> 0;
});

/** One Ogg page holding whole packets. `flags`: 2 first page, 4 last page. */
function oggPage(packets: Uint8Array[], granule: number, sequence: number, flags: number): Uint8Array<ArrayBuffer> {
  const lacing: number[] = [];
  for (const p of packets) {
    for (let left = p.length; left >= 255; left -= 255) lacing.push(255);
    lacing.push(p.length % 255);
  }
  const size = packets.reduce((n, p) => n + p.length, 0);
  const page = new Uint8Array(27 + lacing.length + size);
  const view = new DataView(page.buffer);
  page.set([79, 103, 103, 83]); // "OggS"
  page[5] = flags;
  view.setBigUint64(6, BigInt(granule), true);
  view.setUint32(14, 1, true); // the stream's serial number
  view.setUint32(18, sequence, true);
  page[26] = lacing.length;
  page.set(lacing, 27);
  let at = 27 + lacing.length;
  for (const p of packets) {
    page.set(p, at);
    at += p.length;
  }
  let crc = 0;
  for (const byte of page) crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ byte) & 0xff]) >>> 0;
  view.setUint32(22, crc, true);
  return page;
}

/** An Ogg Opus file of the buffer. */
export async function encodeOggOpus(audio: AudioBuffer): Promise<Blob> {
  const packets: { data: Uint8Array; samples: number }[] = [];
  let failed: Error | null = null;
  const encoder = new AudioEncoder({
    output: (chunk) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push({ data, samples: Math.round(((chunk.duration ?? 20_000) * RATE) / 1_000_000) });
    },
    error: (e) => (failed = e),
  });
  encoder.configure({ codec: "opus", sampleRate: RATE, numberOfChannels: 2, bitrate: 64_000 });
  const [left, right] = [audio.getChannelData(0), audio.getChannelData(audio.numberOfChannels > 1 ? 1 : 0)];
  for (let from = 0; from < audio.length; from += RATE) {
    const frames = Math.min(RATE, audio.length - from);
    const planar = new Float32Array(frames * 2);
    planar.set(left.subarray(from, from + frames), 0);
    planar.set(right.subarray(from, from + frames), frames);
    const data = new AudioData({ format: "f32-planar", sampleRate: RATE, numberOfFrames: frames, numberOfChannels: 2, timestamp: Math.round((from / RATE) * 1_000_000), data: planar });
    encoder.encode(data);
    data.close();
  }
  await encoder.flush();
  encoder.close();
  if (failed) throw failed;

  const PRE_SKIP = 312;
  const head = new Uint8Array(19);
  head.set(new TextEncoder().encode("OpusHead"));
  head.set([1, 2], 8); // version, channels
  new DataView(head.buffer).setUint16(10, PRE_SKIP, true);
  new DataView(head.buffer).setUint32(12, RATE, true);
  const vendor = new TextEncoder().encode("melody");
  const tags = new Uint8Array(16 + vendor.length);
  tags.set(new TextEncoder().encode("OpusTags"));
  new DataView(tags.buffer).setUint32(8, vendor.length, true);
  tags.set(vendor, 12);

  const pages = [oggPage([head], 0, 0, 2), oggPage([tags], 0, 1, 0)];
  let samples = 0;
  for (let i = 0; i < packets.length; i += 40) {
    const group = packets.slice(i, i + 40);
    samples += group.reduce((n, p) => n + p.samples, 0);
    const last = i + 40 >= packets.length;
    // The last position says where the sound really ends, not where the last packet does.
    pages.push(oggPage(group.map((p) => p.data), last ? Math.min(samples, audio.length + PRE_SKIP) : samples, pages.length, last ? 4 : 0));
  }
  return new Blob(pages, { type: "audio/ogg" });
}
