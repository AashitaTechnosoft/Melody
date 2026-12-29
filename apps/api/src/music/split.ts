/**
 * Client for the SongMate stem-split service (apps/stem-split/server.py): Demucs on the GPU box
 * splits an ACE-Step mix into backing + vocals and returns MP3s, the vocal optionally gated per
 * duet part. The service reads the mix from ACE-Step itself, so only the small MP3s cross the network.
 */
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { PartGates } from '../duet.ts';

type Fetch = typeof fetch;

/**
 * `fetch` for an answer that comes only when the work is done. Node's own fetch gives up when no answer
 * has begun after 300 s, and a split on a CPU, or one queued behind others, can take longer. Here only
 * the request's `signal` limits the wait. Fails as `fetch` does, so a dropped connection is still retried.
 */
export async function patientFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const req = new Request(input, init);
  const body = req.body ? Buffer.from(await req.arrayBuffer()) : undefined;
  const headers: Record<string, string> = Object.fromEntries(req.headers);
  if (body) headers['content-length'] = String(body.length);
  const send = req.url.startsWith('https:') ? httpsRequest : httpRequest;
  const signal = init?.signal ?? undefined;
  return new Promise((resolve, reject) => {
    const failed = (cause: unknown) => reject(signal?.aborted ? signal.reason : new TypeError('fetch failed', { cause }));
    const out = send(req.url, { method: req.method, headers, signal }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('error', failed);
      res.on('close', () => res.complete || failed(new Error('The connection closed before the whole answer came.')));
      res.on('end', () => {
        const status = res.statusCode ?? 502;
        const answered = Object.entries(res.headersDistinct).flatMap(([name, values]) => (values ?? []).map((v): [string, string] => [name, v]));
        resolve(new Response([204, 205, 304].includes(status) ? null : (Buffer.concat(chunks) as Uint8Array<ArrayBuffer>), { status, headers: answered }));
      });
    });
    out.on('error', failed);
    out.end(body);
  });
}

/** A 4-minute stem takes ~20 s with Rubber Band's fast engine; leave room for queueing. */
const SHIFT_TIMEOUT_MS = 180_000;

export type SplitTrack = 'full' | 'instrumental' | 'vocals' | 'male' | 'female' | 'drums' | 'bass' | 'other';

export interface SplitResult {
  id: string;
  sampleRate: number;
  durationMs: number;
  /** Server-relative URLs ("/stems/<id>/<track>.mp3"); male/female only when gates were sent. */
  tracks: Partial<Record<SplitTrack, string>>;
}

/** Vocal pitch from POST /split-audio?f0=1: one value every `hopMs`, null where unvoiced. */
export interface VocalF0 {
  hopMs: number;
  hz: (number | null)[];
}

export interface SplitAudioResult extends SplitResult {
  /** Present when asked for with f0=1. */
  f0?: VocalF0;
}

export interface ConvertResult {
  id: string;
  /** Server-relative MP3 URLs: the converted vocals, and when `stemId` had an instrumental, the mix. */
  tracks: { vocals: string; full?: string };
  convertMs: number;
}

/** Split / gate can queue behind other GPU work; a 5-minute song takes ~30 s on the GPU. */
const SPLIT_TIMEOUT_MS = 600_000;
/** A sent-up recording can also be split on a CPU (local testing), which takes longer than the song itself. */
const SPLIT_AUDIO_TIMEOUT_MS = 1_800_000;
/** A stem MP3 is a few MB; over Tailscale that is seconds, so a minute means the link is gone. */
const DOWNLOAD_TIMEOUT_MS = 60_000;
/** A YouTube download on the GPU box. */
const YOUTUBE_TIMEOUT_MS = 360_000;

/**
 * True when the connection dropped before an answer came ("fetch failed", or the body cut off).
 * HTTP errors are answers and timeouts are not drops: neither is retried.
 */
export function isDroppedConnection(err: unknown): boolean {
  return err instanceof TypeError && /fetch failed|network|socket|ECONNRESET|terminated/i.test(err.message);
}

export interface StemSplitClientOptions {
  baseUrl: string;
  apiKey?: string;
  fetch?: Fetch;
  /** Wait before the one retry after a dropped connection (tests pass 0). */
  retryDelayMs?: number;
}

export class StemSplitClient {
  readonly baseUrl: string;
  private fetch: Fetch;
  /** For the calls that may answer only after more than 300 s. */
  private slowFetch: Fetch;

  constructor(private opts: StemSplitClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.fetch = opts.fetch ?? globalThis.fetch;
    this.slowFetch = opts.fetch ?? patientFetch;
    this.retryDelayMs = opts.retryDelayMs ?? 3000;
  }

