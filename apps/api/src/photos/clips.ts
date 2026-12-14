/**
 * AI video clips that bring a picture to life, for a video with motion 'animate' (videos.ts). A video model
 * gets the picture as its first frame and a prompt from its description, and returns a short 9:16 MP4
 * (its own sound is dropped); videos.ts plays it back and forth under the picture's part of the song, with the song's music.
 *
 * Two models, tried in the order VIDEO_CLIP_MODELS gives (default `omni,veo`), each only when set up:
 * - `omni`: Gemini Omni Flash on the Gemini API (GEMINI_API_KEY), 3–15 s, 360p by default (about $0.023 a
 *   second of video at 360p, Dec 2026).
 * - `veo`: Veo 3.1 on Google Cloud (VEO_PROJECT and a service-account key in GOOGLE_APPLICATION_CREDENTIALS),
 *   4/6/8 s at 720p or 1080p (its lowest is 720p).
 * A model that refuses the key (401/403/404) rests for a while and the next one is asked.
 */
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** One clip: the picture it starts from, what it shows, and roughly how long it should be. */
export interface ClipRequest {
  image: Uint8Array;
  mimeType: string;
  /** What the picture shows (the photo's description); may be empty. */
  description: string;
  seconds: number;
}

/** Makes one clip: MP4 bytes, or throws. */
export interface ClipMaker {
  name: string;
  make(req: ClipRequest): Promise<Uint8Array>;
}

/** The model can't be used with these credentials (no access, wrong model): it rests and the next one is asked. */
export class ClipModelUnavailable extends Error {}

/** How long a model that refused the credentials is left alone. */
const REST_MS = 30 * 60_000;
/** One clip takes a minute or two; this is when to give up on it. */
const CLIP_TIMEOUT_MS = 6 * 60_000;

/** The prompt for a clip of a picture: its content, gentle motion, and what never to add. */
export function clipPrompt(description: string, seconds: number): string {
  const what = description.trim().replace(/\s+/g, ' ').slice(0, 400);
  return [
    `Bring this picture to life as one continuous ${seconds}-second shot.`,
    what ? `It shows: ${what}.` : '',
    "Keep the picture's look, colours and framing. Slow, gentle cinematic camera drift and soft natural motion in the scene",
    '(light, wind, water, clouds, leaves, petals), calm and dreamy, no cuts, no sudden changes.',
    'No text, letters, captions, logos or watermarks. Add no new people; any figures stay small, still or seen from behind.',
    'Quiet ambient sound only: no speech, no singing, no music.',
  ]
    .filter(Boolean)
    .join(' ');
}

const unavailable = (status: number, detail: string) => status === 401 || status === 403 || status === 404 || /model_not_found|PERMISSION_DENIED|API_KEY_INVALID/.test(detail);

/** The first video in an answer, wherever the API put it: inline base64, or a URI to fetch. */
export function findVideo(body: unknown): { data?: string; uri?: string } | undefined {
  const seen = new Set<unknown>();
  const walk = (v: unknown): { data?: string; uri?: string } | undefined => {
    if (!v || typeof v !== 'object' || seen.has(v)) return undefined;
    seen.add(v);
    if (Array.isArray(v)) {
      for (const x of v) {
        const found = walk(x);
        if (found) return found;
      }
      return undefined;
    }
    const o = v as Record<string, unknown>;
    const mime = String(o.mime_type ?? o.mimeType ?? '');
    const isVideo = o.type === 'video' || mime.startsWith('video/');
    if (isVideo && typeof o.data === 'string' && o.data) return { data: o.data };
    if (isVideo && typeof o.bytesBase64Encoded === 'string' && o.bytesBase64Encoded) return { data: o.bytesBase64Encoded };
    if (isVideo && typeof o.uri === 'string' && o.uri) return { uri: o.uri };
    for (const x of Object.values(o)) {
      const found = walk(x);
      if (found) return found;
    }
    return undefined;
  };
  return walk(body);
}

// ---------------- Gemini Omni Flash (Gemini API) ----------------

export interface OmniOptions {
  apiKey: string;
  /** OMNI_MODEL; default gemini-omni-1.2-flash. */
  model?: string;
  /** OMNI_RESOLUTION: 360p (default), 720p, 1080p. */
  resolution?: string;
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
}

