/**
 * Pictures made from a song's lyrics, for a video of a song made without photos (POST /api/songs/:id/pictures).
 *
 * The AI reads the lyrics and designs one scene per stretch of the song (AiService.designScenes): a caption,
 * a prompt for an image model, the colours of its sky and light, and a motif. With an image model on the
 * server (`Painter`, OpenAI's images API) each scene is painted from its prompt; without one, or when it
 * fails, the scene is drawn here from the AI's design (`drawScene`): a sky, a glow, the motif, soft lights.
 * Either way the pictures are saved as the person's photos and added to the song, so the video setup can
 * use them like any other photo.
 */
import { randomUUID } from 'node:crypto';
import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';
import type { AiService, SceneDesign } from '../ai/service.ts';
import type { Photo, PhotoRef, Song } from '../shared.ts';
import type { PutOptions } from '../storage/storage.ts';

/** The pictures are 9:16, like the video. */
export const PICTURE_W = 1080;
export const PICTURE_H = 1920;

/** Paints one picture from a prompt: JPEG bytes, or throws. */
export type Painter = (prompt: string) => Promise<Uint8Array>;

/** What every painted picture keeps to, whatever the scene. */
const PAINT_STYLE =
  'Vertical 9:16 picture, soft cinematic painterly illustration, rich light and colour, gentle film grain. ' +
  'No text, letters, logos or watermarks anywhere. No recognisable people: any figures are small, seen from behind or as silhouettes.';

export interface PictureDeps {
  ai: AiService;
  painter?: Painter;
  store: (key: string, bytes: Uint8Array, type: string, opts: PutOptions) => Promise<string>;
  savePhoto: (userId: string, photo: Photo) => Promise<void>;
}

export interface MadePictures {
  added: PhotoRef[];
  /** True when the image model painted every one of them. */
  painted: boolean;
}

/** After a painter fails this way (no access to the model, no key), it isn't asked again for a while. */
const PAINTER_REST_MS = 30 * 60_000;
let painterRestsUntil = 0;

/** `count` pictures for the song, saved as the person's photos, in the song's order. */
export async function makePictures(deps: PictureDeps, userId: string, song: Song, count: number): Promise<MadePictures> {
  const scenes = await deps.ai.designScenes({
    title: song.title,
    mood: song.mood,
    genre: song.genre,
    lines: song.lines.filter((l) => l.text.trim()).map((l) => ({ section: l.section, text: l.text })),
    count,
  });
  const paint = deps.painter && Date.now() >= painterRestsUntil ? deps.painter : undefined;
  let painted = !!paint;
  const pictures = await Promise.all(
    scenes.slice(0, count).map(async (scene, i) => {
      if (paint) {
        try {
          return await paint(`${scene.imagePrompt.trim()}\n\n${PAINT_STYLE}`);
        } catch (err) {
          console.warn(`[pictures] painting failed, drawing instead: ${err instanceof Error ? err.message : err}`);
          if (err instanceof PainterUnavailable) painterRestsUntil = Date.now() + PAINTER_REST_MS;
        }
      }
      painted = false;
      return drawScene(scene, `${song.id}:${i}:${Date.now()}`);
    }),
  );

  const added: PhotoRef[] = [];
  for (const [i, bytes] of pictures.entries()) {
    const id = randomUUID();
    const url = await deps.store(`photos/${id}.jpg`, bytes, 'image/jpeg', { userId });
    const photo: Photo = { id, url, width: PICTURE_W, height: PICTURE_H, description: scenes[i].caption.trim().slice(0, 300), createdAt: new Date().toISOString() };
    await deps.savePhoto(userId, photo);
    added.push({ id, url, width: PICTURE_W, height: PICTURE_H });
  }
  return { added, painted };
}

// ---------------- painting (OpenAI images) ----------------

/** The image model can't be used with this key (no access, wrong model): drawing takes over for a while. */
export class PainterUnavailable extends Error {}

export interface OpenAiPainterOptions {
  apiKey: string;
  /** OPENAI_IMAGE_MODEL; default gpt-image-1. */
  model?: string;
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
}

