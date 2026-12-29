import { onSilence } from "@/lib/audio/appSounds";
import type { PlayerOptions, SongPlayer, StemsStatus } from "@/lib/audio/synth";

/** The members of SongPlayer the studio uses, so a player without music can stand in for it. */
export type StudioPlayer = Pick<SongPlayer, "playing" | "positionMs" | "endMs" | "play" | "pause" | "seek" | "update" | "preload" | "dispose" | "setLines" | "hasStems" | "stemsStatus" | "recordingMix">;

/**
 * The studio's player while a song's karaoke is being made: no music, only the song's own clock, so the words
 * and the lane run and the singer can record. Of the player's options only the speed means anything.
 */
export class ClockPlayer implements StudioPlayer {
  playing = false;
  /** No music to put under the voice: a take now is the bare mic. */
  readonly recordingMix = () => null;
  readonly hasStems = false;
  readonly stemsStatus: StemsStatus = "none";
  private at = 0;
  /** When `at` was true, while playing. */
  private since = 0;
  private rangeEnd: number;
  private rate = 1;
  private unsilence: () => void;

  constructor(
    private durationMs: number,
    /** Something else silenced the app's sounds. */
    onSilenced: () => void,
  ) {
    this.rangeEnd = durationMs;
    this.unsilence = onSilence(() => {
      if (this.playing) onSilenced();
    });
  }

  get positionMs(): number {
    return this.playing ? Math.min(this.rangeEnd, this.at + (performance.now() - this.since) * this.rate) : this.at;
  }

  get endMs() {
    return this.rangeEnd;
  }

  private jump(ms: number) {
    this.at = ms;
    this.since = performance.now();
  }

  async play(fromMs: number, toMs = this.durationMs) {
    this.rangeEnd = toMs;
    this.jump(fromMs);
    this.playing = true;
  }

  pause() {
    this.at = this.positionMs;
    this.playing = false;
  }

  async seek(ms: number, toMs = this.durationMs) {
    this.rangeEnd = toMs;
    this.jump(ms);
  }

  async update(opts: Partial<PlayerOptions>) {
    if (opts.tempo === undefined) return;
    this.jump(this.positionMs);
    this.rate = opts.tempo;
  }

  preload() {}

  setLines() {}

  dispose() {
    this.playing = false;
    this.unsilence();
  }
}
