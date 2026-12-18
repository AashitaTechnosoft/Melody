/**
 * Draws a shayari card: a drawn background (or the user's photo), the lines in a poet's font, the pen name
 * and the meanings of hard words. Used for the picture and, line by line, for the video. Browser only.
 */

import { isRtl, type ShayariGloss, type ShayariLanguage, type ShayariTheme } from "@songmate/shared";
import { drawPhoto, isLight, makeCanvas, PICTURE_SHAPES, shadePicture, wrapText, type PictureShape } from "@/lib/lyricPicture";
import { fontFor, fontStack, loadShayariFont, SHAYARI_FONTS, type ShayariFontId } from "@/lib/shayariFonts";
import { tr } from "@/lib/words";
import {
  colorOf,
  drawPanel,
  drawRow,
  FAKE_BOLD,
  highlightSpans,
  isLineIndex,
  makeMeasure,
  PANEL_PAD,
  panelLook,
  placeBlock,
  readBackdrop,
  readColor,
  readMarks,
  readPlace,
  richLine,
  rowWidth,
  spansOf,
  wrapRich,
  type Backdrop,
  type Box,
  type FontOf,
  type Place,
  type RichLine,
  type Row,
  type Span,
  type TextMark,
} from "@/lib/pictureText";

/** The `line` of a mark on the title; the lines' own are their indexes. */
export const TITLE_LINE = -1;
const isMarkLine = (v: unknown): v is number => v === TITLE_LINE || isLineIndex(v);
/** How the title looks before the user styles it: bold, in the title's weight. */
export const titleSpans = (title: string): Span[] => [{ start: 0, end: title.trim().length, bold: true }];

export type ShayariBackground = "night" | "rose" | "sunset" | "parchment" | "rain" | "sea" | "mehfil" | "plain" | "photo";
export type ShayariOrnament = "none" | "line" | "flourish" | "stars";
export type ShayariAlign = "center" | "start";
export type SongLength = 15 | 30 | 60;
export const SONG_LENGTHS: SongLength[] = [15, 30, 60];

/** How a card looks. Saved with the shayari as JSON (photos stay on the device). */
export interface ShayariDesign {
  v: 1;
  background: ShayariBackground;
  /** Where the stars, petals and raindrops fall. */
  seed: number;
  font: ShayariFontId;
  /** Text size, 60 to 100: a share of the biggest that fits. */
  size: number;
  align: ShayariAlign;
  shape: PictureShape;
  showTitle: boolean;
  /** The meanings of hard words, at the foot of the card. */
  meanings: boolean;
  ornament: ShayariOrnament;
  /** Who it is for, just the name ("Ammi"): the card writes "Ammi ke naam" in the shayari's language. */
  dedication: string;
  /** Who it is from, just the name; the pen name to start with. The card puts "— " before it. */
  signature: string;
  /** The To and From names' size, in % of their usual size. */
  nameSize: number;
  blur: number;
  light: number;
  focus: { x: number; y: number };
  /** The part of the song that plays with it, for the video. */
  song: { startMs: number; lengthSec: SongLength } | null;
  /** The words' colour; null: what suits the background. */
  color: string | null;
  /** Where the middle of the words is, as a share of the card's width and height; null: centred. Used on a photo. */
  pos: Place | null;
  /** Behind the words on a photo: nothing, or a solid panel of `backdropColor`. */
  backdrop: Backdrop;
  backdropColor: string;
  /** Words the user styled; `line` is the index in the lines, or TITLE_LINE for the title. */
  marks: TextMark[];
  /** The AI's special words in the accent colour, when it picked any. */
  highlights: boolean;
  /** On a photo: the stored photo it was made with (POST /api/photos), so any device can open it. Null: one chosen on this device. */
  photoUrl: string | null;
}

export const DEFAULT_PANEL = "#111114";

/** The drawn backgrounds, with a CSS look-alike for their buttons. */
/** A picker option whose label is looked up when read (area "shayariParts", key = id), so it follows the language on screen. */
function option<I extends "night" | "rose" | "sunset" | "parchment" | "rain" | "sea" | "mehfil" | "plain" | "flourish" | "line" | "stars" | "none", R extends object>(id: I, rest: R) {
  return {
    id,
    ...rest,
    get label() {
      return tr("shayariParts", id);
    },
  };
}

export const BACKGROUNDS: { id: Exclude<ShayariBackground, "photo">; readonly label: string; swatch: string }[] = [
  option("night", { swatch: "linear-gradient(160deg,#0b1026,#1b2550 55%,#2c1f4a)" }),
  option("rose", { swatch: "linear-gradient(135deg,#fde2e4,#f8b4c0 55%,#e98aa0)" }),
  option("sunset", { swatch: "linear-gradient(180deg,#2b1055,#7a2d6b 45%,#e2595b 75%,#f7a35c)" }),
  option("parchment", { swatch: "radial-gradient(circle,#f3e7cb,#c9a979)" }),
  option("rain", { swatch: "linear-gradient(170deg,#1f2a3a,#3d5068 50%,#56708c)" }),
  option("sea", { swatch: "linear-gradient(180deg,#13233f,#3f6e8c 55%,#f0b77d 74%,#1d4e6b 76%,#0b2436)" }),
  option("mehfil", { swatch: "radial-gradient(circle,#7a1626,#3a0710)" }),
  option("plain", { swatch: "#fbf8f3" }),
];