/** OpenAI's images API, portrait, as a JPEG. */
export function openAiPainter(opts: OpenAiPainterOptions): Painter {
  const model = opts.model || 'gpt-image-1';
  const baseUrl = (opts.baseUrl ?? 'https://api.openai.com/v1').replace(/\/$/, '');
  const doFetch = opts.fetch ?? globalThis.fetch;
  return async (prompt) => {
    const res = await doFetch(`${baseUrl}/images/generations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.apiKey}` },
      body: JSON.stringify({ model, prompt: prompt.slice(0, 3500), size: '1024x1536', quality: 'medium', output_format: 'jpeg', n: 1 }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      const message = `OpenAI images ${res.status} (${model}): ${detail}`;
      // 401/403/404: this key may not use the model; 400 with model_not_found says the same.
      throw res.status === 401 || res.status === 403 || res.status === 404 || detail.includes('model_not_found') ? new PainterUnavailable(message) : new Error(message);
    }
    const body = (await res.json()) as { data?: { b64_json?: string }[] };
    const b64 = body.data?.[0]?.b64_json;
    if (!b64) throw new Error('OpenAI images: no picture in the answer');
    return new Uint8Array(Buffer.from(b64, 'base64'));
  };
}

// ---------------- drawing (from the AI's design) ----------------

/** A small seeded random, so the same scene and seed draw the same picture. */
function random(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
  let a = (h << 13) | (h >>> 19);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HEX = /^#?([0-9a-f]{6})$/i;
/** A colour the AI gave, or `fallback` when it isn't a #rrggbb. */
const colour = (c: string | undefined, fallback: string) => {
  const m = c?.trim().match(HEX);
  return m ? `#${m[1].toLowerCase()}` : fallback;
};
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const rgba = (hex: string, a: number) => `rgba(${rgb(hex).join(',')},${a})`;
/** `hex` made darker (k < 1) or lighter (k > 1). */
const shade = (hex: string, k: number) =>
  `#${rgb(hex)
    .map((v) => Math.max(0, Math.min(255, Math.round(k > 1 ? v + (255 - v) * (k - 1) : v * k))).toString(16).padStart(2, '0'))
    .join('')}`;

/** The scene drawn from the AI's design: a 1080x1920 JPEG. */
export async function drawScene(scene: SceneDesign, seed: string): Promise<Uint8Array> {
  const rand = random(seed);
  const canvas = createCanvas(PICTURE_W, PICTURE_H);
  const ctx = canvas.getContext('2d');
  const W = PICTURE_W;
  const H = PICTURE_H;
  const night = scene.time === 'night';
  const [top, middle, bottom] = [colour(scene.sky[0], night ? '#0b1026' : '#f6b26b'), colour(scene.sky[1], night ? '#2a2f5a' : '#e06666'), colour(scene.sky[2], night ? '#5b3a6b' : '#674ea7')];
  const glow = colour(scene.glow, night ? '#f4e9c1' : '#ffd27f');
  const horizon = H * (0.56 + rand() * 0.1);

  // The sky.
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, top);
  sky.addColorStop(0.55, middle);
  sky.addColorStop(1, bottom);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // The light: a sun or moon low in the sky, and its haze.
  const gx = W * (0.3 + rand() * 0.4);
  const gy = horizon - H * (0.12 + rand() * 0.16);
  const haze = ctx.createRadialGradient(gx, gy, 0, gx, gy, W * 0.9);
  haze.addColorStop(0, rgba(glow, 0.55));
  haze.addColorStop(0.35, rgba(glow, 0.16));
  haze.addColorStop(1, rgba(glow, 0));
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, W, H);
  if (scene.motif !== 'rain' && scene.motif !== 'clouds') {
    const r = scene.motif === 'moon' || night ? 70 : 110;
    disc(ctx, gx, gy, r, glow, 0.95);
  }

  if (night || scene.motif === 'stars') stars(ctx, rand, horizon, night ? 160 : 60);
  if (scene.motif === 'clouds' || scene.motif === 'rain') clouds(ctx, rand, horizon, shade(middle, scene.motif === 'rain' ? 0.6 : 1.15));

  // The land: what the motif stands on, darker toward the front.
  const land = shade(bottom, night ? 0.35 : 0.45);
  switch (scene.motif) {
    case 'sea':
      sea(ctx, rand, horizon, glow, shade(middle, 0.5), gx);
      break;
    case 'city':
      hills(ctx, rand, horizon + 40, shade(land, 1.3), 1);
      city(ctx, rand, horizon + 60, shade(land, 0.6), glow);
      break;
    case 'road':
      hills(ctx, rand, horizon, land, 2);
      road(ctx, horizon, gx, shade(land, 0.6), glow);
      break;
    default:
      hills(ctx, rand, horizon, land, 3);
  }

  if (scene.motif === 'rain') rain(ctx, rand);
  if (scene.motif === 'petals') petals(ctx, rand, colour(scene.sky[1], '#f4a7b9'));
  if (scene.motif === 'lanterns') lanterns(ctx, rand, horizon, glow);
  if (scene.motif === 'candles') candles(ctx, rand, glow);

  // Soft lights, a vignette and a little grain, so it reads as a picture rather than a diagram.
  bokeh(ctx, rand, glow);
  const vignette = ctx.createRadialGradient(W / 2, H * 0.45, W * 0.35, W / 2, H * 0.45, H * 0.75);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);
  grain(ctx, rand);

  return new Uint8Array(await canvas.encode('jpeg', 90));
}

