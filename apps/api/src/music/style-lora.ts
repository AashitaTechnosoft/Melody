/**
 * Style LoRAs: one LoRA per family of genres, so a song sounds like its genre (ACESTEP_STYLE_LORAS).
 *
 * How the ACE-Step 1.5 API server handles LoRAs (verified against ACE-Step-1.5 @ ca1e85f):
 *  - A LoRA is not chosen per request: /release_task has no LoRA field. It is loaded into the one
 *    shared DiT for every job by POST /v1/lora/load { lora_path, adapter_name } (a PEFT directory
 *    with adapter_config.json, or a LoKr .safetensors, on the GPU box's own disk), strength by
 *    POST /v1/lora/scale { scale: 0..1, adapter_name }, removed by POST /v1/lora/unload, read by
 *    GET /v1/lora/status.
 *  - Loading while another adapter is loaded adds a second one and makes it the active one; there is
 *    no endpoint to pick between loaded adapters. So a switch is unload → load (→ scale).
 *  - Nothing on the server orders a switch against generation: the LoRA routes change the model at
 *    once, even while a job is being rendered in the worker thread, and a queued job is rendered with
 *    whatever is loaded when its turn comes.
 *
 * So this process orders them itself (StyleLoraSwitch): a render that needs another LoRA waits until
 * every render in flight has finished, then the LoRA is switched, then it is sent. Renders that need
 * the same LoRA go together. A LoRA that fails to load leaves the plain model: the song is still made.
 * This only orders the renders of this process; other clients of the same server (another API
 * server, `npm run samples`, the ACE-Step web UI) can still switch the LoRA under it.
 */
import { createHash } from 'node:crypto';
import type { Genre } from '../shared.ts';

export const STYLE_FAMILIES = ['rock', 'punjabi', 'romantic', 'dance', 'classical'] as const;
export type StyleFamily = (typeof STYLE_FAMILIES)[number];

/** Each genre's LoRA family. Genres not listed are made without a LoRA. */
export const GENRE_FAMILY: Partial<Record<Genre, StyleFamily>> = {
  rock: 'rock',
  sufiRock: 'rock',
  bhangra: 'punjabi',
  punjabiPop: 'punjabi',
  bollywoodRomantic: 'romantic',
  filmiGhazal: 'romantic',
  modernGhazal: 'romantic',
  acoustic: 'romantic',
  softRock: 'romantic',
  bollywood90s: 'romantic',
  pop: 'dance',
  dancePop: 'dance',
  edm: 'dance',
  house: 'dance',
  disco: 'dance',
  bollywoodDance: 'dance',
  hipHop: 'dance',
  ghazal: 'classical',
  sufiGhazal: 'classical',
  qawwali: 'classical',
  hindustani: 'classical',
  thumri: 'classical',
  bhajan: 'classical',
  indianFusion: 'classical',
};

export interface StyleLora {
  family: StyleFamily;
  /** Where the LoRA is on the GPU box (a PEFT folder with adapter_config.json, or a LoKr .safetensors). */
  path: string;
  /** 0..1, the server's /v1/lora/scale range. */
  scale: number;
  /** Adapter name on the server: the family and a hash of the path, so a new path is loaded anew. */
  adapter: string;
}

/** The families that have a trained LoRA. Empty: no LoRAs, renders go out as before. */
export type StyleLoras = Partial<Record<StyleFamily, StyleLora>>;

export function styleLora(family: StyleFamily, path: string, scale: number): StyleLora {
  return { family, path, scale, adapter: `${family}-${createHash('sha1').update(path).digest('hex').slice(0, 8)}` };
}

/** The LoRA a song of this genre is made with, if its family has one. */
export function styleLoraFor(loras: StyleLoras, genre: Genre | undefined): StyleLora | undefined {
  const family = genre ? GENRE_FAMILY[genre] : undefined;
  return family ? loras[family] : undefined;
}

/** GET /v1/lora/status `data`. `scales` holds every loaded adapter by the name it was loaded with. */
export interface LoraStatus {
  lora_loaded: boolean;
  use_lora: boolean;
  scales?: Record<string, number>;
  active_adapter?: string | null;
}

/** An ACE-Step API call: GET without a body, else POST of the JSON body; `data` back, throws on failure. */
export type LoraCall = <T>(path: string, body?: unknown) => Promise<T>;

