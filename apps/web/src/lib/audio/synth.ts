"use client";

/**
 * Song playback for the studio.
 *
 * When the API has generated audio (`song.audio.instrumental` + `maleVocal` / `femaleVocal`),
 * those stems are played with AudioBufferSourceNodes: the instrumental, the partner's vocal,
 * and optionally a quiet guide of your own part. Songs from search have one vocal with both singers
 * on it, so for one part of a duet that vocal is turned down line by line (ownVocalSpans) instead.
 *
 * Otherwise (no audio yet, stems failed to load, or transpose/tempo changed, which a plain
 * buffer can't do without also changing the other) it falls back to a Web Audio synth:
 * a soft pad + bass + light kick/click at song.bpm, and an oscillator "guide vocal"
 * for every melody note.
 */
import { heardSongMs, isUserLine, midiToHz, outputDelaySec, ownVocalSpans, type LyricLine, type Part, type SingChoice, type Song } from "@songmate/shared";
import { onSilence } from "./appSounds";
import { getAudioContext } from "./mic";

export type Timbre = Part | "pure";

interface Voice {
  osc: OscillatorNode[];
}

/** Schedules one sung note. Returns the nodes so they can be stopped early. */
function scheduleVoice(
  ctx: AudioContext,
  dest: AudioNode,
  midi: number,
  start: number,
  dur: number,
  gain: number,
  timbre: Timbre,
): Voice {
  const freq = midiToHz(midi);
  const out = ctx.createGain();
  out.gain.setValueAtTime(0, start);
  const attack = Math.min(0.05, dur * 0.3);
  const release = Math.min(0.12, dur * 0.4);
  out.gain.linearRampToValueAtTime(gain, start + attack);
  out.gain.setValueAtTime(gain, Math.max(start + attack, start + dur - release));
  out.gain.linearRampToValueAtTime(0, start + dur);

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = timbre === "male" ? 1300 : timbre === "female" ? 2400 : timbre === "both" ? 1800 : 4000;
  filter.Q.value = 0.8;
  filter.connect(out);
  out.connect(dest);

  // Vibrato that fades in, like a held sung note.
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 5.4;
  const lfoGain = ctx.createGain();
  lfoGain.gain.setValueAtTime(0, start);
  lfoGain.gain.linearRampToValueAtTime(timbre === "pure" ? 0 : 14, start + Math.min(0.35, dur));
  lfo.connect(lfoGain);

  const types: OscillatorType[] = timbre === "pure" ? ["sine", "triangle"] : ["sawtooth", "triangle"];
  const osc = types.map((type, i) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.detune.value = i === 0 ? -4 : 4;
    lfoGain.connect(o.detune);
    const g = ctx.createGain();
    g.gain.value = i === 0 ? (timbre === "pure" ? 0.8 : 0.35) : 0.65;
    o.connect(g);
    g.connect(filter);
    o.start(start);
    o.stop(start + dur + 0.05);
    return o;
  });
  lfo.start(start);
  lfo.stop(start + dur + 0.05);
  return { osc: [...osc, lfo] };
}

/** Plays a single reference note right now (used by the coach's pitch-match exercise). */
export async function playNote(midi: number, durSec = 1.4, gain = 0.22): Promise<void> {
  const ctx = await getAudioContext();
  scheduleVoice(ctx, ctx.destination, midi, ctx.currentTime + 0.03, durSec, gain, "pure");
}

export type PlaybackSource = "stems" | "synth";

interface Stems {
  /** How much the music is raised (liftFor). */
  lift: number;
  instrumental: AudioBuffer;
  male?: AudioBuffer;
  female?: AudioBuffer;
  /** Speed the stems were rendered at (1 = the original recording). */
  tempo: number;
}

type StemUrls = { instrumental?: string; maleVocal?: string; femaleVocal?: string };

/** Fetches the stem URLs for a key / speed (POST /api/songs/:id/audio/variant). */
export type VariantLoader = (transpose: number, tempo: number) => Promise<StemUrls>;

/** What the stems for the current key / speed are doing. */
export type StemsStatus = "none" | "loading" | "ready" | "failed";

/** Fade between the guide level and full on a song from search's single vocal. */
const STEM_RAMP_SEC = 0.04;