export const ORNAMENTS: { id: ShayariOrnament; readonly label: string }[] = [
  option("flourish", {}),
  option("line", {}),
  option("stars", {}),
  option("none", {}),
];

const BY_THEME: Record<ShayariTheme, Exclude<ShayariBackground, "photo">> = {
  auto: "night",
  love: "rose",
  heartbreak: "rain",
  missing: "night",
  friendship: "sunset",
  life: "sea",
  motivation: "sunset",
  mother: "parchment",
  spiritual: "mehfil",
  nature: "rain",
  attitude: "night",
  funny: "plain",
  wishes: "mehfil",
};

const newSeed = () => Math.floor(Math.random() * 2 ** 31);

export function defaultDesign(language: ShayariLanguage, theme: ShayariTheme, penName: string): ShayariDesign {
  return {
    v: 1,
    background: BY_THEME[theme],
    seed: newSeed(),
    font: fontFor(language, undefined),
    size: 100,
    align: "center",
    shape: "portrait",
    showTitle: true,
    meanings: true,
    ornament: "flourish",
    dedication: "",
    signature: penName.trim(),
    nameSize: 100,
    blur: 20,
    light: 35,
    focus: { x: 0.5, y: 0.5 },
    song: null,
    color: null,
    pos: null,
    backdrop: "none",
    backdropColor: DEFAULT_PANEL,
    marks: [],
    highlights: true,
    photoUrl: null,
  };
}

const oneOf = <T extends string | number>(list: readonly T[], v: unknown, fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);
const num = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const text = (v: unknown, max: number, fallback: string) => (typeof v === "string" ? v.slice(0, max) : fallback);

/** A saved design, checked field by field: anything missing or odd gets its default. */
export function readDesign(raw: Record<string, unknown> | null | undefined, language: ShayariLanguage, theme: ShayariTheme, penName: string): ShayariDesign {
  const d = defaultDesign(language, theme, penName);
  if (!raw || raw.v !== 1) return d;
  const focus = (raw.focus ?? {}) as Record<string, unknown>;
  const song = raw.song as Record<string, unknown> | null | undefined;
  return {
    v: 1,
    background: oneOf(["night", "rose", "sunset", "parchment", "rain", "sea", "mehfil", "plain", "photo"], raw.background, d.background),
    seed: num(raw.seed, 0, 2 ** 31, d.seed),
    font: fontFor(language, typeof raw.font === "string" ? raw.font : undefined),
    size: num(raw.size, 60, 100, d.size),
    align: oneOf(["center", "start"], raw.align, d.align),
    shape: oneOf(["square", "portrait", "story"], raw.shape, d.shape),
    showTitle: typeof raw.showTitle === "boolean" ? raw.showTitle : d.showTitle,
    meanings: typeof raw.meanings === "boolean" ? raw.meanings : d.meanings,
    ornament: oneOf(["none", "line", "flourish", "stars"], raw.ornament, d.ornament),
    dedication: text(raw.dedication, 60, ""),
    // Older designs kept the dash in the name.
    signature: text(raw.signature, 60, d.signature).replace(/^\s*[—–-]\s*/, ""),
    nameSize: num(raw.nameSize, NAME_SIZES[0], NAME_SIZES[1], d.nameSize),
    blur: num(raw.blur, 0, 100, d.blur),
    light: num(raw.light, 0, 100, d.light),
    focus: { x: num(focus.x, 0, 1, 0.5), y: num(focus.y, 0, 1, 0.5) },
    song: song ? { startMs: num(song.startMs, 0, 3_600_000, 0), lengthSec: oneOf(SONG_LENGTHS, song.lengthSec, 30) } : null,
    color: readColor(raw.color),
    pos: readPlace(raw.pos),
    backdrop: readBackdrop(raw.backdrop),
    backdropColor: readColor(raw.backdropColor) ?? DEFAULT_PANEL,
    marks: readMarks(raw.marks, isMarkLine),
    highlights: typeof raw.highlights === "boolean" ? raw.highlights : true,
    photoUrl: typeof raw.photoUrl === "string" && /^https?:\/\//.test(raw.photoUrl) && raw.photoUrl.length <= 2048 ? raw.photoUrl : null,
  };
}

/** The words on the card. */
export interface CardWords {
  title: string;
  lines: string[];
  glossary: ShayariGloss[];
  language: ShayariLanguage;
  /** The AI's special words or phrases, each copied from a line. */
  highlights: string[];
}

/** Every letter the card shows, so the font files for them are fetched. */
const allText = (w: CardWords, d: ShayariDesign) => [w.title, ...w.lines, ...w.glossary.flatMap((g) => [g.word, g.meaning]), d.dedication, d.signature].join(" ");

/** Fetches the card's font. Draw only after this, or the letters come out in another font. */
export const cardFontReady = (w: CardWords, d: ShayariDesign) => loadShayariFont(d.font, allText(w, d));

// ---------------------------------------------------------------------------------------------------------
// Backgrounds

interface Look {
  ink: string;
  accent: string;
  /** Behind the letters, so they stand out. */
  shadow: string;
  shadowBlur: number;
}

