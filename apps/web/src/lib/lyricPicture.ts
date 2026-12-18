/** Draws a photo, a dedication and lyrics on a canvas, for pictures and for videos. Runs in the browser only: the photo is never uploaded. */

import type { ShayariLanguage, Song } from "@songmate/shared";
import { tr } from "@/lib/words";
import { fontFor, fontStack, fontsFor, loadShayariFont, SHAYARI_FONTS, type ShayariFontId } from "@/lib/shayariFonts";
import {
  clamp,
  colorOf,
  drawPanel,
  drawRow,
  FAKE_BOLD,
  isLineId,
  makeMeasure,
  PANEL_PAD,
  panelLook,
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
  type Measure,
  type Place,
  type RichLine,
  type TextMark,
} from "@/lib/pictureText";

export type PictureShape = "square" | "portrait" | "story";

export const PICTURE_SHAPES: Record<PictureShape, { label: string; w: number; h: number }> = {
  square: {
    get label() {
      return tr("makeLib", "shapeSquare");
    },
    w: 1080,
    h: 1080,
  },
  portrait: {
    get label() {
      return tr("makeLib", "shapePortrait");
    },
    w: 1080,
    h: 1350,
  },
  story: {
    get label() {
      return tr("makeLib", "shapeStory");
    },
    w: 1080,
    h: 1920,
  },
};

/** How the words look: shared by the picture and the video. */
export interface TextSpec {
  font: ShayariFontId;
  /** 60 to 100: a share of the biggest that fits. */
  size: number;
  /** The words' colour; null: white or black, whichever reads on the background. */
  color: string | null;
  /** Where the middle of the lyrics is, as a share of the width and height; null: centred. Used on a photo. */
  pos: Place | null;
  /** Behind the words on a photo: nothing, or a solid panel of `backdropColor`. */
  backdrop: Backdrop;
  backdropColor: string;
  /** Words the user styled; `line` is the lyric line's id. */
  marks: TextMark<string>[];
}

/** Everything on the picture except the lyrics. */
export interface PictureSpec extends TextSpec {
  photo: ImageBitmap | null;
  /** Which part of the photo stays in view when it is cropped, 0 to 1 each way. */
  focus: { x: number; y: number };
  /** 0 (sharp) to 100. */
  blur: number;
  /** 0 (dark) to 100 (light); 50 leaves the photo as it is. */
  light: number;
  shape: PictureShape;
  to: string;
  from: string;
  message: string;
  title: string;
  /** The script of the lyrics: Urdu is written right to left. */
  language: ShayariLanguage;
}

export interface LyricPictureSpec extends PictureSpec {
  /** The chosen lines, one list per section of the song. */
  sections: { id: string; text: string }[][];
}

/** The song picture's design, saved with the song (never the photo). */
export interface SongPictureDesign extends Omit<TextSpec, "marks"> {
  v: 1;
  kind: "video" | "picture";
  /** The chosen lines' ids. */
  lines: string[];
  /** One picture per section, instead of all the chosen lines on one. */
  split: boolean;
  shape: PictureShape;
  to: string;
  from: string;
  message: string;
  focus: { x: number; y: number };
  blur: number;
  light: number;
  marks: TextMark<string>[];
  /** A photo was chosen. It stays on the device it was chosen on. */
  photo: boolean;
}

export const DEFAULT_PANEL = "#111114";

/** Which script the lyrics are in, for their fonts. */
export function scriptOf(texts: string[]): ShayariLanguage {
  const all = texts.join(" ");
  if (/[؀-ۿ]/.test(all)) return "urdu";
  if (/[ऀ-ॿ]/.test(all)) return "hindi";
  return "english";
}

/** The font a song picture starts with: the plain one of its script. */
export const defaultSongFont = (language: ShayariLanguage): ShayariFontId => (language === "hindi" ? "noto-deva" : language === "urdu" ? "naskh" : "sans");