  private retryDelayMs: number;

  /**
   * Runs `attempt` and, when the GPU box's connection drops, once more after a short wait. Only
   * for requests that are safe to repeat (split, gate, download). With `timeouts`, a timeout is
   * retried too: only for short requests, where it means the link went quiet.
   */
  private async once<T>(what: string, attempt: () => Promise<T>, timeouts = false): Promise<T> {
    try {
      return await attempt();
    } catch (err) {
      if (!isDroppedConnection(err) && !(timeouts && err instanceof Error && err.name === 'TimeoutError')) throw err;
      console.warn(`[stem-split] ${what}: ${err instanceof Error ? err.message : err}; trying once more`);
      await new Promise((r) => setTimeout(r, this.retryDelayMs));
      return attempt();
    }
  }

  private headers(json: boolean): Record<string, string> {
    const h: Record<string, string> = {};
    if (json) h['content-type'] = 'application/json';
    if (this.opts.apiKey) h.authorization = `Bearer ${this.opts.apiKey}`;
    return h;
  }

  /** Splits the ACE-Step output at `acestepPath` (the `path` of its /v1/audio URL). */
  async split(acestepPath: string, gates?: Pick<PartGates, 'male' | 'female'>): Promise<SplitResult> {
    const strip = (gs: PartGates['male']) => gs.map(({ startMs, endMs, fadeInMs, fadeOutMs }) => ({ startMs, endMs, fadeInMs, fadeOutMs }));
    const { res, text } = await this.once('split', async () => {
      const res = await this.slowFetch(`${this.baseUrl}/split`, {
        method: 'POST',
        headers: this.headers(true),
        body: JSON.stringify({ acestep_path: acestepPath, gates: gates ? { male: strip(gates.male), female: strip(gates.female) } : null }),
        signal: AbortSignal.timeout(SPLIT_TIMEOUT_MS),
      });
      return { res, text: await res.text() };
    });
    let body: (Partial<SplitResult> & { error?: string }) | undefined;
    try {
      body = JSON.parse(text);
    } catch {
      // reported below
    }
    if (!res.ok || !body?.id || !body.tracks) throw new Error(`Stem split failed (HTTP ${res.status}): ${body?.error ?? text.slice(0, 200)}`);
    return body as SplitResult;
  }

