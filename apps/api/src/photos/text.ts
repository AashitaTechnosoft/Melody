/**
 * Text for the photo videos, drawn here as transparent PNGs that ffmpeg overlays (ffmpeg's drawtext and
 * libass filters can't be counted on). Skia (@napi-rs/canvas) shapes every script the songs use: Indic
 * conjuncts and vowel signs, joined Arabic letters read right to left.
 *
 * Fonts are bundled (assets/fonts, Noto, OFL) and registered under their own names, so a font installed on
 * the machine never stands in for them. Each piece of text takes the font of its own script, whatever the
 * song's language; the other bundled fonts follow it in the stack for words in another script.
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import { wordTimings } from '@songmate/shared/src/words.ts';
import type { LyricLine } from '../shared.ts';

const W = 1080;
const H = 1920;

/** The lyric band image: a lower third of the frame, with room around the text for its soft edges. */
export const LYRIC_W = W;
export const LYRIC_H = 360;
export const LYRIC_X = 0;
export const LYRIC_Y = H - LYRIC_H - 180;

/** A line shows this long before it is sung, and stays this long after (unless the next one comes first). */
export const LEAD_MS = 250;
export const HOLD_MS = 700;

/** ffmpeg input arguments for ONE input (with its -i), and where its frames go on the 1080x1920 video. */
export interface Overlay {
  inputArgs: string[];
  x: number;
  y: number;
}

type Script = 'latin' | 'devanagari' | 'gurmukhi' | 'bengali' | 'tamil' | 'telugu' | 'arabic';

const FONT_DIR = fileURLToPath(new URL('../../assets/fonts/', import.meta.url));
const SANS: Record<Script, [file: string, family: string]> = {
  latin: ['NotoSans-SemiBold.ttf', 'Melody Latin'],
  devanagari: ['NotoSansDevanagari-SemiBold.ttf', 'Melody Devanagari'],
  gurmukhi: ['NotoSansGurmukhi-SemiBold.ttf', 'Melody Gurmukhi'],
  bengali: ['NotoSansBengali-SemiBold.ttf', 'Melody Bengali'],
  tamil: ['NotoSansTamil-SemiBold.ttf', 'Melody Tamil'],
  telugu: ['NotoSansTelugu-SemiBold.ttf', 'Melody Telugu'],
  arabic: ['NotoNaskhArabic-SemiBold.ttf', 'Melody Arabic'],
};
/** Title faces: a serif where there is one, else the script's sans. */
const SERIF: Partial<Record<Script, [file: string, family: string]>> = {
  latin: ['NotoSerif-SemiBold.ttf', 'Melody Latin Serif'],
  devanagari: ['NotoSerifDevanagari-SemiBold.ttf', 'Melody Devanagari Serif'],
};

let registered = false;
function registerFonts(): void {
  if (registered) return;
  for (const [file, family] of [...Object.values(SANS), ...Object.values(SERIF)]) {
    if (!GlobalFonts.registerFromPath(join(FONT_DIR, file), family)) throw new Error(`Font ${file} could not be loaded.`);
  }
  registered = true;
}

const RANGES: [Script, RegExp][] = [
  ['devanagari', /[ऀ-ॿ꣠-ꣿ᳐-᳿]/g],
  ['bengali', /[ঀ-৿]/g],
  ['gurmukhi', /[਀-੿]/g],
  ['tamil', /[஀-௿]/g],
  ['telugu', /[ఀ-౿]/g],
  ['arabic', /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/g],
  ['latin', /[A-Za-zÀ-ɏḀ-ỿ]/g],
];

/** The script most of the text's letters are in (Latin when it has none). */
export function scriptOf(text: string): Script {
  let best: Script = 'latin';
  let most = 0;
  for (const [script, re] of RANGES) {
    const n = text.match(re)?.length ?? 0;
    if (n > most) [best, most] = [script, n];
  }
  return best;
}

const isRtl = (text: string) => scriptOf(text) === 'arabic';

/** A CSS font for the text: its script's face first, then the rest for any other script in it. */
function fontFor(text: string, px: number, serif = false): string {
  const main = scriptOf(text);
  const families = [(serif && SERIF[main]) || SANS[main], ...(serif && SERIF.latin && main !== 'latin' ? [SERIF.latin] : []), ...Object.values(SANS)].map(([, f]) => f);
  return `600 ${Math.round(px)}px ${[...new Set(families)].map((f) => `"${f}"`).join(', ')}`;
}

