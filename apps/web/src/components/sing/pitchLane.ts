import { midiToName, type Part, type WordTiming } from "@songmate/shared";

/*
 * The pitch lane is drawn on a <canvas>, which can't read CSS variables. It always sits on a
 * data-theme="dark" surface, so these are the dark palette's values from globals.css.
 */
const DARK = { bg: "#141416", male: "#7aa5ff", female: "#f080b2", both: "#b39bf7", success: "#4fd08a", warning: "#e8b04b", danger: "#ff6b6b", muted: "#a1a1a6", text: "#f5f5f7" };

export type TraceStatus = "ok" | "near" | "off" | "free";
export interface TracePoint {
  t: number;
  midi: number;
  status: TraceStatus;
}
export interface LaneNote {
  midi: number;
  startMs: number;
  durMs: number;
  part: Part;
}

export const STATUS_HEX: Record<TraceStatus, string> = { ok: DARK.success, near: DARK.warning, off: DARK.danger, free: DARK.muted };

/** Cents off the target: within 50 counts as on pitch (as in scoring), within 150 is close. */
export function pitchStatus(cents: number): "ok" | "near" | "off" {
  const a = Math.abs(cents);
  return a <= 50 ? "ok" : a <= 150 ? "near" : "off";
}

/** A word over the note bars. `first` marks the first word of a phrase. */
export interface LaneWord extends WordTiming {
  part: Part;
  mine: boolean;
  first: boolean;
}

const VIEW_MS = 6000;
/** Scroll speed limits: wide screens show more seconds instead of scrolling faster than you can read. */
const MIN_PX_PER_MS = 0.07;
const MAX_PX_PER_MS = 0.09;
const MIN_SPAN = 14;
/** Room above the notes for the live pitch and status pills. */
const PAD_TOP = 48;
const PAD_BOTTOM = 18;
/** On short phones the lane is squeezed (below this height) and keeps less room under the notes. */
const SQUEEZED_H = 150;
const WORD_PX = 15;
const WORD_H = 20;

/** Low and high note of the lane (before transposing). A song without notes gets a plain singing range. */
export function laneSpan(notes: LaneNote[]): { lo: number; hi: number } {
  if (!notes.length) return { lo: 55, hi: 72 };
  let lo = Infinity;
  let hi = -Infinity;
  for (const n of notes) {
    lo = Math.min(lo, n.midi);
    hi = Math.max(hi, n.midi);
  }
  lo -= 3;
  hi += 3;
  const extra = Math.max(0, MIN_SPAN - (hi - lo)) / 2;
  return { lo: Math.floor(lo - extra), hi: Math.ceil(hi + extra) };
}

export interface LaneState {
  t: number;
  transpose: number;
  span: { lo: number; hi: number };
  userNotes: LaneNote[];
  partnerNotes: LaneNote[];
  words: LaneWord[];
  loop: [number, number] | null;
  trace: TracePoint[];
}

/** Where a word sits: x in px from time 0, top y. The same at every moment, so words scroll without jumping. */
interface WordBox {
  x: number;
  y: number;
  w: number;
}
const layouts = new WeakMap<LaneWord[], { key: string; boxes: WordBox[] }>();

function layoutWords(g: CanvasRenderingContext2D, s: LaneState, h: number, pxPerMs: number, yOf: (midi: number) => number, barH: number): WordBox[] {
  const key = `${h}|${pxPerMs}|${g.font}|${s.span.lo}|${s.span.hi}`;
  const hit = layouts.get(s.words);
  if (hit?.key === key) return hit.boxes;
  const bars = [...s.userNotes, ...s.partnerNotes].map((n) => ({ x0: n.startMs * pxPerMs, x1: (n.startMs + n.durMs) * pxPerMs, y: yOf(n.midi) - barH / 2 }));
  bars.sort((a, b) => a.x0 - b.x0);
  const mid = (s.span.lo + s.span.hi) / 2;
  const boxes: WordBox[] = [];
  for (const word of s.words) {
    const w = g.measureText(word.text).width + (word.first ? 16 : 0);
    const x = word.startMs * pxPerMs - (word.first ? 8 : 0);
    const bar = yOf(word.midi ?? mid);
    const above = bar - barH / 2 - WORD_H - 1;
    const below = bar + barH / 2 + 1;
    const nearBars = bars.filter((b) => b.x0 < x + w && b.x1 > x);
    let best: { y: number; cost: number } | null = null;
    for (const [i, raw] of [above, below, above - WORD_H, below + WORD_H, above - WORD_H * 2, below + WORD_H * 2].entries()) {
      const y = Math.max(PAD_TOP - WORD_H, Math.min(h - WORD_H - 2, raw));
      let cost = i * 12 + Math.abs(y - raw) * 2;
      for (const b of boxes.slice(-10)) {
        const ox = Math.min(x + w, b.x + b.w) - Math.max(x, b.x) + 5;
        const oy = Math.min(y, b.y) + WORD_H - Math.max(y, b.y);
        if (ox > 0 && oy > 2) cost += 100 + ox * oy;
      }
      for (const b of nearBars) {
        const oy = Math.min(y + WORD_H, b.y + barH) - Math.max(y, b.y);
        if (oy > 1) cost += 10;
      }
      if (!best || cost < best.cost) best = { y, cost };
    }
    boxes.push({ x, y: best!.y, w });
  }
  layouts.set(s.words, { key, boxes });
  return boxes;
}

