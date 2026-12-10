/**
 * A light touch-up for a photo in a video, measured first: plain black or white borders (letterbox bars, a
 * phone screenshot's bars) cropped off, a dark photo lifted a little, a flat one given a touch of contrast,
 * dull colours a little richer and loud ones a little calmer. Every change is small and bounded, and a
 * photo that is already fine is left exactly as it is. Never smoothing, blurring or new backgrounds:
 * people rejected that look.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import type { Ffmpeg } from '../tools/audio.ts';

export interface TouchUp {
  /** In the photo's own pixels, as ffmpeg decodes it. */
  crop?: { w: number; h: number; x: number; y: number };
  /** ffmpeg eq values; 0 and 1 change nothing. */
  eq?: { brightness: number; contrast: number; saturation: number; gamma: number };
  sharpen: boolean;
}

/** The most any touch-up changes a photo. */
export const TOUCH_UP_LIMITS = { brightness: 0.06, gamma: 1.15, contrast: 1.1, saturationUp: 1.15, saturationDown: 0.9 } as const;

/**
 * When each change starts. Luma is 0–255 (full range); colour is the mean distance of a pixel's U and V
 * from grey (0 for a black-and-white photo, around 20–40 for an everyday one).
 */
export const TOUCH_UP_RULES = {
  /** A border is cropped when it is at least this share of its side… */
  minBorder: 0.02,
  /** …and at most this share (more is the photo, not a border)… */
  maxBorder: 0.35,
  /** …and what stays is at least this share of the photo. */
  minKept: 0.5,
  /** Mean luma below this: lifted, fully at darkFull. */
  dark: 100,
  darkFull: 50,
  /** Luma range (2nd to 98th percentile) below this: a touch of contrast, fully at flatFull. */
  flat: 160,
  flatFull: 80,
  /** Mean colour below dull (and above grey, which stays black and white): richer, fully at dullFull. */
  grey: 6,
  dull: 16,
  dullFull: 8,
  /** Mean colour above loud: calmer, fully at loudFull. */
  loud: 55,
  loudFull: 80,
  /** Sharpened only alongside another change, and only when the photo's shorter side is at least this. */
  sharpenSide: 600,
} as const;

/** The photo is measured on a GRID x GRID copy, stretched, so its rows and columns map straight back. */
export const GRID = 400;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const round3 = (v: number) => Math.round(v * 1000) / 1000;
const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

type Side = 'top' | 'bottom' | 'left' | 'right';

/** RGB of pixel `j` along line `i` (0 at the edge) from `side`. */
function at(pix: Uint8Array, side: Side, i: number, j: number): number {
  const [x, y] = side === 'top' ? [j, i] : side === 'bottom' ? [j, GRID - 1 - i] : side === 'left' ? [i, j] : [GRID - 1 - i, j];
  return (y * GRID + x) * 3;
}

/** Share of the pixels on line `i` within `tol` of `color` in every channel. */
function nearShare(pix: Uint8Array, side: Side, i: number, color: number[], tol = 20): number {
  let n = 0;
  for (let j = 0; j < GRID; j++) {
    const k = at(pix, side, i, j);
    if (Math.abs(pix[k] - color[0]) <= tol && Math.abs(pix[k + 1] - color[1]) <= tol && Math.abs(pix[k + 2] - color[2]) <= tol) n++;
  }
  return n / GRID;
}

/**
 * How many grid lines of plain border lie along one side: the edge line is one grey-free colour, near black
 * or near white, and lines like it run inward (a few with icons or text in them are allowed, as in a phone's
 * bars) up to a clear edge where the photo starts. 0 when there is none, or too little or too much of one.
 */