const DARK = (accent: string, ink = "#fdf6e8"): Look => ({ ink, accent, shadow: "rgba(0,0,0,0.5)", shadowBlur: 18 });
const LIGHT = (ink: string, accent: string): Look => ({ ink, accent, shadow: "rgba(255,255,255,0.55)", shadowBlur: 10 });

/** A small fast random number source, the same every time for one seed. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rand = () => number;
type Ctx = CanvasRenderingContext2D;

function fillGradient(ctx: Ctx, w: number, h: number, stops: [number, string][], x1 = 0, y1 = 0, x2 = 0, y2 = h) {
  const g = ctx.createLinearGradient(x1, y1, x2, y2);
  for (const [at, color] of stops) g.addColorStop(at, color);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

/** Draws on a canvas of its own (for cut-outs), then onto `ctx`. */
function layer(ctx: Ctx, w: number, h: number, paint: (l: Ctx) => void) {
  const c = makeCanvas(Math.ceil(w), Math.ceil(h));
  paint(c.getContext("2d")!);
  ctx.drawImage(c, 0, 0, w, h);
}

function dot(ctx: Ctx, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/** A point that keeps clear of the middle of the card, where the words are. */
function nearEdge(rand: Rand, w: number, h: number) {
  const side = Math.floor(rand() * 4);
  const along = rand();
  const depth = Math.pow(rand(), 1.6) * 0.2;
  if (side === 0) return { x: along * w, y: depth * h };
  if (side === 1) return { x: along * w, y: (1 - depth) * h };
  if (side === 2) return { x: depth * w, y: along * h };
  return { x: (1 - depth) * w, y: along * h };
}

function night(ctx: Ctx, w: number, h: number, rand: Rand) {
  fillGradient(ctx, w, h, [
    [0, "#0b1026"],
    [0.55, "#1b2550"],
    [1, "#2c1f4a"],
  ]);
  for (let i = 0; i < 160; i++) {
    ctx.fillStyle = `rgba(255,248,230,${0.25 + rand() * 0.65})`;
    dot(ctx, rand() * w, rand() * h * 0.9, 0.5 + Math.pow(rand(), 3) * 2.4);
  }
  // A few that sparkle.
  ctx.strokeStyle = "rgba(255,244,214,0.8)";
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 7; i++) {
    const x = rand() * w;
    const y = rand() * h * 0.8;
    const r = 6 + rand() * 8;
    ctx.beginPath();
    ctx.moveTo(x - r, y);
    ctx.lineTo(x + r, y);
    ctx.moveTo(x, y - r);
    ctx.lineTo(x, y + r);
    ctx.stroke();
  }
  // The crescent, in a top corner.
  const r = w * 0.075;
  const x = rand() < 0.5 ? w * 0.2 : w * 0.8;
  const y = h * 0.1 + r;
  const glow = ctx.createRadialGradient(x, y, r * 0.6, x, y, r * 3.2);
  glow.addColorStop(0, "rgba(255,236,190,0.28)");
  glow.addColorStop(1, "rgba(255,236,190,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(x - r * 4, y - r * 4, r * 8, r * 8);
  layer(ctx, w, h, (l) => {
    l.fillStyle = "#f6e7b8";
    dot(l, x, y, r);
    l.globalCompositeOperation = "destination-out";
    dot(l, x + r * 0.45, y - r * 0.25, r * 0.88);
  });
}

function petal(ctx: Ctx, x: number, y: number, r: number, turn: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.bezierCurveTo(r * 0.95, -r * 0.6, r * 0.6, r * 0.7, 0, r);
  ctx.bezierCurveTo(-r * 0.6, r * 0.7, -r * 0.95, -r * 0.6, 0, -r);
  ctx.fill();
  ctx.restore();
}

function rose(ctx: Ctx, w: number, h: number, rand: Rand) {
  fillGradient(
    ctx,
    w,
    h,
    [
      [0, "#fde2e4"],
      [0.55, "#f8c3cc"],
      [1, "#ef9fb2"],
    ],
    0,
    0,
    w,
    h,
  );
  const colors = ["#e05a7a", "#f28fa5", "#c93a5e", "#ffd1dc", "#b8284d"];
  for (let i = 0; i < 34; i++) {
    const { x, y } = nearEdge(rand, w, h);
    ctx.globalAlpha = 0.35 + rand() * 0.45;
    ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
    petal(ctx, x, y, 18 + rand() * 34, rand() * Math.PI * 2);
  }
  ctx.globalAlpha = 1;
  const soft = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.45);
  soft.addColorStop(0, "rgba(255,240,243,0.55)");
  soft.addColorStop(1, "rgba(255,240,243,0)");
  ctx.fillStyle = soft;
  ctx.fillRect(0, 0, w, h);
}