export function omniClips(opts: OmniOptions): ClipMaker {
  const model = opts.model || 'gemini-omni-1.2-flash';
  const resolution = opts.resolution || '360p';
  const baseUrl = (opts.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
  const doFetch = opts.fetch ?? globalThis.fetch;
  return {
    name: `omni (${model}, ${resolution})`,
    async make(req) {
      const seconds = Math.min(15, Math.max(3, Math.round(req.seconds)));
      const res = await doFetch(`${baseUrl}/interactions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey },
        body: JSON.stringify({
          model,
          input: [
            { type: 'image', data: Buffer.from(req.image).toString('base64'), mime_type: req.mimeType },
            { type: 'text', text: clipPrompt(req.description, seconds) },
          ],
          response_format: { type: 'video', aspect_ratio: '9:16', duration: `${seconds}s`, resolution },
          store: false,
          background: false,
          stream: false,
        }),
        signal: AbortSignal.timeout(CLIP_TIMEOUT_MS),
      });
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 400);
        const message = `Omni ${res.status} (${model}): ${detail}`;
        throw unavailable(res.status, detail) ? new ClipModelUnavailable(message) : new Error(message);
      }
      const video = findVideo(await res.json());
      if (video?.data) return new Uint8Array(Buffer.from(video.data, 'base64'));
      if (video?.uri) {
        const file = await doFetch(video.uri, { headers: { 'x-goog-api-key': opts.apiKey }, signal: AbortSignal.timeout(CLIP_TIMEOUT_MS) });
        if (!file.ok) throw new Error(`Omni: the clip could not be downloaded (${file.status})`);
        return new Uint8Array(await file.arrayBuffer());
      }
      throw new Error('Omni: no video in the answer');
    },
  };
}

// ---------------- Veo 3.1 (Google Cloud) ----------------

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url');

/** An OAuth access token from a service-account key, kept until shortly before it expires. */
export function serviceAccountToken(account: ServiceAccount, doFetch: typeof globalThis.fetch = globalThis.fetch): () => Promise<string> {
  let token: { value: string; until: number } | undefined;
  return async () => {
    if (token && Date.now() < token.until) return token.value;
    const tokenUri = account.token_uri || 'https://oauth2.googleapis.com/token';
    const now = Math.floor(Date.now() / 1000);
    const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = b64url(JSON.stringify({ iss: account.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: tokenUri, iat: now, exp: now + 3600 }));
    const signature = createSign('RSA-SHA256').update(`${head}.${claims}`).sign(account.private_key).toString('base64url');
    const res = await doFetch(tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${signature}` }),
    });
    if (!res.ok) throw new ClipModelUnavailable(`Veo: Google sign-in failed (${res.status}): ${(await res.text().catch(() => '')).slice(0, 200)}`);
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new ClipModelUnavailable('Veo: Google sign-in gave no token');
    token = { value: body.access_token, until: Date.now() + ((body.expires_in ?? 3600) - 120) * 1000 };
    return token.value;
  };
}

export interface VeoOptions {
  project: string;
  /** VEO_LOCATION; default us-central1 (the only region Veo 3.1 runs in). */
  location?: string;
  /** VEO_MODEL; default veo-3.1-generate-001. */
  model?: string;
  /** VEO_RESOLUTION: 720p (default; Veo's lowest) or 1080p. */
  resolution?: string;
  token: () => Promise<string>;
  fetch?: typeof globalThis.fetch;
  /** Between checks on the clip; default 5 s. */
  pollMs?: number;
}