const n = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** A saved design, checked field by field; `chosen` are the lines to start with when none are saved. */
export function readSongPicture(raw: Record<string, unknown> | null | undefined, song: Pick<Song, "lines" | "status" | "audio">, chosen: string[]): SongPictureDesign {
  const language = scriptOf(song.lines.map((l) => l.text));
  const ids = new Set(song.lines.map((l) => l.id));
  const r = raw && raw.v === 1 ? raw : {};
  const lines = Array.isArray(r.lines) ? r.lines.filter((id): id is string => typeof id === "string" && ids.has(id)) : [];
  const focus = (r.focus ?? {}) as Record<string, unknown>;
  const canFilm = song.status === "ready" && !!song.audio?.full;
  return {
    v: 1,
    kind: r.kind === "picture" || !canFilm ? "picture" : r.kind === "video" ? "video" : canFilm ? "video" : "picture",
    lines: lines.length ? lines : chosen,
    split: r.split === true,
    shape: r.shape === "square" || r.shape === "story" ? r.shape : "portrait",
    to: str(r.to, 40),
    from: str(r.from, 40),
    message: str(r.message, 120),
    focus: { x: n(focus.x, 0, 1, 0.5), y: n(focus.y, 0, 1, 0.5) },
    blur: n(r.blur, 0, 100, 20),
    light: n(r.light, 0, 100, 30),
    font: fontFor(language, typeof r.font === "string" ? r.font : defaultSongFont(language)),
    size: n(r.size, 60, 100, 100),
    color: readColor(r.color),
    pos: readPlace(r.pos),
    backdrop: readBackdrop(r.backdrop),
    backdropColor: readColor(r.backdropColor) ?? DEFAULT_PANEL,
    marks: readMarks(r.marks, isLineId).filter((m) => ids.has(m.line)),
    photo: r.photo === true,
  };
}

/** The fonts a song's lyrics can be drawn in. */
export const songFonts = (language: ShayariLanguage) => fontsFor(language);

/** Fetches the picture's font for these words. Draw only after this. */
export const pictureFontReady = (p: Pick<PictureSpec, "font" | "to" | "from" | "message" | "title">, texts: string[]) =>
  loadShayariFont(p.font, [p.to, p.from, p.message, p.title, ...texts].join(" "));

const PAD = 96;
const MAX_SIZE = 76;
const MIN_SIZE = 30;
/** Blurring happens on a small copy: fast enough to follow a slider. */
const SMALL_W = 270;
const MAX_RADIUS = 18;

/** Where a photo of `iw`×`ih` is cut to fill `w`×`h`. */
export function coverCrop(iw: number, ih: number, w: number, h: number, focus: { x: number; y: number }) {
  const scale = Math.max(w / iw, h / ih);
  const sw = w / scale;
  const sh = h / scale;
  return { sx: (iw - sw) * focus.x, sy: (ih - sh) * focus.y, sw, sh };
}

/** One box-blur pass along rows (`step` 4) or columns, with the edge pixels repeated. */
function blurPass(src: Uint8ClampedArray, dst: Uint8ClampedArray, count: number, length: number, next: number, step: number, r: number) {
  const span = r * 2 + 1;
  for (let i = 0; i < count; i++) {
    for (let ch = 0; ch < 3; ch++) {
      const at = (j: number) => src[i * next + Math.min(length - 1, Math.max(0, j)) * step + ch];
      let sum = 0;
      for (let j = -r; j <= r; j++) sum += at(j);
      for (let j = 0; j < length; j++) {
        dst[i * next + j * step + ch] = sum / span;
        sum += at(j + r + 1) - at(j - r);
      }
    }
  }
}

export function makeCanvas(w: number, h: number) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