function sunset(ctx: Ctx, w: number, h: number, rand: Rand) {
  fillGradient(ctx, w, h, [
    [0, "#2b1055"],
    [0.45, "#7a2d6b"],
    [0.75, "#e2595b"],
    [1, "#f7a35c"],
  ]);
  const r = w * 0.2;
  const x = w * (0.35 + rand() * 0.3);
  const y = h * 0.86;
  layer(ctx, w, h, (l) => {
    const g = l.createLinearGradient(0, y - r, 0, y + r);
    g.addColorStop(0, "#ffe08a");
    g.addColorStop(1, "#ff7a59");
    l.fillStyle = g;
    l.globalAlpha = 0.85;
    dot(l, x, y, r);
    // Stripes across the lower half of the sun.
    l.globalCompositeOperation = "destination-out";
    for (let i = 0; i < 6; i++) l.fillRect(x - r, y - r * 0.05 + i * r * 0.2, r * 2, 3 + i * 2.5);
  });
  ctx.fillStyle = "#2a0f3a";
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.moveTo(0, h);
  const base = h * 0.93;
  const phase = rand() * Math.PI * 2;
  for (let px = 0; px <= w; px += 12) ctx.lineTo(px, base + Math.sin(px / (w * 0.18) + phase) * h * 0.02 - Math.sin(px / (w * 0.5)) * h * 0.02);
  ctx.lineTo(w, h);
  ctx.fill();
  ctx.globalAlpha = 0.6;
  ctx.strokeStyle = "#2a0f3a";
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  for (let i = 0; i < 5; i++) {
    const bx = w * (0.12 + rand() * 0.76);
    const by = h * (0.08 + rand() * 0.14);
    const s = 10 + rand() * 12;
    ctx.beginPath();
    ctx.moveTo(bx - s, by - s * 0.4);
    ctx.quadraticCurveTo(bx - s * 0.4, by - s * 0.5, bx, by);
    ctx.quadraticCurveTo(bx + s * 0.4, by - s * 0.5, bx + s, by - s * 0.4);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function parchment(ctx: Ctx, w: number, h: number, rand: Rand) {
  ctx.fillStyle = "#f1e4c6";
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 6; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const r = 120 + rand() * 260;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, "rgba(160,120,60,0.08)");
    g.addColorStop(1, "rgba(160,120,60,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 1800; i++) {
    ctx.fillStyle = `rgba(110,80,40,${0.03 + rand() * 0.09})`;
    ctx.fillRect(rand() * w, rand() * h, 1 + rand() * 2, 1 + rand() * 2);
  }
  const edge = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.55);
  edge.addColorStop(0, "rgba(120,80,30,0)");
  edge.addColorStop(1, "rgba(120,80,30,0.45)");
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(122,84,40,0.55)";
  ctx.lineWidth = 2;
  ctx.strokeRect(40, 40, w - 80, h - 80);
  ctx.lineWidth = 1;
  ctx.strokeRect(52, 52, w - 104, h - 104);
}

function rain(ctx: Ctx, w: number, h: number, rand: Rand) {
  fillGradient(ctx, w, h, [
    [0, "#1f2a3a"],
    [0.5, "#3d5068"],
    [1, "#56708c"],
  ]);
  for (let i = 0; i < 22; i++) {
    ctx.fillStyle = `rgba(200,225,255,${0.04 + rand() * 0.1})`;
    dot(ctx, rand() * w, rand() * h, 20 + rand() * 80);
  }
  ctx.lineCap = "round";
  for (let i = 0; i < 240; i++) {
    const x = rand() * (w + 200) - 100;
    const y = rand() * h;
    const len = 20 + rand() * 60;
    ctx.strokeStyle = `rgba(220,235,255,${0.12 + rand() * 0.3})`;
    ctx.lineWidth = 1 + rand() * 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - len * 0.22, y + len);
    ctx.stroke();
  }
  // Drops on the glass.
  for (let i = 0; i < 40; i++) {
    const { x, y } = nearEdge(rand, w, h);
    const r = 3 + rand() * 7;
    ctx.fillStyle = "rgba(230,242,255,0.22)";
    dot(ctx, x, y, r);
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    dot(ctx, x - r * 0.35, y - r * 0.35, r * 0.3);
  }
}

function sea(ctx: Ctx, w: number, h: number, rand: Rand) {
  const horizon = h * 0.76;
  fillGradient(ctx, w, horizon, [
    [0, "#13233f"],
    [0.6, "#3f6e8c"],
    [1, "#f0b77d"],
  ]);
  const water = ctx.createLinearGradient(0, horizon, 0, h);
  water.addColorStop(0, "#1d4e6b");
  water.addColorStop(1, "#0b2436");
  ctx.fillStyle = water;
  ctx.fillRect(0, horizon, w, h - horizon);
  // The moon low over the water, and its light on the waves.
  const mx = w * (0.3 + rand() * 0.4);
  const glow = ctx.createRadialGradient(mx, horizon, 0, mx, horizon, w * 0.35);
  glow.addColorStop(0, "rgba(255,226,176,0.45)");
  glow.addColorStop(1, "rgba(255,226,176,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#ffe8c2";
  dot(ctx, mx, horizon - w * 0.05, w * 0.045);
  for (let y = horizon + 8; y < h; y += 10 + (y - horizon) * 0.05) {
    const spread = 30 + (y - horizon) * 0.5;
    const width = 10 + rand() * spread;
    ctx.fillStyle = `rgba(255,226,176,${0.5 * (1 - (y - horizon) / (h - horizon)) + 0.05})`;
    ctx.fillRect(mx - spread / 2 + rand() * (spread - width), y, width, 2.5);
  }
  ctx.strokeStyle = "rgba(255,255,255,0.1)";
  ctx.lineWidth = 2;
  for (let i = 0; i < 9; i++) {
    const y = horizon + 20 + i * ((h - horizon) / 9);
    const phase = rand() * 10;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 10) ctx.lineTo(x, y + Math.sin(x / 40 + phase) * (2 + i * 0.6));
    ctx.stroke();
  }
}

