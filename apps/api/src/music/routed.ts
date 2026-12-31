/**
 * Picks where a song is made, every time, within about a second (gpu-watch.ts):
 *
 *  - GPU box on: ACE-Step with our style LoRAs (and own voice with Seed-VC), as before.
 *  - GPU box off: Lyria on the Gemini API, split on the API server's CPU (lyria.ts), so songs are
 *    made in under two minutes whether the box is on or not.
 *  - A GPU render that fails because the box went off midway is made again with Lyria, and so is one
 *    that fails because the box is on but can't run the model (its GPU memory full, say).
 *  - Own voice needs Seed-VC on the GPU (on a CPU it takes ~19 minutes), so such a song waits for the
 *    box, as `waiting_for_gpu`, and is made as soon as it answers; the user is told when it is ready.
 *  - Box off and Gemini's prepaid credits used up (HTTP 402, or known so from service-alerts.ts): the
 *    song waits the same way, and is made by whichever comes back first, the box or the credits.
 */
import type { GpuWatch } from './gpu-watch.ts';
import { isOutOfCredits } from './lyria.ts';
import type { GenerateOptions, GeneratedSong, GenerationProgress, MusicProvider } from './provider.ts';
import type { Song } from '../shared.ts';
import type { AudioShifter } from './variants.ts';

/** How often a waiting own-voice song asks whether the box is back. */
const WAIT_POLL_MS = 30_000;
/** An own-voice song gives up after waiting this long for the box. */
const MAX_WAIT_MS = 12 * 60 * 60_000;
/** The box answered, but could not run its model: nothing to do with the song. */
const BOX_BROKEN = /out of memory|CUDA error|error initializing model/i;
export const GPU_WAIT_GAVE_UP = 'The studio stayed closed too long to sing this in your voice. Please try again later.';
export const STUDIO_WAIT_GAVE_UP = 'The studio stayed closed too long to make this song. Please try again later.';

export interface RoutedOptions {
  pollMs?: number;
  maxWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
  /** False while the fallback is known to be unusable (Gemini credits used up): songs then wait. */
  fallbackReady?: () => boolean;
  /** Told when the fallback refused for want of credits. */
  onFallbackOut?: (err: unknown) => void;
}

export class RoutedMusicProvider implements MusicProvider {
  readonly name: string;

  constructor(
    private gpu: MusicProvider,
    private fallback: MusicProvider,
    private watch: Pick<GpuWatch, 'isOn' | 'forget'>,
    private opts: RoutedOptions = {},
  ) {
    this.name = `${gpu.name}, else ${fallback.name}`;
  }

  private log(message: string) {
    (this.opts.log ?? console.log)(message);
  }

  async generate(song: Song, onProgress: (p: GenerationProgress) => void | Promise<void>, opts: GenerateOptions = {}): Promise<GeneratedSong> {
    const ownVoice = Boolean(opts.voiceReferenceUrl);
    if (await this.watch.isOn()) {
      try {
        return await this.gpu.generate(song, onProgress, opts);
      } catch (err) {
        // Only a box that stopped answering or can't run its model hands the song over; any other failure is the song's own.
        this.watch.forget();
        const broken = BOX_BROKEN.test(err instanceof Error ? err.message : String(err));
        if (ownVoice || (!broken && (await this.watch.isOn()))) throw err;
        this.log(`[music] ${song.id}: the GPU box ${broken ? "can't run its model" : 'went off while making it'} (${err instanceof Error ? err.message : err}); making it with ${this.fallback.name}`);
        return this.withFallback(song, onProgress, opts);
      }
    }
    if (!ownVoice) {
      this.log(`[music] ${song.id}: the GPU box is off; making it with ${this.fallback.name}`);
      return this.withFallback(song, onProgress, opts);
    }
    this.log(`[music] ${song.id}: own voice needs the GPU box, which is off; waiting for it`);
    await this.waitFor(onProgress, false);
    return this.gpu.generate(song, onProgress, opts);
  }

  /** The fallback, unless it is out of credits: then the song waits for the box or the credits. */
  private async withFallback(song: Song, onProgress: (p: GenerationProgress) => void | Promise<void>, opts: GenerateOptions): Promise<GeneratedSong> {
    const started = Date.now();
    for (;;) {
      if (this.opts.fallbackReady?.() !== false) {
        try {
          return await this.fallback.generate(song, onProgress, opts);
        } catch (err) {
          if (!isOutOfCredits(err)) throw err;
          this.opts.onFallbackOut?.(err);
        }
      }
      this.log(`[music] ${song.id}: the GPU box is off and ${this.fallback.name} is out of credits; waiting for either`);
      if ((await this.waitFor(onProgress, true, started)) === 'gpu') return this.gpu.generate(song, onProgress, opts);
    }
  }

  /** Waits until the box answers, or (when `orFallback`) the fallback is ready again; gives up `maxWaitMs` after `started`. */
  private async waitFor(
    onProgress: (p: GenerationProgress) => void | Promise<void>,
    orFallback: boolean,
    started = Date.now(),
  ): Promise<'gpu' | 'fallback'> {
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    for (;;) {
      await onProgress({ step: 'waiting_for_gpu', progress: 1 });
      await sleep(this.opts.pollMs ?? WAIT_POLL_MS);
      if (await this.watch.isOn()) return 'gpu';
      if (orFallback && this.opts.fallbackReady?.() !== false) return 'fallback';
      if (Date.now() - started > (this.opts.maxWaitMs ?? MAX_WAIT_MS)) throw new Error(orFallback ? STUDIO_WAIT_GAVE_UP : GPU_WAIT_GAVE_UP);
    }
  }
}

/**
 * Key / tempo renders (stem-split POST /shift) on the GPU box while it is on, else on the API
 * server's CPU splitter (Rubber Band runs on the CPU either way). A render the box drops is done here.
 */
export function routedShifter(gpu: AudioShifter, local: AudioShifter, watch: Pick<GpuWatch, 'isOn' | 'forget'>): AudioShifter {
  return {
    async shift(audio, semitones, tempo) {
      if (!(await watch.isOn())) return local.shift(audio, semitones, tempo);
      try {
        return await gpu.shift(audio, semitones, tempo);
      } catch (err) {
        watch.forget();
        if (await watch.isOn()) throw err;
        return local.shift(audio, semitones, tempo);
      }
    },
  };
}