const GOLD_TOP = '#F6D58E';
const GOLD_BOTTOM = '#E9B65A';

async function savePng(canvas: Canvas, path: string): Promise<string> {
  await writeFile(path, await canvas.encode('png'));
  return path;
}

/** The words in at most two lines, split where the longer line is shortest. */
function split2(words: string[], width: (s: string) => number): string[][] {
  if (words.length < 2) return [words];
  let best: string[][] = [words];
  let bestW = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i);
    const b = words.slice(i);
    const w = Math.max(width(a.join(' ')), width(b.join(' ')));
    if (w < bestW) [best, bestW] = [[a, b], w];
  }
  return best;
}

/**
 * The size and rows for the words in `maxW`: one line if it fits at `oneMin` or larger, else two lines at
 * the largest size from `max` down to `min` that fits; below `min` only when even that is too wide.
 */
function fit(g: SKRSContext2D, words: string[], maxW: number, sizes: { max: number; oneMin: number; min: number }, font: (px: number) => string): { px: number; rows: string[][] } {
  const width = (px: number, s: string) => {
    g.font = font(px);
    return g.measureText(s).width;
  };
  const one = width(sizes.max, words.join(' '));
  const onePx = Math.min(sizes.max, Math.floor((sizes.max * maxW) / one / 2) * 2);
  if (onePx >= sizes.oneMin || words.length < 2) return { px: Math.max(16, onePx), rows: [words] };
  const rows = split2(words, (s) => width(sizes.max, s));
  const w = Math.max(...rows.map((r) => width(sizes.max, r.join(' '))));
  // Widths grow in proportion to the size, so the largest size that fits follows from one measure.
  let px = Math.min(sizes.max, Math.floor((sizes.max * maxW) / w / 2) * 2);
  if (px < sizes.min) px = Math.max(16, Math.floor((sizes.max * maxW) / w));
  return { px, rows };
}

/**
 * The title card: a transparent 1080x1920 PNG with the title in warm gold a little above the middle,
 * on a soft dark glow so it reads on any photo; at most two lines, as large as fits the width.
 */
export async function titleCard(title: string, dir: string): Promise<string> {
  registerFonts();
  const text = title.normalize('NFC').replace(/\s+/g, ' ').trim();
  const canvas = createCanvas(W, H);
  const g = canvas.getContext('2d');
  const path = join(dir, 'title.png');
  if (!text) return savePng(canvas, path);
  const rtl = isRtl(text);
  const font = (px: number) => fontFor(text, px, true);
  const { px, rows } = fit(g, text.split(' '), W - 180, { max: 124, oneMin: 84, min: 64 }, font);
  g.font = font(px);
  g.direction = rtl ? 'rtl' : 'ltr';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const lineH = px * 1.45;
  const cy = H * 0.42;
  const top = cy - (rows.length * lineH) / 2;
  const baseline = (i: number) => top + i * lineH + px * 1.02;
  const strings = rows.map((r) => r.join(' '));

  // The glow: the text blurred twice in dark, wide then close, under the gold.
  for (const [blur, alpha] of [
    [64, 0.7],
    [18, 0.7],
  ] as const) {
    g.save();
    g.shadowColor = `rgba(12, 6, 0, ${alpha})`;
    g.shadowBlur = blur;
    g.shadowOffsetY = 3;
    g.fillStyle = `rgba(12, 6, 0, ${alpha})`;
    strings.forEach((s, i) => g.fillText(s, W / 2, baseline(i)));
    g.restore();
  }
  const grad = g.createLinearGradient(0, top, 0, top + rows.length * lineH);
  grad.addColorStop(0, GOLD_TOP);
  grad.addColorStop(1, GOLD_BOTTOM);
  g.fillStyle = grad;
  strings.forEach((s, i) => g.fillText(s, W / 2, baseline(i)));

  // A thin gold rule under it, fading at both ends.
  const ruleY = top + rows.length * lineH + px * 0.25;
  const rule = g.createLinearGradient(W / 2 - 160, 0, W / 2 + 160, 0);
  rule.addColorStop(0, 'rgba(233, 182, 90, 0)');
  rule.addColorStop(0.5, 'rgba(246, 213, 142, 0.9)');
  rule.addColorStop(1, 'rgba(233, 182, 90, 0)');
  g.save();
  g.shadowColor = 'rgba(12, 6, 0, 0.5)';
  g.shadowBlur = 8;
  g.fillStyle = rule;
  g.fillRect(W / 2 - 160, ruleY, 320, 3);
  g.restore();
  return savePng(canvas, path);
}