function motif(ctx: Ctx, x: number, y: number, r: number) {
  for (let i = 0; i < 8; i++) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((i * Math.PI) / 4);
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.55, r * 0.18, r * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  dot(ctx, x, y, r * 0.2);
}

function mehfil(ctx: Ctx, w: number, h: number) {
  const g = ctx.createRadialGradient(w / 2, h * 0.45, 0, w / 2, h / 2, Math.hypot(w, h) * 0.6);
  g.addColorStop(0, "#7a1626");
  g.addColorStop(1, "#33060e");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // A jaali of small diamonds.
  ctx.fillStyle = "rgba(226,182,92,0.08)";
  for (let y = 0; y < h + 40; y += 40)
    for (let x = (y / 40) % 2 ? 20 : 0; x < w + 40; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, y - 6);
      ctx.lineTo(x + 6, y);
      ctx.lineTo(x, y + 6);
      ctx.lineTo(x - 6, y);
      ctx.fill();
    }
  const gold = "#d9ac55";
  ctx.strokeStyle = gold;
  ctx.lineWidth = 4;
  ctx.strokeRect(36, 36, w - 72, h - 72);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(52, 52, w - 104, h - 104);
  ctx.fillStyle = gold;
  for (const [x, y] of [
    [52, 52],
    [w - 52, 52],
    [52, h - 52],
    [w - 52, h - 52],
  ])
    motif(ctx, x, y, 34);
}

function plain(ctx: Ctx, w: number, h: number) {
  ctx.fillStyle = "#fbf8f3";
  ctx.fillRect(0, 0, w, h);
}

const PAINT: Record<Exclude<ShayariBackground, "photo">, { paint: (ctx: Ctx, w: number, h: number, rand: Rand) => void; look: Look }> = {
  night: { paint: night, look: DARK("#f1c96b") },
  rose: { paint: rose, look: LIGHT("#4a1026", "#a3123a") },
  sunset: { paint: sunset, look: DARK("#ffd59a", "#fff6ec") },
  parchment: { paint: parchment, look: LIGHT("#3a2615", "#8a4b20") },
  rain: { paint: rain, look: DARK("#a9d4ff", "#f2f7ff") },
  sea: { paint: sea, look: DARK("#ffe2b0", "#ffffff") },
  mehfil: { paint: mehfil, look: DARK("#e2b65c", "#fbe9c6") },
  plain: { paint: plain, look: { ink: "#1f1a17", accent: "#b3123f", shadow: "transparent", shadowBlur: 0 } },
};

/** Paints the background on a canvas of the output's size, and says which colours go on it. */
function paintBackground(design: ShayariDesign, photo: ImageBitmap | null, w: number, h: number, scale: number): { canvas: HTMLCanvasElement; look: Look } {
  const canvas = makeCanvas(Math.round(w * scale), Math.round(h * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);
  if (design.background !== "photo" || !photo) {
    const kind = design.background === "photo" ? "night" : design.background;
    PAINT[kind].paint(ctx, w, h, seeded(design.seed));
    return { canvas, look: PAINT[kind].look };
  }
  drawPhoto(ctx, photo, design.focus, design.blur, w, h);
  shadePicture(ctx, design.light, w, h);
  const light = isLight(canvas);
  return {
    canvas,
    look: light ? { ink: "#1d1d1f", accent: "#9c1238", shadow: "rgba(255,255,255,0.75)", shadowBlur: 22 } : { ink: "#ffffff", accent: "#ffd54a", shadow: "rgba(0,0,0,0.6)", shadowBlur: 22 },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Ornaments

function drawOrnament(ctx: Ctx, kind: ShayariOrnament, x: number, y: number, color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.5;
  ctx.lineCap = "round";
  if (kind === "line") {
    ctx.beginPath();
    ctx.moveTo(x - 110, y);
    ctx.lineTo(x - 16, y);
    ctx.moveTo(x + 16, y);
    ctx.lineTo(x + 110, y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, y - 9);
    ctx.lineTo(x + 9, y);
    ctx.lineTo(x, y + 9);
    ctx.lineTo(x - 9, y);
    ctx.fill();
  } else if (kind === "flourish") {
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x + s * 14, y);
      ctx.bezierCurveTo(x + s * 50, y - 22, x + s * 80, y + 22, x + s * 120, y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x + s * 40, y - 4);
      ctx.quadraticCurveTo(x + s * 52, y - 22, x + s * 66, y - 14);
      ctx.stroke();
      dot(ctx, x + s * 124, y, 3.5);
    }
    dot(ctx, x, y, 6);
  } else if (kind === "stars") {
    for (const [dx, r] of [
      [-46, 8],
      [0, 13],
      [46, 8],
    ]) {
      const cx = x + dx;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4 - Math.PI / 2;
        const d = i % 2 ? r * 0.35 : r;
        ctx.lineTo(cx + Math.cos(a) * d, y + Math.sin(a) * d);
      }
      ctx.fill();
    }
  }
  ctx.restore();
}

const ORNAMENT_HEIGHT = 44;

// ---------------------------------------------------------------------------------------------------------
// The card