/** Waits this long after the last key / tempo change before asking for new stems. */
const VARIANT_DEBOUNCE_MS = 500;

async function fetchArrayBuffer(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Audio ${res.status}`);
  return res.arrayBuffer();
}

export interface PlayerOptions {
  choice: SingChoice;
  transpose: number;
  /** Playback rate: 0.75–1.25. Pitch is unchanged. */
  tempo: number;
  /** Quiet guide for the user's own lines. */
  guideOwn: boolean;
  click: boolean;
  /** Use the generated stems when they are usable (default true). */
  preferStems?: boolean;
  /**
   * The song's lyrics moved later (+) or earlier (−) to match its recording, in ms. The recording's
   * vocal is turned down where the user's lines are heard, so those spans move with it. Not for the synth:
   * it plays the lines' own times.
   */
  lyricsOffsetMs?: number;
}

const variantKey = (transpose: number, tempo: number) => `${transpose}:${Math.round(tempo * 100)}`;

const MAJOR_TRIADS = {
  I: [0, 4, 7],
  IV: [5, 9, 12],
  vi: [-3, 0, 4],
};

/** What a take takes of the music: every player's sound also goes here, one per audio context. */
const musicTaps = new WeakMap<BaseAudioContext, GainNode>();
function musicTap(ctx: BaseAudioContext): GainNode {
  let tap = musicTaps.get(ctx);
  if (!tap) musicTaps.set(ctx, (tap = ctx.createGain()));
  return tap;
}
/** The music sits under the singer in a take; a microphone without clean-up is quiet next to it. */
export const TAKE_MUSIC_GAIN = 0.45;
export const TAKE_VOICE_GAIN = 1.5;

/** Recordings differ a lot in loudness (old film songs are far quieter): quiet music is raised to this level. */
const MUSIC_RMS = 0.18;
const MAX_LIFT = 2.5;
function liftFor(music: AudioBuffer): number {
  const data = music.getChannelData(0);
  let sum = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += 97, n++) sum += data[i] * data[i];
  const rms = Math.sqrt(sum / Math.max(1, n));
  return rms > 0 ? Math.min(MAX_LIFT, Math.max(1, MUSIC_RMS / rms)) : 1;
}

export class SongPlayer {
  private ctx: AudioContext | null = null;
  private bus: GainNode | null = null;
  private nodes: AudioScheduledSourceNode[] = [];
  private ctxStart = 0;
  private songStart = 0;
  private rangeEnd = 0;
  /** Decoded stems by variant key ("<transpose>:<tempo×100>"); the original plus the latest variant. */
  private stems = new Map<string, Promise<Stems | null>>();
  private settled = new Map<string, Stems | null>();
  private variantTimer: ReturnType<typeof setTimeout> | null = null;
  private stemsFailed = false;
  playing = false;
  /** What the last play() used. */
  source: PlaybackSource = "synth";
  /** Stops when the mic listens to someone speaking (appSounds). */
  private unsilence = onSilence(() => {
    if (this.playing) this.pause();
  });

  constructor(
    private song: Song,
    public opts: PlayerOptions,
    /** Without one, the stems only play at the original key and speed. */
    private loadVariant?: VariantLoader,
    /** Called when stemsStatus changes. */
    private onStemsChange?: () => void,
  ) {
    this.rangeEnd = song.durationMs;
  }

  /** True when the song has generated stems we can try to play. */
  get hasStems(): boolean {
    return Boolean(this.song.audio?.instrumental) && !this.stemsFailed;
  }

  private get key(): string {
    return variantKey(this.opts.transpose, this.opts.tempo);
  }

  private get isOriginal(): boolean {
    return this.key === variantKey(0, 1);
  }

  /** Whether stems can play at the current key / speed at all (maybe after loading). */
  get stemsUsable(): boolean {
    return this.hasStems && this.opts.preferStems !== false && (this.isOriginal || !!this.loadVariant);
  }

  /** State of the stems for the current key / speed. */
  get stemsStatus(): StemsStatus {
    if (!this.stemsUsable) return "none";
    if (!this.settled.has(this.key)) return "loading";
    return this.settled.get(this.key) ? "ready" : "failed";
  }

  /**
   * Starts fetching the stems for the current key / speed (the original right away, other keys
   * after a short pause so a slider drag asks only once). Safe to call repeatedly.
   */
  preload() {
    if (!this.stemsUsable || this.stems.has(this.key)) return;
    if (this.isOriginal) {
      void this.fetchStems(this.key);
      return;
    }
    if (this.variantTimer) clearTimeout(this.variantTimer);
    const key = this.key;
    this.variantTimer = setTimeout(() => {
      this.variantTimer = null;
      if (this.key === key && this.stemsUsable) void this.fetchStems(key);
    }, VARIANT_DEBOUNCE_MS);
    this.onStemsChange?.();
  }

  private fetchStems(key: string): Promise<Stems | null> {
    const existing = this.stems.get(key);
    if (existing) return existing;
    const { transpose, tempo } = this.opts;
    const original = key === variantKey(0, 1);
    const job = (async (): Promise<Stems | null> => {
      try {
        const urls: StemUrls = original || !this.loadVariant ? (this.song.audio ?? {}) : await this.loadVariant(transpose, tempo);
        if (!urls.instrumental) throw new Error("no instrumental");
        const opt = (url?: string) => (url ? fetchArrayBuffer(url).catch(() => undefined) : Promise.resolve(undefined));
        const [instrumental, male, female] = await Promise.all([fetchArrayBuffer(urls.instrumental), opt(urls.maleVocal), opt(urls.femaleVocal)]);
        const ctx = await getAudioContext();
        const decode = (b?: ArrayBuffer) => (b ? ctx.decodeAudioData(b).catch(() => undefined) : Promise.resolve(undefined));
        const [i, m, f] = await Promise.all([ctx.decodeAudioData(instrumental), decode(male), decode(female)]);
        return { instrumental: i, male: m, female: f, tempo: original ? 1 : tempo, lift: liftFor(i) };
      } catch {
        if (original) this.stemsFailed = true;
        return null;
      }
    })();
    this.stems.set(key, job);
    void job.then((stems) => {
      this.settled.set(key, stems);
      // A failed variant is asked for again on the next play / change (the server may be back).
      if (!stems && !original) this.stems.delete(key);
      // Keep memory bounded: the original and the variant in use.
      for (const k of [...this.stems.keys()]) {
        if (k !== key && k !== this.key && k !== variantKey(0, 1)) {
          this.stems.delete(k);
          this.settled.delete(k);
        }
      }
      this.onStemsChange?.();
      // Switch from the synth to the stems that just arrived, where the song is now.
      if (stems && this.playing && key === this.key && this.source === "synth" && this.stemsUsable) void this.play(this.positionMs, this.rangeEnd);
    });
    return job;
  }

  /**
   * The song position being heard now, in ms of song time (tempo already undone). The context
   * clock runs ahead of the speakers by the output latency (large on Bluetooth), so that is taken
   * off: lyrics light up and pitch samples are stamped when the sound reaches the singer.
   */
  get positionMs(): number {
    if (!this.playing || !this.ctx) return this.songStart;
    return heardSongMs({ songStartMs: this.songStart, startSec: this.ctxStart, nowSec: this.ctx.currentTime, delaySec: outputDelaySec(this.ctx), tempo: this.opts.tempo });
  }

  get endMs() {
    return this.rangeEnd;
  }

  /** The single vocal of a song from search is turned down line by line (see scheduleStems). */
  private get splitsVocal(): boolean {
    const { choice } = this.opts;
    return this.source === "stems" && this.song.source === "catalog" && (choice === "male" || choice === "female");
  }

  async play(fromMs: number, toMs = this.song.durationMs) {
    const ctx = await getAudioContext();
    this.ctx = ctx;
    // The original stems are worth waiting for (preloaded on open); a new key plays the synth
    // until its stems are ready, then play() runs again from fetchStems().
    let stems: Stems | null = null;
    if (this.stemsUsable) {
      if (this.isOriginal) stems = await this.fetchStems(this.key);
      else {
        stems = this.settled.get(this.key) ?? null;
        if (!stems) this.preload();
      }
    }
    this.silence();
    const bus = ctx.createGain();
    bus.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    // A recording is already mixed: only its peaks are held. The default settings squeeze and pump it.
    if (stems && this.stemsUsable) {
      comp.threshold.value = -3;
      comp.knee.value = 0;
      comp.ratio.value = 20;
      comp.attack.value = 0.003;
    }
    bus.connect(comp);
    comp.connect(ctx.destination);
    comp.connect(musicTap(ctx));
    this.bus = bus;
    const t0 = ctx.currentTime + 0.06;
    this.ctxStart = t0;
    this.songStart = fromMs;
    this.rangeEnd = toMs;
    if (stems && this.stemsUsable) {
      this.source = "stems";
      this.scheduleStems(ctx, bus, stems, fromMs, toMs, t0);
    } else {
      this.source = "synth";
      this.schedule(ctx, bus, fromMs, toMs, t0);
    }
    this.playing = true;
  }

  /**
   * The microphone and the music playing, as one stream to record a take from. The voice reaches the recorder
   * late (out to the ears, then back in through the mic), so the music is held back by as much. `extraDelayMs`:
   * the headphones delay the user has set. Null before the first play(); `close` when the recording ends.
   */
  recordingMix(mic: MediaStream, extraDelayMs = 0): { stream: MediaStream; music: MediaStream; delaySec: number; close: () => void } | null {
    const ctx = this.ctx;
    if (!ctx?.createMediaStreamDestination) return null;
    const out = ctx.createMediaStreamDestination();
    const voice = ctx.createMediaStreamSource(mic);
    const voiceGain = ctx.createGain();
    voiceGain.gain.value = TAKE_VOICE_GAIN;
    voice.connect(voiceGain).connect(out);
    const micDelaySec = (mic.getAudioTracks()[0]?.getSettings() as { latency?: number } | undefined)?.latency ?? 0;
    const delay = ctx.createDelay(2);
    delay.delayTime.value = Math.min(2, outputDelaySec(ctx) + micDelaySec + extraDelayMs / 1000);
    const music = ctx.createGain();
    music.gain.value = TAKE_MUSIC_GAIN;
    const tap = musicTap(ctx);
    tap.connect(delay);
    delay.connect(music).connect(out);
    // The music on its own, so the take can be mixed again afterwards.
    const alone = ctx.createMediaStreamDestination();
    tap.connect(alone);
    return {
      stream: out.stream,
      music: alone.stream,
      delaySec: delay.delayTime.value,
      close: () => {
        tap.disconnect(delay);
        tap.disconnect(alone);
        delay.disconnect();
        voice.disconnect();
        voiceGain.disconnect();
      },
    };
  }

  pause() {
    this.songStart = this.positionMs;
    this.playing = false;
    this.silence();
  }

  async seek(ms: number, toMs = this.song.durationMs) {
    if (this.playing) await this.play(ms, toMs);
    else {
      this.songStart = ms;
      this.rangeEnd = toMs;
    }
  }

  /** Changes options; reschedules from the current position if playing. */
  async update(opts: Partial<PlayerOptions>) {
    const offsetOnly = Object.keys(opts).every((k) => k === "lyricsOffsetMs");
    if (offsetOnly && (opts.lyricsOffsetMs ?? 0) === (this.opts.lyricsOffsetMs ?? 0)) return;
    const pos = this.positionMs;
    // Restart the clock here, so a new speed doesn't move the position while the music is rescheduled.
    if (this.playing && this.ctx && this.ctx.currentTime > this.ctxStart) {
      this.songStart = pos;
      this.ctxStart = this.ctx.currentTime;
    }
    this.opts = { ...this.opts, ...opts };
    // A new offset only matters where it moves the vocal's volume.
    if (this.playing && offsetOnly && !this.splitsVocal) return;
    if (this.playing) await this.play(pos, this.rangeEnd);
    else {
      this.songStart = pos;
      this.preload();
    }
  }

  /** The lines were fixed (the studio's Fix timing): where the vocal is turned down follows the new times. */
  setLines(lines: LyricLine[]) {
    this.song = { ...this.song, lines };
    if (this.playing && this.splitsVocal) void this.play(this.positionMs, this.rangeEnd);
  }

  dispose() {
    this.unsilence();
    this.playing = false;
    if (this.variantTimer) clearTimeout(this.variantTimer);
    this.silence();
  }

  private silence() {
    const bus = this.bus;
    if (bus && this.ctx) {
      const now = this.ctx.currentTime;
      bus.gain.cancelScheduledValues(now);
      bus.gain.setValueAtTime(bus.gain.value, now);
      bus.gain.linearRampToValueAtTime(0, now + 0.03);
      setTimeout(() => bus.disconnect(), 80);
    }
    for (const n of this.nodes) {
      try {
        n.stop((this.ctx?.currentTime ?? 0) + 0.05);
      } catch {
        // already stopped
      }
    }
    this.nodes = [];
    this.bus = null;
  }

  private scheduleStems(ctx: AudioContext, bus: GainNode, stems: Stems, from: number, to: number, t0: number) {
    const { choice, guideOwn, click } = this.opts;
    // Variant stems are already stretched: song time t sits at t / tempo in the buffer.
    const sec = (ms: number) => ms / 1000 / stems.tempo;
    const play = (buf: AudioBuffer | undefined, gain: number | ((g: AudioParam) => void)) => {
      if (!buf || gain === 0 || sec(from) >= buf.duration) return;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      if (typeof gain === "number") g.gain.value = gain;
      else gain(g.gain);
      src.connect(g);
      g.connect(bus);
      src.start(t0, sec(from), Math.max(0, Math.min(buf.duration - sec(from), sec(to - from))));
      this.nodes.push(src);
    };
    play(stems.instrumental, 0.8 * stems.lift);
    const own = guideOwn ? 0.25 : 0;
    const partner = 0.9;
    // Only a duet has a partner to hear. On any other song the singer is silent all through, between lines too.
    if (!this.song.isDuet) {
      play(stems.male, own);
      play(stems.female, own);
    } else if (this.song.source === "catalog" && (choice === "male" || choice === "female")) {
      // One vocal with both singers on it (older imports: cut by part, so both play): guide level
      // during the user's lines, full elsewhere.
      const offset = this.opts.lyricsOffsetMs ?? 0;
      const spans = ownVocalSpans(this.song.lines, choice).map((s) => ({ startMs: s.startMs + offset, endMs: s.endMs + offset }));
      const at = (ms: number) => t0 + sec(ms - from);
      const curve = (g: AudioParam) => {
        const inside = (ms: number) => spans.some((s) => ms >= s.startMs && ms < s.endMs);
        g.setValueAtTime(inside(from) ? own : partner, t0);
        let last = t0;
        const rampTo = (value: number, start: number, end: number) => {
          g.setValueAtTime(value === own ? partner : own, Math.max(last, start));
          g.linearRampToValueAtTime(value, Math.max(last, end));
          last = Math.max(last, end);
        };
        for (const s of spans) {
          if (s.endMs <= from || s.startMs >= to) continue;
          if (s.startMs > from) rampTo(own, at(s.startMs) - STEM_RAMP_SEC, at(s.startMs));
          if (s.endMs < to) rampTo(partner, at(s.endMs), at(s.endMs) + STEM_RAMP_SEC);
        }
      };
      play(stems.male, curve);
      play(stems.female, curve);
    } else {
      // Partner = the other part's vocal. For "both"/"solo" you sing everything, so vocals are guide-only.
      play(stems.male, choice === "female" ? partner : own);
      play(stems.female, choice === "male" ? partner : own);
    }
    if (click) {
      const beatMs = 60000 / this.song.bpm;
      for (let b = Math.ceil(from / beatMs); b * beatMs < to; b++) this.nodes.push(this.click(ctx, bus, t0 + sec(b * beatMs - from), b % 4 === 0));
    }
  }

  /** Chord root (major tonic, in MIDI) for each bar, following the tonic each line's melody resolves to. */
  private chordForBar(bar: number, barMs: number): { tonic: number; triad: number[] } {
    const lines = this.song.lines;
    const ms = bar * barMs + barMs / 2;
    let idx = lines.findIndex((l) => ms >= l.startMs && ms < l.endMs);
    let barInLine = 0;
    if (idx < 0) {
      idx = ms < (lines[0]?.startMs ?? 0) ? 0 : lines.length - 1;
      const tonicMidi = lines[idx]?.notes.at(-1)?.midi ?? 60;
      return { tonic: tonicMidi, triad: MAJOR_TRIADS.I };
    }
    const line = lines[idx];
    barInLine = Math.floor((ms - line.startMs) / barMs);
    const tonic = line.notes.at(-1)?.midi ?? 60;
    const triad = barInLine === 0 ? (idx % 2 === 0 ? MAJOR_TRIADS.I : MAJOR_TRIADS.vi) : MAJOR_TRIADS.IV;
    return { tonic, triad };
  }

  private schedule(ctx: AudioContext, bus: GainNode, from: number, to: number, t0: number) {
    const { tempo, transpose, choice, guideOwn, click } = this.opts;
    const at = (ms: number) => t0 + (ms - from) / 1000 / tempo;
    const secs = (ms: number) => ms / 1000 / tempo;
    const beatMs = 60000 / this.song.bpm;
    const barMs = beatMs * 4;
    const track = (v: Voice) => this.nodes.push(...v.osc);

    // Pad + bass, one chord per bar.
    const padBus = ctx.createGain();
    padBus.gain.value = 1;
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = "lowpass";
    padFilter.frequency.value = 900;
    padBus.connect(padFilter);
    padFilter.connect(bus);
    for (let bar = Math.floor(from / barMs); bar * barMs < to; bar++) {
      const s = Math.max(from, bar * barMs);
      const e = Math.min(to, (bar + 1) * barMs);
      if (e - s < 40) continue;
      const { tonic, triad } = this.chordForBar(bar, barMs);
      const base = 48 + ((((tonic + transpose) % 12) + 12) % 12); // C3..B3
      for (const iv of triad) track(this.padNote(ctx, padBus, base + iv, at(s), secs(e - s), 0.03));
      track(this.padNote(ctx, padBus, base - 12 + (triad === MAJOR_TRIADS.IV ? 5 : triad === MAJOR_TRIADS.vi ? -3 : 0), at(s), secs(e - s), 0.07, "sine"));
    }

    // Beat: soft kick on 1 & 3, click on every beat when enabled.
    for (let b = Math.ceil(from / beatMs); b * beatMs < to; b++) {
      const t = at(b * beatMs);
      if (b % 2 === 0) this.nodes.push(this.kick(ctx, bus, t));
      if (click) this.nodes.push(this.click(ctx, bus, t, b % 4 === 0));
    }

    // Guide vocals.
    for (const line of this.song.lines) {
      if (line.endMs <= from || line.startMs >= to) continue;
      const mine = isUserLine(line.part, choice);
      const gain = mine ? (guideOwn ? 0.05 : 0) : 0.15;
      if (gain === 0) continue;
      for (const n of line.notes) {
        const s = Math.max(from, n.startMs);
        const e = Math.min(to, n.startMs + n.durMs);
        if (e - s < 30) continue;
        track(scheduleVoice(ctx, bus, n.midi + transpose, at(s), secs(e - s), gain, line.part));
      }
    }
  }

  private padNote(ctx: AudioContext, dest: AudioNode, midi: number, start: number, dur: number, gain: number, type: OscillatorType = "sawtooth"): Voice {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(gain, start + Math.min(0.25, dur / 3));
    g.gain.setValueAtTime(gain, start + Math.max(0.25, dur - 0.2));
    g.gain.linearRampToValueAtTime(0, start + dur + 0.05);
    g.connect(dest);
    const osc = [-6, 6].map((detune) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = midiToHz(midi);
      o.detune.value = type === "sine" ? 0 : detune;
      o.connect(g);
      o.start(start);
      o.stop(start + dur + 0.1);
      return o;
    });
    return { osc };
  }

  private kick(ctx: AudioContext, dest: AudioNode, t: number): OscillatorNode {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.28, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g);
    g.connect(dest);
    o.start(t);
    o.stop(t + 0.2);
    return o;
  }

  private click(ctx: AudioContext, dest: AudioNode, t: number, accent: boolean): OscillatorNode {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "square";
    o.frequency.value = accent ? 1800 : 1200;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(accent ? 0.05 : 0.03, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    o.connect(g);
    g.connect(dest);
    o.start(t);
    o.stop(t + 0.05);
    return o;
  }
}
