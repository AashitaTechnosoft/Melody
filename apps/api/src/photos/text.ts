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
import { partProgress, wordTimings, type WordTiming } from '@songmate/shared/src/words.ts';
import {
  dedicationLine,
  LYRIC_POP_SCALE,
  LYRIC_SIZE_SCALE,
  LYRIC_STAND_OUT,
  VIDEO_TEXT_COLORS,
  wordKey,
  type LyricBack,
  type LyricEffect,
  type LyricLine,
  type LyricPlace,
  type LyricSize,
  type VideoDedication,
  type VideoFont,
  type VideoTextColor,
} from '../shared.ts';

const W = 1080;
const H = 1920;

/** The lyric band image: a strip across the frame, with room around the text for its soft edges. */
export const LYRIC_W = W;
export const LYRIC_H = 360;
export const LYRIC_X = 0;
export const LYRIC_Y = H - LYRIC_H - 180;

/** Where the lyric band goes for each place: at the top it stays below the dedication when there is one. */
export function lyricY(place: LyricPlace = 'bottom', dedication = false): number {
  if (place === 'middle') return Math.round((H - LYRIC_H) / 2);
  if (place === 'top') return dedication ? DEDICATION_Y + DEDICATION_H - 40 : 170;
  return LYRIC_Y;
}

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
/** The dedication headline and the credit's first line. */
const HEADLINE_GOLD = '#F2C14E';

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