/** Something written on the card: one or more rows, or the ornament. */
interface Block {
  rows: string[];
  /** A line of the shayari: its words, each with its own look, and how they break into rows. */
  rich?: { line: RichLine; rows: Row[] };
  /** Drawn in the title's weights. */
  title?: true;
  size: number;
  weight: number;
  lineHeight: number;
  color: string;
  alpha: number;
  align: CanvasTextAlign;
  /** Its turn to appear in the video. */
  step: number;
  top: number;
  height: number;
  ornament?: true;
}

export interface ShayariCard {
  /** False when the words don't fit even at the smallest size. */
  fits: boolean;
  /** How many parts appear one after another in the video: the heading, each line, then the signature. */
  steps: number;
  /**
   * Draws the card. `reveal(step)` gives each part's opacity, 0 to 1; without it everything shows. `at` puts
   * the words somewhere else than the design says (while they are dragged).
   */
  draw: (reveal?: (step: number) => number, at?: Place | null) => void;
  /** Whether the words can be moved: only on a photo. */
  movable: boolean;
  /** Where the words are for `at` (the design's place without it), in the card's units (1080 wide), and their middle. */
  place: (at?: Place | null) => { box: Box; center: Place };
}

/** The meanings of hard words at the card's foot: off for now (the studio still lists them on screen). */
export const MEANINGS_ON_CARD = false;

/** The range of `nameSize`, in %. */
export const NAME_SIZES = [70, 160] as const;

/** "For Ammi", in the shayari's language. */
export function toLine(name: string, language: ShayariLanguage): string {
  const n = name.trim();
  if (!n) return "";
  if (language === "hindi") return `${n} के नाम`;
  if (language === "urdu") return `${n} کے نام`;
  if (language === "roman") return `${n} ke naam`;
  return `For ${n}`;
}

/** "— Rahul". */
export const fromLine = (name: string) => (name.trim() ? `— ${name.trim()}` : "");

/** The weights of a font's lines, and of their bold words. */
export function lineWeights(id: ShayariFontId): { weight: number; bold: number } {
  const f = SHAYARI_FONTS[id];
  return { weight: f.weight, bold: f.bold > f.weight ? f.bold : 700 };
}

const PAD = 100;
const MAX_SIZE = 84;
const MIN_SIZE = 28;
/** Below this the lines may wrap rather than shrink further. */
const MIN_UNWRAPPED = 44;
/** How close to the card's edge moved words may go. */
const MARGIN = 36;

/**
 * Lays out the card on `canvas` (resized to the shape, times `scale`) and returns a way to draw it.
 * Wait for `cardFontReady` first.
 */