function borderLines(pix: Uint8Array, side: Side): number {
  const median = (c: number) => {
    const v = Array.from({ length: GRID }, (_, j) => pix[at(pix, side, 0, j) + c]).sort((a, b) => a - b);
    return v[GRID >> 1];
  };
  const color = [median(0), median(1), median(2)];
  const y = luma(color[0], color[1], color[2]);
  if (Math.max(...color) - Math.min(...color) > 24 || (y > 64 && y < 200)) return 0;
  if (nearShare(pix, side, 0, color) < 0.9) return 0;
  const max = Math.floor(GRID * TOUCH_UP_RULES.maxBorder);
  const gap = Math.ceil(GRID * TOUCH_UP_RULES.minBorder);
  let last = 0;
  for (let i = 1; i <= max && i - last <= gap; i++) if (nearShare(pix, side, i, color) >= 0.8) last = i;
  const lines = last + 1;
  if (lines > max || lines < GRID * TOUCH_UP_RULES.minBorder) return 0;
  // A clear edge: just past the border the photo is mostly unlike it (a blown-out sky fades instead).
  if (nearShare(pix, side, lines + 1, color) > 0.6 || nearShare(pix, side, lines + 2, color) > 0.6) return 0;
  // One line more, so no thin line of the border (blended into the photo in the grid) stays.
  return lines + 1;
}

/**
 * The touch-up for a photo of `width` x `height`, from its GRID x GRID RGB copy. Pure: measureTouchUp
 * runs ffmpeg for the copy.
 */
export function touchUpFromGrid(pix: Uint8Array, width: number, height: number): TouchUp {
  if (pix.length < GRID * GRID * 3) throw new Error('The photo grid is too short.');
  let b = { top: borderLines(pix, 'top'), bottom: borderLines(pix, 'bottom'), left: borderLines(pix, 'left'), right: borderLines(pix, 'right') };
  if ((1 - (b.top + b.bottom) / GRID) * (1 - (b.left + b.right) / GRID) < TOUCH_UP_RULES.minKept) b = { top: 0, bottom: 0, left: 0, right: 0 };

  let crop: TouchUp['crop'];
  if (b.top || b.bottom || b.left || b.right) {
    // Even sizes and offsets, rounded inward, so the chroma lines up.
    const x = Math.ceil((b.left * width) / GRID / 2) * 2;
    const y = Math.ceil((b.top * height) / GRID / 2) * 2;
    const w = Math.floor((width - x - Math.ceil((b.right * width) / GRID)) / 2) * 2;
    const h = Math.floor((height - y - Math.ceil((b.bottom * height) / GRID)) / 2) * 2;
    if (w > 0 && h > 0) crop = { w, h, x, y };
  }

  // The rest is measured on what stays.
  const hist = new Uint32Array(256);
  let sumY = 0;
  let sumC = 0;
  let n = 0;
  for (let gy = b.top; gy < GRID - b.bottom; gy++) {
    for (let gx = b.left; gx < GRID - b.right; gx++) {
      const k = (gy * GRID + gx) * 3;
      const [r, g, bl] = [pix[k], pix[k + 1], pix[k + 2]];
      const yy = luma(r, g, bl);
      const u = -0.168736 * r - 0.331264 * g + 0.5 * bl;
      const v = 0.5 * r - 0.418688 * g - 0.081312 * bl;
      hist[Math.min(255, Math.round(yy))]++;
      sumY += yy;
      sumC += Math.hypot(u, v);
      n++;
    }
  }
  const pct = (p: number) => {
    let seen = 0;
    for (let i = 0; i < 256; i++) if ((seen += hist[i]) >= n * p) return i;
    return 255;
  };
  const meanY = sumY / n;
  const range = pct(0.98) - pct(0.02);
  const colour = sumC / n;
  const R = TOUCH_UP_RULES;
  const L = TOUCH_UP_LIMITS;

  const dark = clamp01((R.dark - meanY) / (R.dark - R.darkFull));
  const flat = clamp01((R.flat - range) / (R.flat - R.flatFull));
  const gamma = 1 + (L.gamma - 1) * dark;
  const contrast = 1 + (L.contrast - 1) * flat;
  // Contrast turns about the photo's own mean, so it doesn't make it darker or lighter overall.
  const brightness = Math.min(L.brightness, (2 / 3) * L.brightness * dark + (meanY / 255 - 0.5) * (1 - contrast));
  let saturation = 1;
  if (colour >= R.grey && colour < R.dull) saturation = 1 + (L.saturationUp - 1) * clamp01((R.dull - colour) / (R.dull - R.dullFull));
  else if (colour > R.loud) saturation = 1 - (1 - L.saturationDown) * clamp01((colour - R.loud) / (R.loudFull - R.loud));

  const eq = { brightness: round3(brightness), contrast: round3(contrast), saturation: round3(saturation), gamma: round3(gamma) };
  // Changes too small to see are none.
  const seen = Math.abs(eq.brightness) >= 0.01 || Math.abs(eq.contrast - 1) >= 0.02 || Math.abs(eq.saturation - 1) >= 0.02 || Math.abs(eq.gamma - 1) >= 0.02;
  const t: TouchUp = { sharpen: false };
  if (crop) t.crop = crop;
  if (seen) t.eq = eq;
  const side = Math.min(crop?.w ?? width, crop?.h ?? height);
  t.sharpen = !!(crop || seen) && side >= R.sharpenSide;
  return t;
}