/** A line laid out in the band: each word's place and width, in the order they are sung. */
interface Layout {
  px: number;
  font: string;
  words: { text: string; x: number; w: number; baseline: number; rtl: boolean }[];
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

/**
 * The line's words in rows in the band. `scale` sizes the text against medium; `pop` leaves room for the
 * word being sung to grow.
 */
function layoutLine(g: SKRSContext2D, text: string, words: string[], serif = false, scale = 1, pop = false): Layout {
  const rtlLine = isRtl(text);
  const font = (px: number) => fontFor(text, px, serif);
  // With 'pop' each word keeps room on both sides to grow into, so a grown word never touches the next.
  const maxW = pop ? TEXT_MAX_W / LYRIC_POP_SCALE : TEXT_MAX_W;
  const { px, rows } = fit(g, words, maxW, { max: 60 * scale, oneMin: 50 * scale, min: 40 * scale }, font);
  g.font = font(px);
  const space = g.measureText(' ').width * (pop ? 1.2 : 1);
  const lineH = px * 1.5;
  const blockH = rows.length * lineH;
  const top = (LYRIC_H - blockH) / 2;
  const placed: Layout['words'] = [];
  let maxRow = 0;
  rows.forEach((row, r) => {
    const widths = row.map((w) => g.measureText(w).width);
    const grow = widths.map((w) => (pop ? (w * (LYRIC_POP_SCALE - 1)) / 2 : 0));
    const rowW = widths.reduce((a, b, i) => a + b + 2 * grow[i], 0) + space * (row.length - 1);
    maxRow = Math.max(maxRow, rowW);
    // A word without letters (a dash, a number) goes with the line.
    const flags = row.map((w) => (/\p{L}/u.test(w) ? isRtl(w) : rtlLine));
    let x = (W - rowW) / 2;
    const at: number[] = [];
    for (const i of visualOrder(flags, rtlLine)) {
      at[i] = x + grow[i];
      x += widths[i] + 2 * grow[i] + space;
    }
    const baseline = top + r * lineH + px * 1.08;
    row.forEach((w, i) => placed.push({ text: w, x: at[i], w: widths[i], baseline, rtl: flags[i] }));
  });
  const bw = maxRow + 2 * PAD_X;
  const bh = blockH + 2 * PAD_Y - px * 0.2;
  return { px, font: g.font, words: placed, band: { x: (W - bw) / 2, y: (LYRIC_H - bh) / 2, w: bw, h: bh } };
}

/** The look of the lyrics, as the person set it in the studio. */
export interface LyricStyle {
  font: VideoFont;
  /** The colour a word turns as it is sung. */
  color: VideoTextColor;
  effect?: LyricEffect;
  size?: LyricSize;
  place?: LyricPlace;
  back?: LyricBack;
  /** Lines (by id) that stand out: larger, sung in `standOutColor`, glowing. */
  standOut?: readonly string[];
  standOutColor?: VideoTextColor;
  /** Words with their own colour, by wordKey(line id, word index). */
  wordColors?: Readonly<Record<string, VideoTextColor>>;
  /** A dedication is at the top (lyrics placed at the top go below it). */
  dedication?: boolean;
}
const DEFAULT_STYLE: LyricStyle = { font: 'sans', color: 'gold' };

/** How one line is drawn: its effect, sung colour, glow, behind, and each word's own colour if it has one. */
interface Look {
  effect: LyricEffect;
  color: VideoTextColor;
  back: LyricBack;
  /** A line that stands out: its sung words glow in their colour. */
  glow: boolean;
  /** By word index. */
  marks: (VideoTextColor | undefined)[];
}

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

/**
 * One still of a line: its band (or none), the first `sung` words sung (all of them with the 'line'
 * effect), the rest white (dimmed when the sung colour is white itself, so the singing still shows; not
 * drawn yet with 'reveal'). A word with its own colour always shows in it. `popped`: the word being sung,
 * drawn larger; -1 for none.
 */
function drawLine(g: SKRSContext2D, l: Layout, look: Look, sung: number, popped = -1): void {
  g.clearRect(0, 0, LYRIC_W, LYRIC_H);
  const { x, y, w, h } = l.band;
  if (look.back === 'band') {
    g.save();
    g.shadowColor = 'rgba(8, 6, 14, 0.42)';
    g.shadowBlur = 26;
    g.fillStyle = 'rgba(8, 6, 14, 0.42)';
    g.beginPath();
    g.roundRect(x, y, w, h, Math.min(30, h / 2));
    g.fill();
    g.restore();
  }

  g.font = l.font;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  const gradient = (c: VideoTextColor) => {
    const tone = VIDEO_TEXT_COLORS[c];
    const grad = g.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, tone.top);
    grad.addColorStop(1, tone.bottom);
    return grad;
  };
  const sungFill = gradient(look.color);
  const rest = look.color === 'white' ? 'rgba(255, 255, 255, 0.55)' : '#FFFFFF';
  l.words.forEach((word, i) => {
    const isSung = look.effect === 'line' || i < sung;
    if (look.effect === 'reveal' && !isSung) return;
    const mark = look.marks[i];
    const fill = mark ? gradient(mark) : isSung ? sungFill : rest;
    g.save();
    g.direction = word.rtl ? 'rtl' : 'ltr';
    if (i === popped) {
      // Grow from the middle of the word, a little above its baseline.
      const cx = word.x + word.w / 2;
      const cy = word.baseline - l.px * 0.35;
      g.translate(cx, cy);
      g.scale(LYRIC_POP_SCALE, LYRIC_POP_SCALE);
      g.translate(-cx, -cy);
    }
    if (look.back === 'shadow') {
      // No band: a dark edge and a wider shadow keep the words readable on a bright photo.
      g.save();
      g.lineJoin = 'round';
      g.lineWidth = Math.max(3, l.px * 0.09);
      g.strokeStyle = 'rgba(10, 8, 16, 0.6)';
      g.shadowColor = 'rgba(0, 0, 0, 0.7)';
      g.shadowBlur = 14;
      g.shadowOffsetY = 2;
      g.strokeText(word.text, word.x, word.baseline);
      g.restore();
    }
    const glowing = isSung && (look.glow || !!mark);
    if (glowing) {
      g.shadowColor = rgba(VIDEO_TEXT_COLORS[mark ?? look.color].bottom, 0.85);
      g.shadowBlur = 22;
      g.shadowOffsetY = 0;
    } else {
      g.shadowColor = 'rgba(0, 0, 0, 0.55)';
      g.shadowBlur = 6;
      g.shadowOffsetY = 2;
    }
    g.fillStyle = fill;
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
 * the next line shows or HOLD_MS after it ends; while it shows, its words turn the sung colour as they
 * are sung (one still per number of sung words; with 'pop' the word being sung is larger, with 'line'
 * one still for the line), drawn as `style` says. A transparent still fills the time between lines.
 * Undefined when no line has words.
 */
export async function lyricTrack(lines: LyricLine[], durationMs: number, dir: string, style: LyricStyle = DEFAULT_STYLE): Promise<Overlay | undefined> {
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

  const standOut = new Set(style.standOut ?? []);
  const scale = LYRIC_SIZE_SCALE[style.size ?? 'medium'];
  for (const [i, line] of sung.entries()) {
    const next = sung[i + 1];
    const show = Math.max(cursor, clamp(line.startMs - LEAD_MS));
    const hide = Math.min(clamp(line.endMs + HOLD_MS), next ? clamp(next.startMs - LEAD_MS) : total);
    if (hide <= show) continue;
    await add(show);
    const words = line.text.split(' ');
    const out = standOut.has(line.id);
    // wordTimings splits the text the same way; without times (none measured or estimated) the line stays white.
    const times = wordTimings(line);
    const starts = times.length === words.length ? times.map((t) => clamp(t.startMs)) : [];
    // Without times there is no singing to follow: every word shows.
    const effect = style.effect === 'reveal' && !starts.length ? 'colour' : (style.effect ?? 'colour');
    const look: Look = {
      effect,
      color: out ? (style.standOutColor ?? 'rose') : style.color,
      back: style.back ?? 'band',
      glow: out,
      marks: words.map((_, k) => style.wordColors?.[wordKey(line.id, k)]),
    };
    const layout = layoutLine(g, line.text, words, style.font === 'serif', scale * (out ? LYRIC_STAND_OUT : 1), effect === 'pop');
    if (effect === 'line') {
      await add(hide, () => drawLine(g, layout, look, words.length));
      continue;
    }
    for (let k = 0; k <= starts.length; k++) {
      const end = k < starts.length ? Math.min(hide, Math.max(show, starts[k])) : hide;
      if (effect === 'pop' && k > 0) {
        // The word being sung is larger until the next one starts; the last one until the line ends.
        if (k === starts.length) await add(Math.min(end, Math.max(cursor, clamp(line.endMs))), () => drawLine(g, layout, look, k, k - 1));
        else {
          await add(end, () => drawLine(g, layout, look, k, k - 1));
          continue;
        }
      }
      await add(end, () => drawLine(g, layout, look, k));
    }
  }
  await add(total);

  // The concat demuxer plays the last file for no time unless it is listed again.
  const body = track.map((t, i) => `file ${quote(t.file)}\nduration ${sec(t.end - (track[i - 1]?.end ?? 0))}\n`).join('');
  const list = join(dir, 'lyrics.ffconcat');
  await writeFile(list, `ffconcat version 1.0\n${body}file ${quote(track[track.length - 1].file)}\n`);
  return { inputArgs: ['-protocol_whitelist', 'file', '-f', 'concat', '-safe', '0', '-i', list], x: LYRIC_X, y: lyricY(style.place, style.dedication) };
}

// ---- "For someone": a title on top, the words two lines at a time below ----

/** The captions' image and where it goes: room for two lines, each on two rows at most. */
export const STORY_H = 520;
export const STORY_Y = 1380;
/** Where the middle of a pair sits in that image, and the highest the first row of a long pair may go (under the photo). */
const STORY_MID = 233;
const STORY_TOP = 90;
/** The sung words, and the title and credit. */
const STORY_GOLD = '#FFD800';
const STORY_TITLE_GOLD = '#FFD23F';
const STORY_EDGE = 'rgba(8, 5, 4, 0.95)';
const STORY_MAX_W = W - 2 * 36;
/** A line keeps one row, shrinking down to `min` to fit; only a longer one takes two. */
const STORY_PX = { max: 65, min: 54 } as const;
/** The gold moves on this often. */
const STORY_STEP_MS = 100;
/** A pair comes this long before its first word and stays this long after its last (unless the next comes first). */
const STORY_LEAD_MS = 500;
const STORY_HOLD_MS = 1500;
/** A pair fades in and out over these, drawn in steps of STORY_FADE_STEP_MS. */
const STORY_FADE_IN_MS = 240;
const STORY_FADE_OUT_MS = 200;
const STORY_FADE_STEP_MS = 60;
/** Frames are saved this many at once (PNG encoding runs off the main thread). */
const STORY_AT_ONCE = 4;
/** The title's image: from the top of the video down to just above the photo. */
const STORY_TITLE_H = 300;
/** How dark the story's backdrop is at each height (y, alpha), over its blurred photo and under the frame. */
const STORY_SHADE = [[0, 0.74], [240, 0.3], [400, 0.12], [520, 0], [1080, 0], [1300, 0.32], [1400, 0.42], [1500, 0.62], [1750, 0.86], [1920, 0.88]] as const;

interface StoryWord {
  text: string;
  x: number;
  w: number;
  baseline: number;
  rtl: boolean;
}

/** A pair of lines laid out: one size for both, the words of the first line before those of the second. */
interface StoryLayout {
  px: number;
  fonts: string[];
  words: (StoryWord & { line: number })[];
}

function layoutPair(g: SKRSContext2D, texts: string[], serif: boolean): StoryLayout {
  const width = (line: number, px: number, s: string) => {
    g.font = fontFor(texts[line], px, serif);
    return g.measureText(s).width;
  };
  // A line has one row when it fits at the smallest size, else two; then the pair takes one size.
  const rows: { line: number; words: string[] }[] = [];
  texts.forEach((text, line) => {
    const words = text.split(' ');
    const one = words.length < 2 || width(line, STORY_PX.min, text) <= STORY_MAX_W;
    for (const row of one ? [words] : split2(words, (s) => width(line, STORY_PX.max, s))) rows.push({ line, words: row });
  });
  const widest = Math.max(...rows.map((r) => width(r.line, STORY_PX.max, r.words.join(' '))));
  const px = Math.max(16, Math.min(STORY_PX.max, Math.floor((STORY_PX.max * STORY_MAX_W) / widest)));

  const lineH = px * 1.4;
  const gap = px * 0.6;
  const top = Math.max(STORY_TOP, STORY_MID - (rows.length * lineH + (texts.length - 1) * gap) / 2);
  const words: StoryLayout['words'] = [];
  rows.forEach((row, r) => {
    const rtlLine = isRtl(texts[row.line]);
    const widths = row.words.map((w) => width(row.line, px, w));
    const space = width(row.line, px, ' ');
    const flags = row.words.map((w) => (/\p{L}/u.test(w) ? isRtl(w) : rtlLine));
    let x = (W - widths.reduce((a, b) => a + b, 0) - space * (row.words.length - 1)) / 2;
    const at: number[] = [];
    for (const i of visualOrder(flags, rtlLine)) {
      at[i] = x;
      x += widths[i] + space;
    }
    const baseline = top + r * lineH + row.line * gap + px * 1.05;
    row.words.forEach((text, i) => words.push({ text, x: at[i], w: widths[i], baseline, rtl: flags[i], line: row.line }));
  });
  return { px, fonts: texts.map((t) => fontFor(t, px, serif)), words };
}

/** One still of a pair: every word white with a dark edge, and gold over the part of it already said (`fills`, 0..1). */
function drawPair(g: SKRSContext2D, l: StoryLayout, fills: number[]): void {
  g.clearRect(0, 0, W, STORY_H);
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.lineJoin = 'round';
  const write = (word: StoryLayout['words'][number], how: 'strokeText' | 'fillText') => {
    g.font = l.fonts[word.line];
    g.direction = word.rtl ? 'rtl' : 'ltr';
    g[how](word.text, word.x, word.baseline);
  };
  // All the edges first, so no word's edge lies over its neighbour.
  g.save();
  g.lineWidth = l.px * 0.14;
  g.strokeStyle = STORY_EDGE;
  g.shadowColor = 'rgba(0, 0, 0, 0.6)';
  g.shadowBlur = 8;
  g.shadowOffsetY = 2;
  for (const word of l.words) write(word, 'strokeText');
  g.restore();

  l.words.forEach((word, i) => {
    const fill = fills[i];
    if (fill < 1) {
      g.fillStyle = '#FFFFFF';
      write(word, 'fillText');
    }
    if (fill <= 0) return;
    g.save();
    if (fill < 1) {
      const pad = l.px * 0.2;
      const done = word.w * fill;
      g.beginPath();
      g.rect(word.rtl ? word.x + word.w - done : word.x - pad, word.baseline - l.px * 1.25, done + pad, l.px * 1.8);
      g.clip();
    }
    g.fillStyle = STORY_GOLD;
    write(word, 'fillText');
    g.restore();
  });
}

/**
 * The captions of a "For someone" video as one ffmpeg input (STORY_H tall, overlaid at STORY_Y): a pair of
 * lines at a time, fading in, filling with gold from left to right as it is spoken or sung, and fading out.
 * Undefined without words.
 */
export async function storyCaptions(pairs: { lines: LyricLine[] }[], durationMs: number, dir: string, serif = false): Promise<Overlay | undefined> {
  const total = Math.max(1, Math.round(durationMs));
  const clamp = (ms: number) => Math.min(total, Math.max(0, Math.round(ms)));
  const clean = pairs
    .map((p) => p.lines.map((l) => ({ ...l, text: l.text.normalize('NFC').replace(/\s+/g, ' ').trim() })).filter((l) => l.text))
    .filter((lines) => lines.length);
  if (!clean.length) return undefined;
  registerFonts();
  const measure = createCanvas(W, STORY_H).getContext('2d');

  // What is on screen when: a still (undefined: nothing) up to `end`, back to back.
  const track: { still?: number; end: number }[] = [];
  const stills: { layout: StoryLayout; fills: number[]; alpha: number }[] = [];
  let cursor = 0;
  const add = (end: number, still?: number) => {
    if (end <= cursor) return;
    track.push({ still, end });
    cursor = end;
  };
  for (const [i, lines] of clean.entries()) {
    const next = clean[i + 1];
    const show = Math.max(cursor, clamp(lines[0].startMs - STORY_LEAD_MS));
    const end = Math.max(...lines.map((l) => l.endMs));
    // The next pair may cut the wait short, never the last word.
    const hide = Math.min(clamp(end + STORY_HOLD_MS), next ? clamp(Math.max(end + STORY_FADE_OUT_MS, next[0].startMs - STORY_LEAD_MS)) : total);
    if (hide <= show) continue;
    add(show);
    const layout = layoutPair(measure, lines.map((l) => l.text), serif);
    // Every word of the pair with its times, in the layout's order (a line with no times fills at once).
    const times = lines.flatMap((line): WordTiming[] => {
      const timed = wordTimings(line);
      const words = line.text.split(' ');
      return timed.length === words.length ? timed : words.map((text) => ({ text, startMs: line.startMs, endMs: line.startMs, midi: null, parts: [] }));
    });
    const fillsAt = (ms: number) =>
      times.map((w) => {
        if (ms >= w.endMs) return 1;
        if (ms <= w.startMs) return 0;
        const part = partProgress(w, ms);
        return Math.max(0, (part.index + part.frac) / Math.max(1, w.parts.length));
      });
    const fadeIn = Math.min(STORY_FADE_IN_MS, (hide - show) / 3);
    const fadeOut = Math.min(STORY_FADE_OUT_MS, (hide - show) / 3);
    let shown = '';
    for (let at = show; at < hide; ) {
      const fading = at < show + fadeIn || at >= hide - fadeOut;
      const until = fading ? Math.min(hide, at + STORY_FADE_STEP_MS) : Math.min(hide - fadeOut, at + STORY_STEP_MS);
      const mid = (at + until) / 2;
      const alpha = Math.round(Math.min(1, (mid - show) / fadeIn, (hide - mid) / fadeOut) * 8) / 8;
      const fills = fillsAt(mid);
      const key = `${alpha}:${fills.map((f, k) => Math.round((f * layout.words[k].w) / 8)).join()}`;
      if (key !== shown) {
        add(at, stills.length - 1);
        stills.push({ layout, fills, alpha });
        shown = key;
      }
      // Every word gold and shown in full: one picture holds until the pair fades.
      at = !fading && fills.every((f) => f >= 1) ? hide - fadeOut : until;
    }
    add(hide, stills.length - 1);
  }
  add(total);

  const file = (still: number | undefined) => join(dir, still === undefined ? 'story-blank.png' : `story-${String(still).padStart(5, '0')}.png`);
  await savePng(createCanvas(W, STORY_H), file(undefined));
  let next = 0;
  await Promise.all(
    Array.from({ length: STORY_AT_ONCE }, async () => {
      const canvas = createCanvas(W, STORY_H);
      const g = canvas.getContext('2d');
      // A fading pair is drawn whole first and laid on at its strength, so its edge and fill fade as one.
      const whole = createCanvas(W, STORY_H);
      const wholeG = whole.getContext('2d');
      while (next < stills.length) {
        const i = next++;
        const { layout, fills, alpha } = stills[i];
        if (alpha >= 1) drawPair(g, layout, fills);
        else {
          drawPair(wholeG, layout, fills);
          g.clearRect(0, 0, W, STORY_H);
          g.globalAlpha = alpha;
          g.drawImage(whole, 0, 0);
          g.globalAlpha = 1;
        }
        await savePng(canvas, file(i));
      }
    }),
  );

  // The concat demuxer plays the last file for no time unless it is listed again.
  const body = track.map((t, i) => `file ${quote(file(t.still))}\nduration ${sec(t.end - (track[i - 1]?.end ?? 0))}\n`).join('');
  const list = join(dir, 'story.ffconcat');
  await writeFile(list, `ffconcat version 1.0\n${body}file ${quote(file(track[track.length - 1].still))}\n`);
  return { inputArgs: ['-protocol_whitelist', 'file', '-f', 'concat', '-safe', '0', '-i', list], x: 0, y: STORY_Y };
}

/** A "For someone" video's shading as a 1080x1920 PNG: the backdrop darkens towards the top and, more, the bottom. */
export async function storyShade(dir: string): Promise<string> {
  const canvas = createCanvas(W, H);
  const g = canvas.getContext('2d');
  const shade = g.createLinearGradient(0, 0, 0, H);
  for (const [y, alpha] of STORY_SHADE) shade.addColorStop(y / H, `rgba(0, 0, 0, ${alpha})`);
  g.fillStyle = shade;
  g.fillRect(0, 0, W, H);
  return savePng(canvas, join(dir, 'shade.png'));
}

/**
 * The title of a "For someone" video, a 1080xSTORY_TITLE_H PNG kept at the top for the whole of it: big and
 * gold with a dark red edge, and a thin line under it.
 */
export async function storyBanner(headline: string, dir: string, serif = false): Promise<string> {
  registerFonts();
  const canvas = createCanvas(W, STORY_TITLE_H);
  const g = canvas.getContext('2d');
  const text = headline.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (text) {
    const font = (px: number) => fontFor(text, px, serif);
    const fitted = fit(g, text.split(' '), W - 80, { max: 84, oneMin: 60, min: 46 }, font);
    const px = fitted.rows.length > 1 ? Math.min(60, fitted.px) : fitted.px;
    const lineH = px * 1.3;
    const top = fitted.rows.length > 1 ? 60 : 90;
    g.font = font(px);
    g.direction = isRtl(text) ? 'rtl' : 'ltr';
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.lineJoin = 'round';
    const strings = fitted.rows.map((r) => r.join(' '));
    g.save();
    g.lineWidth = px * 0.13;
    g.strokeStyle = '#3A0A0E';
    g.shadowColor = 'rgba(0, 0, 0, 0.55)';
    g.shadowBlur = 10;
    g.shadowOffsetY = 3;
    strings.forEach((s, i) => g.strokeText(s, W / 2, top + i * lineH + px));
    g.restore();
    g.fillStyle = STORY_TITLE_GOLD;
    strings.forEach((s, i) => g.fillText(s, W / 2, top + i * lineH + px));
    g.fillStyle = 'rgba(255, 255, 255, 0.85)';
    g.fillRect(W / 2 - 150, top + strings.length * lineH + px * 0.28, 300, 3);
  }
  return savePng(canvas, join(dir, 'banner.png'));
}

// ---- Dedication ----

/** The dedication strip: across the top of the frame, below where phones put their own buttons. */
export const DEDICATION_H = 300;
export const DEDICATION_Y = 150;
export { dedicationLine };

/**
 * Who the video is for, as a transparent 1080xDEDICATION_H PNG shown for the whole video: the For / From
 * line, then the message in up to two smaller lines, centred on a soft dark glow. Undefined when there is
 * nothing to say.
 */
export async function dedicationCard(d: VideoDedication, dir: string, serif = false): Promise<string | undefined> {
  const line = dedicationLine(d).normalize('NFC').replace(/\s+/g, ' ');
  const message = (d.message ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!line && !message && !(d.headline ?? '').trim()) return undefined;
  registerFonts();
  const canvas = createCanvas(W, DEDICATION_H);
  const g = canvas.getContext('2d');
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';

  /** Rows of text, top down: each with its font, size and colour; `rule` is the thin line under the headline. */
  const rows: { text: string; font: (px: number) => string; px: number; color: string; rtl: boolean; rule?: boolean }[] = [];
  const headline = (d.headline ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  if (headline) {
    const font = (px: number) => fontFor(headline, px, serif);
    const { px, rows: r } = fit(g, headline.split(' '), W - 160, { max: 52, oneMin: 40, min: 40 }, font);
    for (const words of r) rows.push({ text: words.join(' '), font, px, color: HEADLINE_GOLD, rtl: isRtl(headline) });
    rows.push({ text: '', font, px: 0, color: HEADLINE_GOLD, rtl: false, rule: true });
  }
  if (line) {
    const font = (px: number) => fontFor(line, px, serif);
    const { px, rows: r } = fit(g, line.split(' '), W - 200, { max: headline ? 38 : 46, oneMin: 34, min: 30 }, font);
    for (const words of r) rows.push({ text: words.join(' '), font, px, color: 'rgba(255, 255, 255, 0.95)', rtl: isRtl(line) });
  }
  if (message) {
    const font = (px: number) => fontFor(message, px, serif);
    const { px, rows: r } = fit(g, message.split(' '), W - 220, { max: headline ? 34 : 40, oneMin: 34, min: 28 }, font);
    for (const words of r) rows.push({ text: words.join(' '), font, px, color: 'rgba(255, 255, 255, 0.8)', rtl: isRtl(message) });
  }

  const gap = 12;
  const heightOf = (r: (typeof rows)[number], k: number) => (r.rule ? 2 : r.px * 1.35 * k);
  const totalOf = (k: number) => rows.reduce((a, r) => a + heightOf(r, k), 0) + gap * (rows.length - 1);
  // Everything must fit the strip: with a headline and long text, the sizes shrink together.
  const k = totalOf(1) > DEDICATION_H - 12 ? (DEDICATION_H - 12 - gap * (rows.length - 1)) / (totalOf(1) - gap * (rows.length - 1)) : 1;
  let y = Math.max(0, (DEDICATION_H - totalOf(k)) / 2);
  for (const r of rows) {
    if (r.rule) {
      const grad = g.createLinearGradient(W / 2 - 160, 0, W / 2 + 160, 0);
      grad.addColorStop(0, 'rgba(242, 193, 78, 0)');
      grad.addColorStop(0.5, rgba(HEADLINE_GOLD, 0.95));
      grad.addColorStop(1, 'rgba(242, 193, 78, 0)');
      g.fillStyle = grad;
      g.fillRect(W / 2 - 160, y, 320, 2);
      y += 2 + gap;
      continue;
    }
    const px = Math.max(16, Math.floor(r.px * k));
    const baseline = y + px * 1.05;
    g.font = r.font(px);
    g.direction = r.rtl ? 'rtl' : 'ltr';
    // Glow first, so the words read on a bright photo.
    g.save();
    g.shadowColor = 'rgba(8, 6, 14, 0.75)';
    g.shadowBlur = 22;
    g.shadowOffsetY = 2;
    g.fillStyle = 'rgba(8, 6, 14, 0.5)';
    g.fillText(r.text, W / 2, baseline);
    g.restore();
    g.fillStyle = r.color;
    g.fillText(r.text, W / 2, baseline);
    y += heightOf(r, k) + gap;
  }
  return savePng(canvas, join(dir, 'dedication.png'));
}

// ---- Credit card ----

/**
 * The closing credit: a transparent 1080x1920 PNG with a dark scrim over the whole frame and the lines
 * centred, the first in gold and the rest white. In a story (`story`) they are bigger and edged, its gold.
 * Undefined when there are no lines.
 */
export async function creditCard(lines: string[], dir: string, story = false): Promise<string | undefined> {
  const texts = lines.map((l) => l.normalize('NFC').replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!texts.length) return undefined;
  registerFonts();
  const canvas = createCanvas(W, H);
  const g = canvas.getContext('2d');
  g.fillStyle = 'rgba(6, 4, 10, 0.62)';
  g.fillRect(0, 0, W, H);
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const rows = texts.map((text, i) => {
    const font = (px: number) => fontFor(text, px);
    const { px, rows: r } = fit(g, text.split(' '), W - 160, { max: i === 0 ? 56 : story ? 54 : 46, oneMin: 36, min: 30 }, font);
    return { font, px, strings: r.map((w) => w.join(' ')), rtl: isRtl(text), color: i > 0 ? '#FFFFFF' : story ? STORY_TITLE_GOLD : HEADLINE_GOLD };
  });
  const gap = 36;
  const heights = rows.map((r) => r.px * 1.4 * r.strings.length);
  let y = (H - (heights.reduce((a, b) => a + b, 0) + gap * (rows.length - 1))) / 2;
  for (const [i, r] of rows.entries()) {
    g.font = r.font(r.px);
    g.direction = r.rtl ? 'rtl' : 'ltr';
    g.fillStyle = r.color;
    g.lineWidth = r.px * 0.14;
    g.lineJoin = 'round';
    g.strokeStyle = STORY_EDGE;
    r.strings.forEach((s, j) => {
      const baseline = y + j * r.px * 1.4 + r.px * 1.05;
      if (story) g.strokeText(s, W / 2, baseline);
      g.fillText(s, W / 2, baseline);
    });
    y += heights[i] + gap;
  }
  return savePng(canvas, join(dir, 'credit.png'));
}