function disc(ctx: SKRSContext2D, x: number, y: number, r: number, c: string, a: number) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r * 2.6);
  g.addColorStop(0, rgba(shade(c, 1.4), a));
  g.addColorStop(0.38, rgba(c, a));
  g.addColorStop(0.42, rgba(c, a * 0.35));
  g.addColorStop(1, rgba(c, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r * 2.6, 0, Math.PI * 2);
  ctx.fill();
}

function stars(ctx: SKRSContext2D, rand: () => number, below: number, n: number) {
  for (let i = 0; i < n; i++) {
    const x = rand() * PICTURE_W;
    const y = rand() * below * 0.85;
    const r = 0.8 + rand() * 2.2;
    ctx.fillStyle = `rgba(255,250,235,${0.25 + rand() * 0.7})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function clouds(ctx: SKRSContext2D, rand: () => number, below: number, c: string) {
  for (let i = 0; i < 14; i++) {
    const x = rand() * PICTURE_W;
    const y = below * (0.1 + rand() * 0.75);
    const rx = 180 + rand() * 260;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
    g.addColorStop(0, rgba(c, 0.42));
    g.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, rx * 0.38, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Layers of rolling hills, each darker and lower than the one behind it. */
function hills(ctx: SKRSContext2D, rand: () => number, horizon: number, c: string, layers: number) {
  for (let l = 0; l < layers; l++) {
    const base = horizon + l * 120;
    const amp = 50 + rand() * 70;
    const f1 = 0.002 + rand() * 0.003;
    const f2 = 0.006 + rand() * 0.006;
    const p = rand() * 10;
    ctx.fillStyle = shade(c, 1.35 - l * 0.25);
    ctx.beginPath();
    ctx.moveTo(0, PICTURE_H);
    for (let x = 0; x <= PICTURE_W; x += 12) ctx.lineTo(x, base - amp * Math.sin(x * f1 + p) - amp * 0.35 * Math.sin(x * f2 + p * 2));
    ctx.lineTo(PICTURE_W, PICTURE_H);
    ctx.closePath();
    ctx.fill();
  }
}

function sea(ctx: SKRSContext2D, rand: () => number, horizon: number, glow: string, water: string, gx: number) {
  const g = ctx.createLinearGradient(0, horizon, 0, PICTURE_H);
  g.addColorStop(0, shade(water, 1.2));
  g.addColorStop(1, shade(water, 0.45));
  ctx.fillStyle = g;
  ctx.fillRect(0, horizon, PICTURE_W, PICTURE_H - horizon);
  // The light's path on the water, in short broken strokes.
  for (let i = 0; i < 90; i++) {
    const t = rand();
    const y = horizon + 10 + t * t * (PICTURE_H - horizon - 40);
    const w = 30 + t * 220 * rand();
    const x = gx + (rand() - 0.5) * (60 + t * 420) - w / 2;
    ctx.fillStyle = rgba(glow, 0.15 + (1 - t) * 0.5);
    ctx.fillRect(x, y, w, 2 + t * 4);
  }
}

function city(ctx: SKRSContext2D, rand: () => number, base: number, c: string, glow: string) {
  let x = -20;
  while (x < PICTURE_W) {
    const w = 60 + rand() * 110;
    const h = 120 + rand() * 360;
    ctx.fillStyle = c;
    ctx.fillRect(x, base - h, w, PICTURE_H - base + h);
    for (let wy = base - h + 20; wy < base - 20; wy += 34) {
      for (let wx = x + 12; wx < x + w - 16; wx += 26) {
        if (rand() < 0.32) {
          ctx.fillStyle = rgba(glow, 0.5 + rand() * 0.45);
          ctx.fillRect(wx, wy, 10, 14);
        }
      }
    }
    x += w + 6 + rand() * 18;
  }
  // A wet street in front: the windows' light runs down it in soft streaks.
  const street = ctx.createLinearGradient(0, base, 0, PICTURE_H);
  street.addColorStop(0, shade(c, 1.4));
  street.addColorStop(1, shade(c, 0.5));
  ctx.fillStyle = street;
  ctx.fillRect(0, base, PICTURE_W, PICTURE_H - base);
  for (let i = 0; i < 40; i++) {
    const x = rand() * PICTURE_W;
    const len = 120 + rand() * 420;
    const g = ctx.createLinearGradient(0, base, 0, base + len);
    g.addColorStop(0, rgba(glow, 0.35 + rand() * 0.3));
    g.addColorStop(1, rgba(glow, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x, base, 4 + rand() * 10, len);
  }
  for (let i = 0; i < 7; i++) disc(ctx, (i + 0.5 + (rand() - 0.5) * 0.4) * (PICTURE_W / 7), base + 30 + rand() * 40, 10, glow, 0.8);
}

function road(ctx: SKRSContext2D, horizon: number, gx: number, c: string, glow: string) {
  ctx.fillStyle = c;
  ctx.beginPath();
  ctx.moveTo(gx - 8, horizon + 30);
  ctx.lineTo(gx + 8, horizon + 30);
  ctx.lineTo(PICTURE_W * 0.85, PICTURE_H);
  ctx.lineTo(PICTURE_W * 0.15, PICTURE_H);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = rgba(glow, 0.7);
  ctx.lineWidth = 6;
  ctx.setLineDash([40, 50]);
  ctx.beginPath();
  ctx.moveTo(gx, horizon + 40);
  ctx.lineTo(PICTURE_W / 2, PICTURE_H);
  ctx.stroke();
  ctx.setLineDash([]);
}

function rain(ctx: SKRSContext2D, rand: () => number) {
  ctx.lineWidth = 2;
  for (let i = 0; i < 420; i++) {
    const x = rand() * (PICTURE_W + 300) - 150;
    const y = rand() * PICTURE_H;
    const len = 30 + rand() * 60;
    ctx.strokeStyle = `rgba(220,230,255,${0.08 + rand() * 0.22})`;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - len * 0.25, y + len);
    ctx.stroke();
  }
}

function petals(ctx: SKRSContext2D, rand: () => number, c: string) {
  for (let i = 0; i < 60; i++) {
    const x = rand() * PICTURE_W;
    const y = rand() * PICTURE_H;
    const r = 8 + rand() * 14;
    ctx.fillStyle = rgba(shade(c, 1.2), 0.5 + rand() * 0.4);
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.55, rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
}

function lanterns(ctx: SKRSContext2D, rand: () => number, below: number, glow: string) {
  for (let i = 0; i < 26; i++) {
    const x = rand() * PICTURE_W;
    const y = below * (0.15 + rand() * 0.8);
    const s = 10 + rand() * 18;
    disc(ctx, x, y, s, '#ffb35c', 0.55 + rand() * 0.35);
    ctx.fillStyle = rgba(shade(glow, 1.3), 0.9);
    ctx.fillRect(x - s * 0.45, y - s * 0.6, s * 0.9, s * 1.2);
  }
}

function candles(ctx: SKRSContext2D, rand: () => number, glow: string) {
  for (let i = 0; i < 18; i++) {
    const x = rand() * PICTURE_W;
    const y = PICTURE_H * (0.78 + rand() * 0.18);
    const s = 6 + rand() * 8;
    disc(ctx, x, y - s * 3, s * 1.4, '#ffc46b', 0.8);
    ctx.fillStyle = rgba(shade(glow, 1.4), 0.85);
    ctx.fillRect(x - s, y - s * 2, s * 2, s * 4);
  }
}

function bokeh(ctx: SKRSContext2D, rand: () => number, glow: string) {
  for (let i = 0; i < 22; i++) {
    const x = rand() * PICTURE_W;
    const y = rand() * PICTURE_H;
    const r = 20 + rand() * 70;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgba(glow, 0.1 + rand() * 0.12));
    g.addColorStop(0.8, rgba(glow, 0.05));
    g.addColorStop(1, rgba(glow, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function grain(ctx: SKRSContext2D, rand: () => number) {
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.05)';
    ctx.fillRect(rand() * PICTURE_W, rand() * PICTURE_H, 2, 2);
  }
}