/** A LoRA that failed to load is not tried again for this long; its songs are made without it. */
export const LORA_RETRY_MS = 5 * 60_000;

interface Waiter {
  key: string;
  lora?: StyleLora;
  go: () => void;
}

/** Orders renders around LoRA switches on one ACE-Step server (see the top of this file). */
export class StyleLoraSwitch {
  /** Renders waiting their turn, first come first served. */
  private queue: Waiter[] = [];
  /** Renders in flight, all of them wanting `current`. */
  private active = 0;
  private current = '';
  /** The switch for the renders in flight; they are sent once it is done. Never rejects. */
  private ready: Promise<void> = Promise.resolve();
  private failedAt = new Map<string, number>();

  constructor(
    private loras: StyleLoras,
    private call: LoraCall,
    private now: () => number = Date.now,
  ) {}

  /** Runs `render` (release → wait) with the LoRA of `genre` on the server, or none for genres without one. */
  async run<T>(genre: Genre | undefined, render: () => Promise<T>): Promise<T> {
    const lora = styleLoraFor(this.loras, genre);
    await this.enter(lora?.adapter ?? '', lora);
    try {
      await this.ready;
      return await render();
    } finally {
      this.leave();
    }
  }

  private enter(key: string, lora: StyleLora | undefined): Promise<void> {
    // Joins the renders in flight when they want the same LoRA and nobody is waiting for another.
    if (!this.queue.length && (this.active === 0 || this.current === key)) {
      this.admit(key, lora);
      return Promise.resolve();
    }
    return new Promise((go) => this.queue.push({ key, lora, go }));
  }

  private admit(key: string, lora: StyleLora | undefined) {
    if (this.active === 0) {
      this.current = key;
      this.ready = this.apply(lora);
    }
    this.active++;
  }

  private leave() {
    this.active--;
    if (this.active > 0 || !this.queue.length) return;
    // The next waiter and those right behind it that want the same LoRA go together.
    const key = this.queue[0].key;
    while (this.queue[0]?.key === key) {
      const w = this.queue.shift()!;
      this.admit(w.key, w.lora);
      w.go();
    }
  }

  /** Puts `lora` (or no LoRA) on the server. Any failure leaves the plain model, or whatever is there. */
  private async apply(lora: StyleLora | undefined): Promise<void> {
    const started = this.now();
    try {
      const status = await this.call<LoraStatus>('/v1/lora/status');
      if (lora ? isOn(status, lora) : !status.lora_loaded) return;
      const failed = lora ? this.failedAt.get(lora.adapter) : undefined;
      const skip = failed !== undefined && this.now() - failed < LORA_RETRY_MS;
      if (status.lora_loaded) await this.call('/v1/lora/unload', {});
      if (!lora || skip) return;
      try {
        await this.call('/v1/lora/load', { lora_path: lora.path, adapter_name: lora.adapter });
        if (lora.scale !== 1) await this.call('/v1/lora/scale', { scale: lora.scale, adapter_name: lora.adapter });
        this.failedAt.delete(lora.adapter);
        console.log(`[acestep] ${lora.family} style LoRA on (${lora.path}, scale ${lora.scale}) in ${((this.now() - started) / 1000).toFixed(1)} s`);
      } catch (err) {
        this.failedAt.set(lora.adapter, this.now());
        console.warn(`[acestep] the ${lora.family} style LoRA did not load; songs are made without it for ${LORA_RETRY_MS / 60_000} min:`, errText(err));
        await this.call('/v1/lora/unload', {}).catch((e) => console.warn('[acestep] and the LoRA could not be unloaded:', errText(e)));
      }
    } catch (err) {
      console.warn(`[acestep] could not ${lora ? `switch to the ${lora.family} style LoRA` : 'unload the style LoRA'}; the song is made with the model as it is:`, errText(err));
    }
  }
}

/** True when exactly `lora` is loaded, on, at its scale. */
function isOn(s: LoraStatus, lora: StyleLora): boolean {
  const names = Object.keys(s.scales ?? {});
  return s.lora_loaded && s.use_lora && names.length === 1 && names[0] === lora.adapter && Math.abs((s.scales?.[lora.adapter] ?? 1) - lora.scale) < 1e-3;
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