/** Fills `w`×`h` with the photo, cropped around `focus` and blurred by `blur` (0 to 100). */
export function drawPhoto(ctx: CanvasRenderingContext2D, photo: ImageBitmap, focus: { x: number; y: number }, blur: number, w: number, h: number) {
  const { sx, sy, sw, sh } = coverCrop(photo.width, photo.height, w, h, focus);
  const radius = Math.round((blur / 100) * MAX_RADIUS);
  if (radius === 0) {
    ctx.drawImage(photo, sx, sy, sw, sh, 0, 0, w, h);
    return;
  }
  // Not ctx.filter: Safari doesn't have it.
  const small = makeCanvas(SMALL_W, Math.round((SMALL_W * h) / w));
  const sctx = small.getContext("2d", { willReadFrequently: true })!;
  sctx.imageSmoothingQuality = "high";
  sctx.drawImage(photo, sx, sy, sw, sh, 0, 0, small.width, small.height);
  const img = sctx.getImageData(0, 0, small.width, small.height);
  const tmp = new Uint8ClampedArray(img.data);
  for (let i = 0; i < 3; i++) {
    blurPass(img.data, tmp, small.height, small.width, small.width * 4, 4, radius);
    blurPass(tmp, img.data, small.width, small.height, 4, small.width * 4, radius);
  }
  sctx.putImageData(img, 0, 0);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small, 0, 0, w, h);
}

/** Darkens (`light` below 50) or lightens (above 50) what is drawn. */
export function shadePicture(ctx: CanvasRenderingContext2D, light: number, w: number, h: number) {
  const shade = (light - 50) / 50;
  ctx.fillStyle = shade < 0 ? `rgba(0,0,0,${-shade * 0.85})` : `rgba(255,255,255,${shade * 0.85})`;
  ctx.fillRect(0, 0, w, h);
}


function drawBackground(ctx: CanvasRenderingContext2D, p: PictureSpec, w: number, h: number) {
  if (!p.photo) {
    const g = ctx.createLinearGradient(0, 0, w, h);
    // A canvas can't read CSS variables by itself.
    const css = getComputedStyle(document.documentElement);
    g.addColorStop(0, css.getPropertyValue("--sm-accent").trim() || "#e8344a");
    g.addColorStop(1, css.getPropertyValue("--sm-accent2").trim() || "#5856d6");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  } else drawPhoto(ctx, p.photo, p.focus, p.blur, w, h);
  shadePicture(ctx, p.light, w, h);
}

/** Whether what is drawn so far is light enough to need dark letters. */
export function isLight(canvas: HTMLCanvasElement): boolean {
  const tiny = makeCanvas(16, 16);
  const tctx = tiny.getContext("2d", { willReadFrequently: true })!;
  tctx.drawImage(canvas, 0, 0, 16, 16);
  const d = tctx.getImageData(0, 0, 16, 16).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return sum / 256 / 255 > 0.58;
}

/** Breaks `text` at spaces to fit `width`. A single word wider than that stays whole. */
export function wrapText(text: string, width: number, measure: (s: string) => number): string[] {
  const rows: string[] = [];
  let row = "";
  for (const word of text.trim().split(/\s+/)) {
    const longer = row ? `${row} ${word}` : word;
    if (row && measure(longer) > width) {
      rows.push(row);
      row = word;
    } else row = longer;
  }
  if (row) rows.push(row);
  return rows;
}

/** Where the lyrics go, and the tools to write them there. */
export interface PictureBase {
  ctx: CanvasRenderingContext2D;
  /** Size of the picture, and the width lyrics may take. */
  w: number;
  h: number;
  width: number;
  /** The space for lyrics, between the dedication and the message. */
  top: number;
  bottom: number;
  /** Whether the letters stand on something light, so they are dark. */
  light: boolean;
  ink: string;
  /** The colour sung words fill with, in the video. */
  fill: string;
  rtl: boolean;
  font: (size: number, weight: number) => string;
  /** The lyrics' font, and a way to measure their words. */
  lyricFont: FontOf;
  measure: Measure;
  /** Outlines bold words, for fonts with no bold of their own. */
  fakeBold: number;
  rowsOf: (text: string, size: number, weight: number) => string[];
  /** Writes rows downwards from `top` and returns where they end. `dx` moves them sideways. */
  write: (rows: string[], size: number, weight: number, top: number, alpha?: number, dx?: number) => number;
  /** A lyric line with the user's marks on its words. */
  lineOf: (id: string, text: string) => RichLine;
  /** Whether the words can be moved: only on a photo. */
  movable: boolean;
  /** Puts back the background (and the mark at the foot). */
  clear: () => void;
  /**
   * Where lyrics laid out at `home` go for `at` (the design's place without it), the middle of the lyrics.
   * Moved, the dedication and the message go with them: `box` is all of it, what is dragged.
   */
  place: (home: Box, at?: Place | null) => Placed;
  /** Draws the dedication, the message and the panels for words placed so. */
  surround: (placed: Placed) => void;
}