export function veoClips(opts: VeoOptions): ClipMaker {
  const location = opts.location || 'us-central1';
  const model = opts.model || 'veo-3.1-generate-001';
  const resolution = opts.resolution || '720p';
  const doFetch = opts.fetch ?? globalThis.fetch;
  const base = `https://${location}-aiplatform.googleapis.com/v1/projects/${opts.project}/locations/${location}/publishers/google/models/${model}`;
  const call = async (path: string, body: unknown) => {
    const res = await doFetch(`${base}:${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${await opts.token()}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 400);
      const message = `Veo ${res.status} (${model}): ${detail}`;
      throw unavailable(res.status, detail) ? new ClipModelUnavailable(message) : new Error(message);
    }
    return res.json() as Promise<Record<string, unknown>>;
  };
  return {
    name: `veo (${model}, ${resolution})`,
    async make(req) {
      // Veo makes 4, 6 or 8 seconds.
      const seconds = req.seconds <= 4 ? 4 : req.seconds <= 6 ? 6 : 8;
      const started = await call('predictLongRunning', {
        instances: [{ prompt: clipPrompt(req.description, seconds), image: { bytesBase64Encoded: Buffer.from(req.image).toString('base64'), mimeType: req.mimeType } }],
        parameters: { aspectRatio: '9:16', durationSeconds: seconds, resolution, sampleCount: 1, generateAudio: false, personGeneration: 'allow_adult' },
      });
      const operationName = started.name;
      if (typeof operationName !== 'string') throw new Error('Veo: no operation in the answer');
      const giveUp = Date.now() + CLIP_TIMEOUT_MS;
      while (Date.now() < giveUp) {
        await new Promise((r) => setTimeout(r, opts.pollMs ?? 5000));
        const op = await call('fetchPredictOperation', { operationName });
        if (!op.done) continue;
        if (op.error) throw new Error(`Veo: ${JSON.stringify(op.error).slice(0, 300)}`);
        const video = findVideo(op.response);
        if (video?.data) return new Uint8Array(Buffer.from(video.data, 'base64'));
        throw new Error('Veo: no video bytes in the answer (was it filtered?)');
      }
      throw new Error('Veo: the clip took too long');
    },
  };
}

// ---------------- the chain ----------------

/** Asks each model in turn; one that refused the credentials is skipped for REST_MS. */
export function clipChain(makers: ClipMaker[]): ClipMaker | undefined {
  if (!makers.length) return undefined;
  const restsUntil = new Map<string, number>();
  return {
    name: makers.map((m) => m.name).join(' → '),
    async make(req) {
      let last: unknown = new Error('No video model is free just now.');
      for (const m of makers) {
        if (Date.now() < (restsUntil.get(m.name) ?? 0)) continue;
        try {
          return await m.make(req);
        } catch (err) {
          last = err;
          console.warn(`[clips] ${m.name} failed: ${err instanceof Error ? err.message : err}`);
          if (err instanceof ClipModelUnavailable) restsUntil.set(m.name, Date.now() + REST_MS);
        }
      }
      throw last;
    },
  };
}

/** The clip models this server has, from its env; undefined when none is set up (or VIDEO_CLIP_MODELS=off). */
export function clipMakerFromEnv(env: NodeJS.ProcessEnv = process.env): ClipMaker | undefined {
  const order = (env.VIDEO_CLIP_MODELS ?? 'omni,veo')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const makers: ClipMaker[] = [];
  for (const name of order) {
    if (name === 'omni' && env.GEMINI_API_KEY?.trim()) {
      makers.push(omniClips({ apiKey: env.GEMINI_API_KEY.trim(), model: env.OMNI_MODEL?.trim(), resolution: env.OMNI_RESOLUTION?.trim() }));
    } else if (name === 'veo' && env.VEO_PROJECT?.trim() && env.GOOGLE_APPLICATION_CREDENTIALS?.trim()) {
      try {
        const account = JSON.parse(readFileSync(env.GOOGLE_APPLICATION_CREDENTIALS.trim(), 'utf8')) as ServiceAccount;
        if (!account.client_email || !account.private_key) throw new Error('not a service-account key');
        makers.push(
          veoClips({
            project: env.VEO_PROJECT.trim(),
            location: env.VEO_LOCATION?.trim(),
            model: env.VEO_MODEL?.trim(),
            resolution: env.VEO_RESOLUTION?.trim(),
            token: serviceAccountToken(account),
          }),
        );
      } catch (err) {
        console.warn(`[clips] Veo is off: GOOGLE_APPLICATION_CREDENTIALS could not be read (${err instanceof Error ? err.message : err}).`);
      }
    }
  }
  return clipChain(makers);
}
