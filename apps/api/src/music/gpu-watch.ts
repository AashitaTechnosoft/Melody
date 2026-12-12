/**
 * Whether the GPU box (desktop-4t1mn6e: ACE-Step and the stem splitter) is on, known within a second.
 *
 * Both services are asked GET /health at once with a one-second limit: the box counts as on only
 * when both answer 2xx. A box that is switched off does not answer at all (Tailscale drops the
 * packets), so the limit is what makes the answer quick. ACE-Step answers /health while it renders
 * (the render runs on its executor, not on the event loop), so a busy box still counts as on.
 *
 * An answer is kept for a few seconds so a burst of requests asks once; a box that answers again
 * after being off (or stops answering) is logged once per change.
 */
type Fetch = typeof fetch;

export interface GpuWatchOptions {
  /** The services that must answer, e.g. ACESTEP_URL and STEM_SPLIT_URL. */
  urls: string[];
  /** Bearer key per URL, when that service has one. */
  apiKeys?: (string | undefined)[];
  fetch?: Fetch;
  /** How long one /health may take before the box counts as off. */
  timeoutMs?: number;
  /** How long an answer is reused. */
  cacheMs?: number;
  now?: () => number;
  log?: (message: string) => void;
}

export const GPU_CHECK_MS = 1000;
const CACHE_MS = 5000;

export class GpuWatch {
  private urls: string[];
  private fetch: Fetch;
  private last?: { at: number; on: boolean };
  private pending?: Promise<boolean>;

  constructor(private opts: GpuWatchOptions) {
    this.urls = opts.urls.map((u) => u.replace(/\/+$/, ''));
    this.fetch = opts.fetch ?? globalThis.fetch;
  }

  private now() {
    return this.opts.now?.() ?? Date.now();
  }

  /** True when every service answered /health in time: at most ~1 s, or nothing when asked just before. */
  async isOn(): Promise<boolean> {
    const last = this.last;
    if (last && this.now() - last.at < (this.opts.cacheMs ?? CACHE_MS)) return last.on;
    // Requests at the same moment share one check.
    this.pending ??= this.check().finally(() => (this.pending = undefined));
    return this.pending;
  }

  /** Forgets the last answer, e.g. after a GPU request failed, so the next isOn() asks again. */
  forget() {
    this.last = undefined;
  }

  private async check(): Promise<boolean> {
    const started = this.now();
    const answers = await Promise.all(this.urls.map((url, i) => this.healthy(url, this.opts.apiKeys?.[i])));
    const on = answers.every(Boolean);
    if (this.last?.on !== on) {
      const why = on ? '' : ` (${this.urls.filter((_, i) => !answers[i]).join(', ')} did not answer)`;
      (this.opts.log ?? console.log)(`[gpu] the GPU box is ${on ? 'on' : 'off'}${why}; checked in ${this.now() - started} ms`);
    }
    this.last = { at: this.now(), on };
    return on;
  }

  private async healthy(url: string, apiKey?: string): Promise<boolean> {
    try {
      const res = await this.fetch(`${url}/health`, {
        headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? GPU_CHECK_MS),
      });
      await res.body?.cancel().catch(() => {});
      return res.ok;
    } catch {
      return false;
    }
  }
}