/** Where the lyrics go (`lyrics`), and what moves with them (`box`). `center` is the lyrics' middle. */
export interface Placed {
  lyrics: Box;
  box: Box;
  center: Place;
  moved: boolean;
}

const LYRIC_GAP = 1.4;
/** How close to the edge moved words may go. */
const MARGIN = 36;

/** Draws the background. `scale` makes a smaller copy with the same layout. */
export function drawPictureBase(canvas: HTMLCanvasElement, p: PictureSpec, scale = 1): PictureBase {
  const { w, h } = PICTURE_SHAPES[p.shape];
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);
  drawBackground(ctx, p, w, h);

  const movable = !!p.photo;
  const panel = movable && p.backdrop === "opaque" ? p.backdropColor : null;
  const onPanel = panel ? panelLook(panel) : null;
  const backLight = isLight(canvas);
  const light = onPanel ? onPanel.ink !== "#ffffff" : backLight;
  const ink = p.color ?? (light ? "#1d1d1f" : "#ffffff");
  const usual = onPanel ? onPanel.accent : light ? "#b3123f" : "#ffd54a";
  // Sung words must change colour, even when the words are in that colour already.
  const fill = usual.toLowerCase() === ink.toLowerCase() ? (light ? "#1d1d1f" : "#ffffff") : usual;
  const rtl = p.language === "urdu";
  const fontId = fontFor(p.language, p.font);
  const stack = fontStack(fontId);
  const face = SHAYARI_FONTS[fontId];
  const font = (size: number, weight: number) => `${weight} ${size}px ${stack}`;
  // The page's own font is bold for lyrics; the others are drawn as they are made.
  const weight = fontId === "sans" ? 700 : face.weight;
  const bold = fontId === "sans" ? 900 : face.bold > face.weight ? face.bold : 700;
  const lyricFont: FontOf = (size, b, italic) => `${italic ? "italic " : ""}${b ? bold : weight} ${size}px ${stack}`;
  const fakeBold = fontId === "sans" || face.bold > face.weight ? 0 : FAKE_BOLD;
  const inset = panel ? PANEL_PAD * 0.6 : 0;
  const width = w - PAD * 2 - inset * 2;
  ctx.direction = rtl ? "rtl" : "ltr";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const shadow = (on: boolean, isLightBack: boolean) => {
    ctx.shadowColor = on ? (isLightBack ? "rgba(255,255,255,0.75)" : "rgba(0,0,0,0.6)") : "transparent";
    // A canvas doesn't scale its shadows.
    ctx.shadowBlur = on ? 22 * scale : 0;
  };
  shadow(!panel, light);
  const measure = makeMeasure(ctx, lyricFont);

  const rowsOf = (text: string, size: number, weight: number) => {
    ctx.font = font(size, weight);
    return wrapText(text, width, (s) => ctx.measureText(s).width);
  };
  const write = (rows: string[], size: number, weight: number, top: number, alpha = 1, dx = 0, color = ink) => {
    ctx.font = font(size, weight);
    ctx.textAlign = "center";
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha;
    for (const row of rows) {
      ctx.fillText(row, w / 2 + dx, top + size * 1.05, width);
      top += size * LYRIC_GAP;
    }
    ctx.globalAlpha = 1;
    return top;
  };
  type Part = { rows: string[]; size: number; weight: number; gap: number; alpha: number };
  const partsHeight = (parts: Part[]) => parts.reduce((sum, f, i) => sum + (i > 0 ? f.gap : 0) + f.rows.length * f.size * LYRIC_GAP, 0);
  const partsWidth = (parts: Part[]) => {
    let wd = 0;
    for (const f of parts) {
      ctx.font = font(f.size, f.weight);
      for (const r of f.rows) wd = Math.max(wd, Math.min(width, ctx.measureText(r).width));
    }
    return wd;
  };
  const writeParts = (parts: Part[], top: number, dx: number) => {
    parts.forEach((f, i) => {
      top = write(f.rows, f.size, f.weight, top + (i > 0 ? f.gap : 0), f.alpha, dx);
    });
  };

  // The dedication sits at the top, the message and the names at the bottom, the lyrics between them.
  const head: Part[] = p.to.trim() ? [{ rows: rowsOf(`For ${p.to.trim()}`, 48, 700), size: 48, weight: 700, gap: 0, alpha: 1 }] : [];
  const foot: Part[] = [];
  if (p.message.trim()) foot.push({ rows: rowsOf(p.message, 38, 500), size: 38, weight: 500, gap: 18, alpha: 1 });
  if (p.from.trim()) foot.push({ rows: rowsOf(`From ${p.from.trim()}`, 38, 700), size: 38, weight: 700, gap: 18, alpha: 1 });
  // The title and the app's name, always at the very foot, on the photo itself.
  const markRows = rowsOf(`${p.title} · Melody`, 28, 500);
  const markTop = h - PAD * 0.75 - markRows.length * 28 * LYRIC_GAP;
  const headH = partsHeight(head);
  const footH = partsHeight(foot);
  const headTop = PAD + inset;
  const top = head.length ? headTop + headH + 40 + inset : headTop;
  const footTop = markTop - 12 - footH - inset;
  const bottom = (foot.length ? footTop - 18 : markTop - 12) - 30 - inset;

  // The mark is part of the background: it never moves.
  ctx.save();
  shadow(true, backLight);
  write(markRows, 28, 500, markTop, 0.85, 0, p.color ?? (backLight ? "#1d1d1f" : "#ffffff"));
  ctx.restore();

  const still = makeCanvas(canvas.width, canvas.height);
  still.getContext("2d")!.drawImage(canvas, 0, 0);
  const clear = () => {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.shadowColor = "transparent";
    ctx.globalAlpha = 1;
    ctx.drawImage(still, 0, 0);
    ctx.restore();
  };

  const margin = MARGIN + (panel ? PANEL_PAD : 0);
  const headW = partsWidth(head);
  const footW = partsWidth(foot);
  const gapA = head.length ? 40 : 0;
  const gapB = foot.length ? 30 : 0;
  const place = (home: Box, at: Place | null | undefined = p.pos): Placed => {
    const where = movable ? (at ?? null) : null;
    if (!where) return { lyrics: home, box: home, center: { x: (home.x + home.w / 2) / w, y: (home.y + home.h / 2) / h }, moved: false };
    // Moved: the dedication right above the lyrics, the message right below, all kept inside the picture
    // and clear of the mark at the foot.
    const groupW = Math.max(headW, home.w, footW);
    const groupH = headH + gapA + home.h + gapB + footH;
    const above = headH + gapA + home.h / 2;
    const lowest = markTop - 12 - margin * 0.5;
    const cx = groupW + margin * 2 >= w ? w / 2 : clamp(where.x * w, margin + groupW / 2, w - margin - groupW / 2);
    const cy = groupH + margin + (h - lowest) >= h ? margin + above : clamp(where.y * h, margin + above, lowest - (groupH - above));
    const lyrics = { x: cx - home.w / 2, y: cy - home.h / 2, w: home.w, h: home.h };
    return { lyrics, box: { x: cx - groupW / 2, y: cy - above, w: groupW, h: groupH }, center: { x: cx / w, y: cy / h }, moved: true };
  };
  const surround = (placed: Placed) => {
    const dx = placed.lyrics.x + placed.lyrics.w / 2 - w / 2;
    if (placed.moved) {
      if (panel) drawPanel(ctx, placed.box, panel);
      shadow(!panel, light);
      writeParts(head, placed.box.y, dx);
      writeParts(foot, placed.lyrics.y + placed.lyrics.h + gapB, dx);
      return;
    }
    if (panel) {
      if (head.length) drawPanel(ctx, { x: w / 2 - headW / 2, y: headTop, w: headW, h: headH }, panel, 24);
      if (foot.length) drawPanel(ctx, { x: w / 2 - footW / 2, y: footTop, w: footW, h: footH }, panel, 24);
      drawPanel(ctx, placed.lyrics, panel);
    }
    shadow(!panel, light);
    writeParts(head, headTop, 0);
    writeParts(foot, footTop, 0);
  };
  const lineOf = (id: string, text: string) => richLine(text, spansOf(p.marks, id));

  return { ctx, w, h, width, top, bottom, light, ink, fill, rtl, font, lyricFont, measure, fakeBold, rowsOf, write, lineOf, movable, clear, place, surround };
}

