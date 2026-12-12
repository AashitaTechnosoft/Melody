/**
 * Picks where a song is made, every time, within about a second (gpu-watch.ts):
 *
 *  - GPU box on: ACE-Step with our style LoRAs (and own voice with Seed-VC), as before.
 *  - GPU box off: Lyria on the Gemini API, split on the API server's CPU (lyria.ts), so songs are
 *    made in under two minutes whether the box is on or not.
 *  - A GPU render that fails because the box went off midway is made again with Lyria.
 *  - Own voice needs Seed-VC on the GPU (on a CPU it takes ~19 minutes), so such a song waits for the
 *    box, as `waiting_for_gpu`, and is made as soon as it answers; the user is told when it is ready.
 */
import type { GpuWatch } from './gpu-watch.ts';
import type { GenerateOptions, GeneratedSong, GenerationProgress, MusicProvider } from './provider.ts';
import type { Song } from '../shared.ts';
import type { AudioShifter } from './variants.ts';

/** How often a waiting own-voice song asks whether the box is back. */
const WAIT_POLL_MS = 30_000;
/** An own-voice song gives up after waiting this long for the box. */
const MAX_WAIT_MS = 12 * 60 * 60_000;
export const GPU_WAIT_GAVE_UP = 'The studio stayed closed too long to sing this in your voice. Please try again later.';

export interface RoutedOptions {
  pollMs?: number;
  maxWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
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
        // Only a box that stopped answering hands the song over; any other failure is the song's own.
        this.watch.forget();
        if (ownVoice || (await this.watch.isOn())) throw err;
        this.log(`[music] ${song.id}: the GPU box went off while making it (${err instanceof Error ? err.message : err}); making it with ${this.fallback.name}`);
        return this.fallback.generate(song, onProgress, opts);
      }
    }
    if (!ownVoice) {
      this.log(`[music] ${song.id}: the GPU box is off; making it with ${this.fallback.name}`);
      return this.fallback.generate(song, onProgress, opts);
    }
    await this.waitForGpu(song, onProgress);
    return this.gpu.generate(song, onProgress, opts);
  }

  private async waitForGpu(song: Song, onProgress: (p: GenerationProgress) => void | Promise<void>) {
    this.log(`[music] ${song.id}: own voice needs the GPU box, which is off; waiting for it`);
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const started = Date.now();
    for (;;) {
      await onProgress({ step: 'waiting_for_gpu', progress: 1 });
      await sleep(this.opts.pollMs ?? WAIT_POLL_MS);
      if (await this.watch.isOn()) return;
      if (Date.now() - started > (this.opts.maxWaitMs ?? MAX_WAIT_MS)) throw new Error(GPU_WAIT_GAVE_UP);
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