export function prepareCard(canvas: HTMLCanvasElement, words: CardWords, design: ShayariDesign, photo: ImageBitmap | null, scale = 1): ShayariCard {
  const { w, h } = PICTURE_SHAPES[design.shape];
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d")!;
  const bg = paintBackground(design, photo, w, h, scale);
  // On a photo the words can move, and stand on a solid panel.
  const movable = design.background === "photo" && !!photo;
  const panel = movable && design.backdrop === "opaque" ? design.backdropColor : null;
  const onPanel = panel ? panelLook(panel) : null;
  const look: Look = onPanel ? { ink: onPanel.ink, accent: onPanel.accent, shadow: "transparent", shadowBlur: 0 } : bg.look;
  const ink = design.color ?? look.ink;
  // The special words stand out from words coloured like them.
  const highlight = ink.toLowerCase() === look.accent.toLowerCase() ? look.ink : look.accent;

  const rtl = isRtl(words.language);
  const fontId = fontFor(words.language, design.font);
  const face = SHAYARI_FONTS[fontId];
  const stack = fontStack(fontId);
  const ui = getComputedStyle(document.body).fontFamily;
  const fontOf = (size: number, weight: number) => `${weight} ${size}px ${stack}`;
  const weights = lineWeights(fontId);
  const fakeBold = face.bold > face.weight ? 0 : FAKE_BOLD;
  const lineFont: FontOf = (size, bold, italic) => `${italic ? "italic " : ""}${bold ? weights.bold : weights.weight} ${size}px ${stack}`;
  // The title's bold is the face's own, never thickened, as it always was.
  const titleFont: FontOf = (size, bold, italic) => `${italic ? "italic " : ""}${bold ? face.bold : face.weight} ${size}px ${stack}`;
  // A panel needs room inside the card.
  const inset = panel ? PANEL_PAD * 0.6 : 0;
  const width = w - PAD * 2 - inset * 2;

  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.direction = rtl ? "rtl" : "ltr";
  ctx.textBaseline = "alphabetic";
  const measure = (s: string) => ctx.measureText(s).width;
  const m = makeMeasure(ctx, lineFont);
  const mt = makeMeasure(ctx, titleFont);
  const measureOf = (b: Block) => (b.title ? mt : m);
  /** Breaks `s` into as few rows as fit, each about as long as the others: no word left alone on a row. */
  const rowsOf = (s: string, size: number, weight: number, wrap = true) => {
    ctx.font = fontOf(size, weight);
    if (!wrap) return [s.trim()];
    const rows = wrapText(s, width, measure);
    if (rows.length < 2) return rows;
    let lo = 0;
    let hi = width;
    while (hi - lo > 4) {
      const mid = (lo + hi) / 2;
      if (wrapText(s, mid, measure).length > rows.length) lo = mid;
      else hi = mid;
    }
    return wrapText(s, hi, measure);
  };
  const widest = (rows: string[], size: number, weight: number) => {
    ctx.font = fontOf(size, weight);
    return Math.max(0, ...rows.map(measure));
  };

  const lineAlign: CanvasTextAlign = design.align === "center" ? "center" : "start";
  // Each line keeps its index: marks point at it.
  const lines = words.lines.map((text, index) => ({ text: text.trim(), index })).filter((l) => l.text);
  const richLines = lines.map((l) => richLine(l.text, [...(design.highlights ? highlightSpans(l.text, words.highlights) : []), ...spansOf(design.marks, l.index)]));
  const title = design.showTitle ? words.title.trim() : "";
  const titleLine = richLine(title, [...titleSpans(title), ...spansOf(design.marks, TITLE_LINE)]);
  const dedication = toLine(design.dedication, words.language);
  const signature = fromLine(design.signature);
  const hasHead = !!(dedication || title || design.ornament !== "none");
  const firstLineStep = hasHead ? 1 : 0;
  const signatureStep = firstLineStep + lines.length;
  const steps = signatureStep + (signature ? 1 : 0);

  // The foot: meanings of hard words, then the SongMate mark. Always shown, never revealed.
  // Only words still in the lines: they may have been edited since.
  const said = lines.map((l) => l.text).join(" ");
  const glossary = MEANINGS_ON_CARD && design.meanings ? words.glossary.filter((g) => g.word.trim() && g.meaning.trim() && said.includes(g.word.trim())) : [];
  const footSize = 26;
  const footLh = Math.max(1.4, face.lineHeight * 0.9);
  const footRows = glossary.length ? rowsOf(glossary.map((g) => `${g.word.trim()} : ${g.meaning.trim()}`).join("   ·   "), footSize, face.weight) : [];
  const markSize = 22;
  const bottomEdge = h - (design.background === "mehfil" || design.background === "parchment" ? PAD * 0.85 : PAD * 0.6);
  const markTop = bottomEdge - markSize * 1.3;
  const footTop = markTop - (footRows.length ? footRows.length * footSize * footLh + 14 : 0);
  const top = PAD + inset;
  const bottom = footTop - 24 - inset;
  const space = bottom - top;

  /** Every block at body size `size`, each line in at most `maxRows` rows, and whether they fit. */
  const layout = (size: number, maxRows: number): { blocks: Block[]; height: number; ok: boolean } => {
    const blocks: Block[] = [];
    let at = 0;
    let ok = true;
    const add = (b: Omit<Block, "top" | "height">, gap: number) => {
      if (blocks.length) at += gap;
      const height = b.ornament ? ORNAMENT_HEIGHT : (b.rich ? b.rich.rows.length : b.rows.length) * b.size * b.lineHeight;
      blocks.push({ ...b, top: at, height });
      at += height;
    };
    if (dedication) {
      const s = Math.round((Math.min(48, Math.max(32, size * 0.62)) * design.nameSize) / 100);
      add({ rows: rowsOf(dedication, s, face.bold), size: s, weight: face.bold, lineHeight: face.lineHeight, color: look.accent, alpha: 1, align: lineAlign, step: 0 }, 0);
    }
    if (title) {
      // A To line above needs room before the title, or the two read as one.
      if (dedication) at += size * 0.25;
      let s = Math.min(68, Math.max(34, size * 0.95));
      let rows = wrapRich(titleLine, s, width, mt);
      const widestRow = () => Math.max(0, ...rows.map((r) => rowWidth(titleLine, r, s, mt)));
      while (s > 34 && (rows.length > 2 || widestRow() > width)) rows = wrapRich(titleLine, (s -= 2), width, mt);
      add({ rows: [], rich: { line: titleLine, rows }, title: true, size: s, weight: face.bold, lineHeight: face.lineHeight, color: ink, alpha: 1, align: lineAlign, step: 0 }, size * 0.35);
    }
    if (design.ornament !== "none") add({ rows: [], size, weight: 0, lineHeight: 1, color: look.accent, alpha: 1, align: lineAlign, step: 0, ornament: true }, size * 0.35);
    richLines.forEach((line, i) => {
      const rows: Row[] = maxRows > 1 ? wrapRich(line, size, width, m) : [[0, line.words.length]];
      if (rows.length > maxRows || Math.max(0, ...rows.map((r) => rowWidth(line, r, size, m))) > width) ok = false;
      // Broken lines need air between them, or their rows run together.
      const gap = i === 0 ? size * 0.7 : i % 2 === 0 ? size * 0.75 : maxRows > 1 ? size * 0.4 : size * 0.12;
      add({ rows: [], rich: { line, rows }, size, weight: face.weight, lineHeight: face.lineHeight, color: ink, alpha: 1, align: lineAlign, step: firstLineStep + i }, gap);
    });
    if (signature) {
      const s = Math.round((Math.min(54, Math.max(32, size * 0.7)) * design.nameSize) / 100);
      add(
        { rows: rowsOf(signature, s, face.bold), size: s, weight: face.bold, lineHeight: face.lineHeight, color: look.accent, alpha: 1, align: design.align === "center" ? "center" : "end", step: signatureStep },
        size * 0.6,
      );
    }
    return { blocks, height: at, ok: ok && at <= space };
  };

  // Biggest without breaking a line; failing that, each line in two rows at most; failing that, as many as it takes.
  let fitted: { size: number; maxRows: number } | null = null;
  for (const [maxRows, least] of [
    [1, MIN_UNWRAPPED],
    [2, MIN_SIZE],
    [Infinity, MIN_SIZE],
  ])
    for (let s = MAX_SIZE; s >= least && !fitted; s -= 2) if (layout(s, maxRows).ok) fitted = { size: s, maxRows };
  const fits = fitted !== null;
  const chosen = fitted ?? { size: MIN_SIZE, maxRows: Infinity };
  const size = Math.max(MIN_SIZE, Math.round((chosen.size * design.size) / 100));
  const { blocks, height } = layout(size, chosen.maxRows);
  // Centred in the space between the top and the foot.
  const shift = top + Math.max(0, (space - height) * 0.5);

  /** Left, middle or right, as the canvas has it (not start and end). */
  const sideOf = (align: CanvasTextAlign): "left" | "center" | "right" => (align === "center" ? "center" : (align === "start") !== rtl ? "left" : "right");
  const xOf = (align: CanvasTextAlign) => (align === "center" ? w / 2 : (align === "start") !== rtl ? PAD + inset : w - PAD - inset);
  const ornamentX = design.align === "center" ? w / 2 : rtl ? w - PAD - inset - 124 : PAD + inset + 124;

  // Where the words are when nobody moved them: the box around every row.
  let left = Infinity;
  let right = -Infinity;
  for (const b of blocks) {
    const spans = b.ornament ? [[ornamentX - 130, ornamentX + 130]] : (b.rich ? b.rich.rows.map((r) => rowWidth(b.rich!.line, r, b.size, measureOf(b))) : b.rows.map((r) => widest([r], b.size, b.weight))).map((rw) => {
      const x = xOf(b.align);
      const side = sideOf(b.align);
      return side === "center" ? [x - rw / 2, x + rw / 2] : side === "left" ? [x, x + rw] : [x - rw, x];
    });
    for (const [l, r] of spans) {
      left = Math.min(left, l);
      right = Math.max(right, r);
    }
  }
  const home: Box = Number.isFinite(left) ? { x: left, y: shift, w: right - left, h: height } : { x: w / 2, y: shift, w: 0, h: height };
  const margin = MARGIN + (panel ? PANEL_PAD : 0);
  // Moved words stay clear of the mark at the foot.
  const lowest = Math.min(h - margin, footTop - 16 - (panel ? PANEL_PAD : 0));
  const place = (at: Place | null | undefined = design.pos) => placeBlock(home, movable ? (at ?? null) : null, w, h, margin, lowest);

  const write = (rows: string[], size: number, weight: number, lineHeight: number, y: number, align: CanvasTextAlign, dx = 0, font = fontOf(size, weight)) => {
    ctx.font = font;
    ctx.textAlign = align;
    rows.forEach((row, i) => {
      // The baseline sits where a line of this height puts it.
      const base = y + i * size * lineHeight + size * (lineHeight / 2 + 0.35);
      ctx.fillText(row, xOf(align) + dx, base);
    });
  };

  const draw = (reveal?: (step: number) => number, at?: Place | null) => {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.shadowColor = "transparent";
    ctx.drawImage(bg.canvas, 0, 0);
    ctx.restore();

    const { box } = place(at === undefined ? design.pos : at);
    const dx = box.x - home.x;
    const dy = box.y - home.y;
    if (panel) drawPanel(ctx, box, panel);

    ctx.shadowColor = look.shadow;
    // A canvas doesn't scale its shadows.
    ctx.shadowBlur = look.shadowBlur * scale;
    for (const b of blocks) {
      const shown = reveal ? Math.max(0, Math.min(1, reveal(b.step))) : 1;
      if (shown <= 0) continue;
      ctx.globalAlpha = b.alpha * shown;
      ctx.fillStyle = b.color;
      // Parts rise a little as they appear.
      const y = shift + dy + b.top + (1 - shown) * 18;
      if (b.ornament) {
        ctx.save();
        ctx.shadowColor = "transparent";
        drawOrnament(ctx, design.ornament, ornamentX + dx, y + ORNAMENT_HEIGHT / 2, b.color);
        ctx.restore();
      } else if (b.rich) {
        const { line, rows } = b.rich;
        rows.forEach((row, i) => {
          const base = y + i * b.size * b.lineHeight + b.size * (b.lineHeight / 2 + 0.35);
          drawRow(ctx, line, row, b.size, measureOf(b), b.title ? titleFont : lineFont, xOf(b.align) + dx, base, sideOf(b.align), rtl, (s) => colorOf(s, b.color, highlight), b.title ? 0 : fakeBold);
        });
      } else write(b.rows, b.size, b.weight, b.lineHeight, y, b.align, dx);
    }
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = bg.look.ink;
    ctx.shadowColor = bg.look.shadow;
    if (footRows.length) write(footRows, footSize, face.weight, footLh, footTop, "center");
    ctx.globalAlpha = 0.55;
    write(["Melody"], markSize, 600, 1.3, markTop, "center", 0, `600 ${markSize}px ${ui}`);
    ctx.globalAlpha = 1;
  };

  return { fits, steps, draw, movable, place: (at) => place(at) };
}