/** ffmpeg's reader for a photo, chosen by its extension rather than guessed. */
const DEMUXER: Record<string, string> = { '.jpg': 'jpeg_pipe', '.jpeg': 'jpeg_pipe', '.png': 'png_pipe', '.webp': 'webp_pipe' };

function photoInput(path: string): string[] {
  const demuxer = DEMUXER[extname(path).toLowerCase()];
  return ['-protocol_whitelist', 'file', ...(demuxer ? ['-f', demuxer] : []), '-i', path];
}

/** Measures the photo at `path` (one ffmpeg run) and says how to touch it up. */
export async function measureTouchUp(ffmpeg: Ffmpeg, path: string): Promise<TouchUp> {
  const dir = await mkdtemp(join(tmpdir(), 'melody-touchup-'));
  try {
    const grid = join(dir, 'grid.rgb');
    // showinfo prints the size the filters see (after any turn the file asks for), which the crop is in.
    const log = await ffmpeg([...photoInput(path), '-vf', `showinfo,scale=${GRID}:${GRID}:flags=area,format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', grid]);
    const size = /\ss:(\d+)x(\d+)\s/.exec(log);
    if (!size) throw new Error('ffmpeg printed no photo size.');
    return touchUpFromGrid(new Uint8Array(await readFile(grid)), Number(size[1]), Number(size[2]));
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** The touch-up as an ffmpeg filter chain ("crop=…,eq=…,unsharp=…"), '' when there is nothing to do. */
export function touchUpFilter(t: TouchUp): string {
  const parts: string[] = [];
  if (t.crop) parts.push(`crop=${t.crop.w}:${t.crop.h}:${t.crop.x}:${t.crop.y}`);
  if (t.eq) parts.push(`eq=brightness=${t.eq.brightness}:contrast=${t.eq.contrast}:saturation=${t.eq.saturation}:gamma=${t.eq.gamma}`);
  // Light, on brightness only, so colours don't fringe.
  if (t.sharpen) parts.push('unsharp=5:5:0.4:5:5:0');
  return parts.join(',');
}

/** Longer side of a touch-up preview. */
export const PREVIEW_SIDE = 900;

/** The photo (its bytes, and its file extension) touched up as a JPEG preview with its longer side <= PREVIEW_SIDE. */
export async function touchUpPreview(ffmpeg: Ffmpeg, bytes: Uint8Array, ext: string): Promise<Uint8Array> {
  const dir = await mkdtemp(join(tmpdir(), 'melody-touchup-'));
  try {
    const src = join(dir, `photo${DEMUXER[`.${ext.replace(/^\./, '').toLowerCase()}`] ? `.${ext.replace(/^\./, '')}` : ''}`);
    await writeFile(src, bytes);
    const t = await measureTouchUp(ffmpeg, src);
    const out = join(dir, 'preview.jpg');
    const fit = `scale='min(${PREVIEW_SIDE},iw)':'min(${PREVIEW_SIDE},ih)':force_original_aspect_ratio=decrease,format=yuvj420p`;
    const filter = [touchUpFilter(t), fit].filter(Boolean).join(',');
    await ffmpeg([...photoInput(src), '-vf', filter, '-frames:v', '1', '-q:v', '3', '-map_metadata', '-1', '-c:v', 'mjpeg', '-f', 'image2', '-update', '1', out]);
    return new Uint8Array(await readFile(out));
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Runs at most `n` tasks at once; the others wait their turn, in order. */
export function limiter(n: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active < n) active++;
    else await new Promise<void>((go) => waiting.push(go));
    try {
      return await task();
    } finally {
      // The slot passes straight to the next in line, or frees up.
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}