export function drawLane(canvas: HTMLCanvasElement, s: LaneState) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const g = canvas.getContext("2d");
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);

  const { t, transpose } = s;
  const lo = s.span.lo + transpose;
  const hi = s.span.hi + transpose;
  const padBottom = h < SQUEEZED_H ? 8 : PAD_BOTTOM;
  const rowH = (h - PAD_TOP - padBottom) / Math.max(1, hi - lo);
  const y = (m: number) => h - padBottom - (m - lo) * rowH;
  const playX = Math.min(w * 0.3, 260);
  const pxPerMs = Math.max(MIN_PX_PER_MS, Math.min(MAX_PX_PER_MS, w / VIEW_MS));
  const pastMs = playX / pxPerMs;
  const x = (ms: number) => playX + (ms - t) * pxPerMs;

  // Only the octave lines, named: enough to read the height, nothing more.
  const family = getComputedStyle(canvas).fontFamily;
  g.font = `10px ${family}`;
  g.lineWidth = 1;
  for (let m = Math.ceil(lo); m <= hi; m++) {
    const isC = ((m % 12) + 12) % 12 === 0;
    const isG = ((m % 12) + 12) % 12 === 7;
    if (!isC && !isG) continue;
    g.strokeStyle = isC ? "rgba(255,255,255,0.10)" : "rgba(255,255,255,0.04)";
    g.beginPath();
    g.moveTo(0, y(m));
    g.lineTo(w, y(m));
    g.stroke();
    g.fillStyle = DARK.muted;
    g.globalAlpha = 0.7;
    g.fillText(midiToName(m), 8, y(m) - 4);
    g.globalAlpha = 1;
  }

  if (s.loop) {
    g.fillStyle = "rgba(255,77,94,0.08)";
    g.fillRect(x(s.loop[0]), 0, (s.loop[1] - s.loop[0]) * pxPerMs, h);
  }

  const bar = (n: LaneNote, alpha: number, frac: number) => {
    const x0 = x(n.startMs);
    const x1 = x(n.startMs + n.durMs);
    if (x1 < 0 || x0 > w) return;
    const bh = Math.max(5, rowH * frac);
    g.globalAlpha = alpha;
    g.fillStyle = DARK[n.part];
    g.beginPath();
    g.roundRect(x0, y(n.midi + transpose) - bh / 2, Math.max(4, x1 - x0 - 2), bh, bh / 2);
    g.fill();
    g.globalAlpha = 1;
  };
  for (const n of s.partnerNotes) bar(n, 0.22, 0.45);
  for (const n of s.userNotes) bar(n, t >= n.startMs && t < n.startMs + n.durMs ? 1 : 0.5, 0.8);

  // The words, each over the note it is sung on.
  const barH = Math.max(5, rowH * 0.8);
  g.font = `600 ${WORD_PX}px ${family}`;
  g.textBaseline = "middle";
  g.lineJoin = "round";
  const boxes = layoutWords(g, s, h, pxPerMs, (m) => y(m + transpose), barH);
  s.words.forEach((word, i) => {
    const b = boxes[i];
    const x0 = b.x + playX - t * pxPerMs;
    if (x0 > w || x0 + b.w < 0) return;
    const cy = b.y + WORD_H / 2;
    const color = DARK[word.part];
    const done = t >= word.endMs;
    const now = !done && t >= word.startMs;
    g.globalAlpha = done ? 0.4 : word.mine ? 1 : 0.55;
    const tx = x0 + (word.first ? 8 : 0);
    if (word.first) {
      // The first word of a phrase stands out: this is where to come in.
      g.fillStyle = DARK.bg;
      g.beginPath();
      g.roundRect(x0, b.y, b.w, WORD_H, WORD_H / 2);
      g.fill();
      g.strokeStyle = color;
      g.lineWidth = 1.5;
      g.stroke();
    } else {
      g.strokeStyle = DARK.bg;
      g.lineWidth = 4;
      g.strokeText(word.text, tx, cy);
    }
    g.fillStyle = now ? DARK.text : done ? color : DARK.text;
    g.fillText(word.text, tx, cy);
    if (now) {
      // Typed in time: the letters fill with the part's colour as they are sung.
      const f = (t - word.startMs) / Math.max(1, word.endMs - word.startMs);
      const tw = g.measureText(word.text).width;
      g.save();
      g.beginPath();
      g.rect(tx, b.y, tw * f, WORD_H);
      g.clip();
      g.fillStyle = color;
      g.fillText(word.text, tx, cy);
      g.restore();
      g.fillStyle = color;
      g.fillRect(tx, b.y + WORD_H - 1.5, tw * f, 2);
    }
    g.globalAlpha = 1;
  });
  g.textBaseline = "alphabetic";

  // What the user sang
  g.lineWidth = 3;
  g.lineCap = "round";
  for (let i = 1; i < s.trace.length; i++) {
    const a = s.trace[i - 1];
    const b = s.trace[i];
    if (b.t < t - pastMs - 200 || b.t - a.t > 160 || b.t < a.t || b.t > t + 100) continue;
    g.strokeStyle = STATUS_HEX[b.status];
    g.beginPath();
    g.moveTo(x(a.t), y(a.midi));
    g.lineTo(x(b.t), y(b.midi));
    g.stroke();
  }
  const last = s.trace.at(-1);
  if (last && Math.abs(last.t - t) < 260) {
    g.fillStyle = STATUS_HEX[last.status];
    g.beginPath();
    g.arc(x(last.t), y(last.midi), 6, 0, Math.PI * 2);
    g.fill();
  }

  g.fillStyle = DARK.text;
  g.globalAlpha = 0.7;
  g.fillRect(playX - 0.75, 0, 1.5, h);
  g.globalAlpha = 1;
}