/** A small soft gold glow with a bright core and transparent edges (about 40x40). */
export async function sparkle(dir: string): Promise<string> {
  const S = 40;
  const canvas = createCanvas(S, S);
  const g = canvas.getContext('2d');
  const glow = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  glow.addColorStop(0, 'rgba(255, 252, 238, 1)');
  glow.addColorStop(0.14, 'rgba(255, 240, 200, 0.95)');
  glow.addColorStop(0.35, 'rgba(246, 213, 142, 0.6)');
  glow.addColorStop(0.65, 'rgba(233, 182, 90, 0.18)');
  glow.addColorStop(1, 'rgba(233, 182, 90, 0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, S, S);
  return savePng(canvas, join(dir, 'sparkle.png'));
}

// ---- Lyrics ----

/** A line laid out in the band: each word's place, in the order they are sung. */
interface Layout {
  px: number;
  font: string;
  words: { text: string; x: number; baseline: number; rtl: boolean }[];
  band: { x: number; y: number; w: number; h: number };
}

const TEXT_MAX_W = W - 2 * 110;
const PAD_X = 34;
const PAD_Y = 18;

/** Visual left-to-right order of a row's words: in a right-to-left row, runs of left-to-right words keep their order (and the other way round). */
function visualOrder(rtlFlags: boolean[], rtlRow: boolean): number[] {
  const runs: number[][] = [];
  rtlFlags.forEach((rtl, i) => {
    const last = runs.at(-1);
    // Words against the row's direction stay together, in their own order.
    if (last && rtl !== rtlRow && rtlFlags[last[0]] !== rtlRow) last.push(i);
    else runs.push([i]);
  });
  return (rtlRow ? runs.reverse() : runs).flatMap((r) => (rtlRow ? r : [...r].reverse()));
}

function layoutLine(g: SKRSContext2D, text: string, words: string[]): Layout {
  const rtlLine = isRtl(text);
  const font = (px: number) => fontFor(text, px);
  const { px, rows } = fit(g, words, TEXT_MAX_W, { max: 60, oneMin: 50, min: 40 }, font);
  g.font = font(px);
  const space = g.measureText(' ').width;
  const lineH = px * 1.5;
  const blockH = rows.length * lineH;
  const top = (LYRIC_H - blockH) / 2;
  const placed: Layout['words'] = [];
  let maxRow = 0;
  rows.forEach((row, r) => {
    const widths = row.map((w) => g.measureText(w).width);
    const rowW = widths.reduce((a, b) => a + b, 0) + space * (row.length - 1);
    maxRow = Math.max(maxRow, rowW);
    // A word without letters (a dash, a number) goes with the line.
    const flags = row.map((w) => (/\p{L}/u.test(w) ? isRtl(w) : rtlLine));
    let x = (W - rowW) / 2;
    const at: number[] = [];
    for (const i of visualOrder(flags, rtlLine)) {
      at[i] = x;
      x += widths[i] + space;
    }
    const baseline = top + r * lineH + px * 1.08;
    row.forEach((w, i) => placed.push({ text: w, x: at[i], baseline, rtl: flags[i] }));
  });
  const bw = maxRow + 2 * PAD_X;
  const bh = blockH + 2 * PAD_Y - px * 0.2;
  return { px, font: g.font, words: placed, band: { x: (W - bw) / 2, y: (LYRIC_H - bh) / 2, w: bw, h: bh } };
}

/** One still of a line: its band, the first `gold` words in gold, the rest in white. */
function drawLine(g: SKRSContext2D, l: Layout, gold: number): void {
  g.clearRect(0, 0, LYRIC_W, LYRIC_H);
  const { x, y, w, h } = l.band;
  g.save();
  g.shadowColor = 'rgba(8, 6, 14, 0.42)';
  g.shadowBlur = 26;
  g.fillStyle = 'rgba(8, 6, 14, 0.42)';
  g.beginPath();
  g.roundRect(x, y, w, h, Math.min(30, h / 2));
  g.fill();
  g.restore();

  g.font = l.font;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  const grad = g.createLinearGradient(0, y, 0, y + h);
  grad.addColorStop(0, GOLD_TOP);
  grad.addColorStop(1, GOLD_BOTTOM);
  l.words.forEach((word, i) => {
    g.save();
    g.direction = word.rtl ? 'rtl' : 'ltr';
    g.shadowColor = 'rgba(0, 0, 0, 0.55)';
    g.shadowBlur = 6;
    g.shadowOffsetY = 2;
    g.fillStyle = i < gold ? grad : '#FFFFFF';
    g.fillText(word.text, word.x, word.baseline);
    g.restore();
  });
}

/** Seconds for ffconcat, from whole ms. */
const sec = (ms: number) => (ms / 1000).toFixed(3);
const quote = (p: string) => `'${p.replace(/'/g, `'\\''`)}'`;

/**
 * The lyrics as one ffmpeg input: PNG stills (LYRIC_W x LYRIC_H, overlaid at LYRIC_X, LYRIC_Y) played by
 * the concat demuxer over exactly [0, durationMs]. Each line shows from LEAD_MS before it is sung until
 * the next line shows or HOLD_MS after it ends; while it shows, its words turn gold as they are sung
 * (one still per number of gold words). A transparent still fills the time between lines.
 * Undefined when no line has words.
 */
export async function lyricTrack(lines: LyricLine[], durationMs: number, dir: string): Promise<Overlay | undefined> {
  const total = Math.max(1, Math.round(durationMs));
  const sung = lines
    .map((l) => ({ ...l, text: l.text.normalize('NFC').replace(/\s+/g, ' ').trim() }))
    .filter((l) => l.text && l.endMs > l.startMs && l.endMs > 0 && l.startMs < total)
    .sort((a, b) => a.startMs - b.startMs);
  if (!sung.length) return undefined;
  registerFonts();

  const canvas = createCanvas(LYRIC_W, LYRIC_H);
  const g = canvas.getContext('2d');
  const clamp = (ms: number) => Math.min(total, Math.max(0, Math.round(ms)));
  /** Back to back, in order: [file, endMs]; each starts where the one before ends. */
  const track: { file: string; end: number }[] = [];
  const blank = join(dir, 'lyric-blank.png');
  await savePng(canvas, blank);
  let cursor = 0;
  let n = 0;
  const add = async (end: number, draw?: () => void) => {
    if (end <= cursor) return;
    let file = blank;
    if (draw) {
      draw();
      file = await savePng(canvas, join(dir, `lyric-${String(n++).padStart(4, '0')}.png`));
    }
    track.push({ file, end });
    cursor = end;
  };

  for (const [i, line] of sung.entries()) {
    const next = sung[i + 1];
    const show = Math.max(cursor, clamp(line.startMs - LEAD_MS));
    const hide = Math.min(clamp(line.endMs + HOLD_MS), next ? clamp(next.startMs - LEAD_MS) : total);
    if (hide <= show) continue;
    await add(show);
    const layout = layoutLine(g, line.text, line.text.split(' '));
    // wordTimings splits the text the same way; without times (none measured or estimated) the line stays white.
    const times = wordTimings(line);
    const starts = times.length === layout.words.length ? times.map((t) => clamp(t.startMs)) : [];
    for (let k = 0; k <= starts.length; k++) {
      const end = k < starts.length ? Math.min(hide, Math.max(show, starts[k])) : hide;
      await add(end, () => drawLine(g, layout, k));
    }
  }
  await add(total);

  // The concat demuxer plays the last file for no time unless it is listed again.
  const body = track.map((t, i) => `file ${quote(t.file)}\nduration ${sec(t.end - (track[i - 1]?.end ?? 0))}\n`).join('');
  const list = join(dir, 'lyrics.ffconcat');
  await writeFile(list, `ffconcat version 1.0\n${body}file ${quote(track[track.length - 1].file)}\n`);
  return { inputArgs: ['-protocol_whitelist', 'file', '-f', 'concat', '-safe', '0', '-i', list], x: LYRIC_X, y: LYRIC_Y };
}