/** Writes rows of a lyric line from `top` (centred on `x`) and returns where they end. */
export function writeLine(base: PictureBase, line: RichLine, rows: [number, number][], size: number, top: number, x: number, alpha = 1, color?: string) {
  const { ctx, measure, lyricFont, rtl, ink, fill, fakeBold } = base;
  ctx.globalAlpha = alpha;
  for (const row of rows) {
    drawRow(ctx, line, row, size, measure, lyricFont, x, top + size * 1.05, "center", rtl, (s) => color ?? colorOf(s, ink, fill), fakeBold);
    top += size * LYRIC_GAP;
  }
  ctx.globalAlpha = 1;
  return top;
}

export interface LyricPicture {
  /** False when the lyrics don't fit, even at the smallest size. */
  fits: boolean;
  movable: boolean;
  /** Draws the picture; `at` puts the lyrics somewhere else than the design says (while they are dragged). */
  draw: (at?: Place | null) => void;
  place: (at?: Place | null) => { box: Box; center: Place };
}

/** Lays out the picture on `canvas`. Wait for `pictureFontReady` first. */
export function prepareLyricPicture(canvas: HTMLCanvasElement, p: LyricPictureSpec, scale = 1): LyricPicture {
  const base = drawPictureBase(canvas, p, scale);
  const { measure: m, width, top, bottom, w } = base;
  const sections = p.sections.filter((s) => s.length > 0).map((s) => s.map((l) => base.lineOf(l.id, l.text)));

  const layout = (size: number) => {
    const laid = sections.map((s) => s.map((line) => ({ line, rows: wrapRich(line, size, width, m, false) })));
    const widest = Math.max(0, ...laid.flat().flatMap(({ line, rows }) => rows.map((r) => rowWidth(line, r, size, m))));
    const height = laid.reduce(
      (sum, s, i) => sum + (i > 0 ? size * 0.9 : 0) + s.reduce((n, { rows }, j) => n + (j > 0 ? size * 0.2 : 0) + rows.length * size * LYRIC_GAP, 0),
      0,
    );
    return { laid, widest, height, ok: height <= bottom - top && widest <= width };
  };
  let fitted = 0;
  for (let size = MAX_SIZE; size >= MIN_SIZE && !fitted; size -= 2) if (layout(size).ok) fitted = size;
  const fits = fitted > 0;
  const size = Math.max(MIN_SIZE, Math.round(((fitted || MIN_SIZE) * p.size) / 100));
  const { laid, widest, height } = layout(size);
  const home: Box = { x: w / 2 - widest / 2, y: top + Math.max(0, (bottom - top - height) / 2), w: widest, h: height };

  const draw = (at?: Place | null) => {
    base.clear();
    const placed = base.place(home, at);
    base.surround(placed);
    let y = placed.lyrics.y;
    const x = placed.lyrics.x + placed.lyrics.w / 2;
    laid.forEach((s, i) => {
      if (i > 0) y += size * 0.9;
      s.forEach(({ line, rows }, j) => {
        if (j > 0) y += size * 0.2;
        y = writeLine(base, line, rows, size, y, x);
      });
    });
  };
  return { fits, movable: base.movable, draw, place: (at) => base.place(home, at) };
}

/** Draws the picture. False when the lyrics don't fit, even at the smallest size. */
export function drawLyricPicture(canvas: HTMLCanvasElement, p: LyricPictureSpec): boolean {
  const pic = prepareLyricPicture(canvas, p);
  pic.draw();
  return pic.fits;
}

/** A name for the saved file that keeps Hindi letters. */
export function pictureFileName(title: string, page?: number, ext = "png"): string {
  const name = title.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  return `${name || "lyrics"}-songmate${page ? `-${page}` : ""}.${ext}`;
}