  /**
   * Transposes `audio` (an MP3 or WAV track) by `semitones` and plays it at `tempo` × speed with
   * the pitch kept (Rubber Band on the service), returning MP3 bytes.
   */
  async shift(audio: Uint8Array, semitones: number, tempo: number): Promise<Uint8Array> {
    const q = new URLSearchParams({ semitones: String(semitones), tempo: String(tempo) });
    const res = await this.fetch(`${this.baseUrl}/shift?${q}`, {
      method: 'POST',
      headers: { ...this.headers(false), 'content-type': 'application/octet-stream' },
      body: audio as Uint8Array<ArrayBuffer>,
      signal: AbortSignal.timeout(SHIFT_TIMEOUT_MS),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let error: string | undefined;
      try {
        error = JSON.parse(text)?.error;
      } catch {
        // reported below
      }
      throw new Error(`Stem shift failed (HTTP ${res.status}): ${error ?? text.slice(0, 200)}`);
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!bytes.length) throw new Error('Stem shift returned no audio.');
    return bytes;
  }

  private async json<T>(res: Response, what: string, ok: (b: T) => boolean): Promise<T> {
    const text = await res.text();
    let body: (T & { error?: string }) | undefined;
    try {
      body = JSON.parse(text);
    } catch {
      // reported below
    }
    if (!res.ok || !body || !ok(body)) throw new Error(`${what} failed (HTTP ${res.status}): ${body?.error ?? text.slice(0, 200)}`);
    return body;
  }

  /**
   * Splits uploaded audio (WAV or FLAC made by ffmpeg on this machine; the GPU box has no ffmpeg)
   * into full / instrumental / vocals. With `f0`, also returns the vocal pitch track; with `four`,
   * also drums, bass and other.
   * The vocals stay cached on the service under the returned id for gate() and convert().
   */
  async splitAudio(audio: Uint8Array, contentType: 'audio/wav' | 'audio/flac', opts: { f0?: boolean; four?: boolean } = {}): Promise<SplitAudioResult> {
    const q = [opts.f0 && 'f0=1', opts.four && 'four=1'].filter(Boolean).join('&');
    const res = await this.slowFetch(`${this.baseUrl}/split-audio${q ? `?${q}` : ''}`, {
      method: 'POST',
      headers: { ...this.headers(false), 'content-type': contentType },
      body: audio as Uint8Array<ArrayBuffer>,
      signal: AbortSignal.timeout(SPLIT_AUDIO_TIMEOUT_MS),
    });
    return this.json<SplitAudioResult>(res, 'Stem split', (b) => !!b.id && !!b.tracks);
  }

  /** True when the service can also split drums, bass and other (`four`). */
  async canSplitFour(): Promise<boolean> {
    try {
      const res = await this.fetch(`${this.baseUrl}/health`, { signal: AbortSignal.timeout(5000) });
      return ((await res.json()) as { four?: boolean }).four === true;
    } catch {
      return false;
    }
  }

  /** Gates the cached vocals of split `id` per duet part, returning male / female vocal tracks. */
  async gate(id: string, gates: Pick<PartGates, 'male' | 'female'>): Promise<{ tracks: { male: string; female: string } }> {
    const strip = (gs: PartGates['male']) => gs.map(({ startMs, endMs, fadeInMs, fadeOutMs }) => ({ startMs, endMs, fadeInMs, fadeOutMs }));
    const res = await this.once('gate', async () => {
      const r = await this.slowFetch(`${this.baseUrl}/gate/${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: this.headers(true),
        body: JSON.stringify({ male: strip(gates.male), female: strip(gates.female) }),
        signal: AbortSignal.timeout(SPLIT_TIMEOUT_MS),
      });
      // Read the body inside the retry: a drop mid-body fails here too.
      return new Response(await r.text(), { status: r.status, headers: r.headers });
    });
    return this.json<{ tracks: { male: string; female: string } }>(res, 'Stem gate', (b) => !!b.tracks?.male && !!b.tracks?.female);
  }

  /**
   * Converts the cached vocals of split `stemId` (from split() or splitAudio()) to the voice in
   * `reference` (a WAV of the user, 5–30 s) with Seed-VC, and remixes them with the instrumental.
   * `semitones` shifts the reference voice's pitch to fit (0 = automatic).
   */
  async convert(stemId: string, reference: Uint8Array, opts: { semitones?: number } = {}): Promise<ConvertResult> {
    const form = new FormData();
    form.set('stemId', stemId);
    form.set('semitones', String(opts.semitones ?? 0));
    form.set('reference', new Blob([reference as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }), 'reference.wav');
    const res = await this.slowFetch(`${this.baseUrl}/convert`, {
      method: 'POST',
      headers: this.headers(false),
      body: form,
      signal: AbortSignal.timeout(SPLIT_TIMEOUT_MS),
    });
    return this.json<ConvertResult>(res, 'Voice conversion', (b) => !!b.id && !!b.tracks?.vocals);
  }

  /**
   * yt-dlp's metadata for a YouTube video, looked up on the GPU box (YouTube blocks the API
   * server's address). Errors carry the service's message; 404 means the video is gone or private.
   */
  async youtubeInfo(videoId: string): Promise<Record<string, unknown>> {
    const res = await this.fetch(`${this.baseUrl}/youtube/${encodeURIComponent(videoId)}/info`, {
      headers: this.headers(false),
      signal: AbortSignal.timeout(90_000),
    });
    return this.json<Record<string, unknown>>(res, 'YouTube lookup', (b) => typeof b === 'object' && b !== null);
  }

  /** The video's best audio stream, downloaded on the GPU box, as it came (m4a, webm, ...). */
  async youtubeAudio(videoId: string): Promise<{ bytes: Uint8Array; ext: string }> {
    const res = await this.slowFetch(`${this.baseUrl}/youtube/${encodeURIComponent(videoId)}/audio`, {
      headers: this.headers(false),
      // A little over the GPU box's own yt-dlp limit (YTDLP_TIMEOUT_S, 300 s), so another source can take over.
      signal: AbortSignal.timeout(YOUTUBE_TIMEOUT_MS),
    });
    if (!res.ok) await this.json(res, 'YouTube download', () => false);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!bytes.length) throw new Error('YouTube download returned no audio.');
    const ext = (res.headers.get('x-audio-ext') ?? '').toLowerCase();
    return { bytes, ext: /^[a-z0-9]{1,5}$/.test(ext) ? ext : 'audio' };
  }

  /** Downloads a track URL from split(). Only URLs on this service are fetched. */
  async download(track: string): Promise<Uint8Array> {
    const url = new URL(track, `${this.baseUrl}/`);
    if (url.origin !== new URL(this.baseUrl).origin) throw new Error(`Stem split returned a file on another host: ${url.origin}`);
    return this.once('download', async () => {
      const res = await this.fetch(url, { headers: this.headers(false), signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`Stem download failed (HTTP ${res.status}).`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (!bytes.length) throw new Error('Stem download was empty.');
      return bytes;
    }, true);
  }
}
