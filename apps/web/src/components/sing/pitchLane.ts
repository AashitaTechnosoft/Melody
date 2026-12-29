import { type Part, type WordTiming } from "@songmate/shared";

/*
 * The pitch lane, as karaoke apps draw it: the melody as thick bars running to a glowing line and lighting up
 * where the voice meets them, the words under their bars, and stars after a line sung well.
 *
 * It is drawn on a <canvas>, which can't read CSS variables. It always sits on a
 * data-theme="dark" surface, so these are the dark palette's values from globals.css.
 */
const DARK = { bg: "#141416", male: "#7aa5ff", female: "#f080b2", both: "#b39bf7", success: "#4fd08a", warning: "#e8b04b", danger: "#ff6b6b", muted: "#a1a1a6", text: "#f5f5f7" };
/** What a bar turns where the voice is on it: gold, then the site's red. */
const LIT = { from: "#ffd86b", to: "#ff4d5e", glow: "rgba(255,140,90,0.85)" };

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

/** A word under the note bars. `first` marks the first word of a phrase. */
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
/** Room above the notes for the live pitch, the stars and the status pills. */
const PAD_TOP = 48;
/** Room under the notes, for the words of the lowest ones. */
const PAD_BOTTOM = 26;
/** On short phones the lane is squeezed (below this height) and keeps less room under the notes. */
const SQUEEZED_H = 150;
const WORD_PX = 14;
const WORD_H = 19;
/** A note's bar is this many semitone rows tall, within these pixels. */
const BAR_ROWS = 1.25;
const BAR_MIN = 7;
const BAR_MAX = 13;
/** Notes closer than this are joined up, so a phrase reads as one tune. */
const JOIN_MS = 160;
/** How long the stars of a finished line stay, and the share of its notes the voice must be on for each. */
const STARS_MS = 1500;
const STAR_SHARES = [0.2, 0.45, 0.7];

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

/** Each word just under the bar it starts on, moved (lower, then above) only to keep clear of others. */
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
    for (const [i, raw] of [below, below + WORD_H, above, below + WORD_H * 2, above - WORD_H, above - WORD_H * 2].entries()) {
      const y = Math.max(PAD_TOP - WORD_H, Math.min(h - WORD_H - 1, raw));
      let cost = i * 12 + Math.abs(y - raw) * 2;
      for (const b of boxes.slice(-10)) {
        const ox = Math.min(x + w, b.x + b.w) - Math.max(x, b.x) + 5;
        const oy = Math.min(y, b.y) + WORD_H - Math.max(y, b.y);
        if (ox > 0 && oy > 2) cost += 100 + ox * oy;
      }
      for (const b of nearBars) {
        const oy = Math.min(y + WORD_H, b.y + barH) - Math.max(y, b.y);
        if (oy > 1) cost += 14;
      }
      if (!best || cost < best.cost) best = { y, cost };
    }
    boxes.push({ x, y: best!.y, w });
  }
  layouts.set(s.words, { key, boxes });
  return boxes;
}

interface Phrase {
  start: number;
  end: number;
  mine: boolean;
}
const phrases = new WeakMap<LaneWord[], Phrase[]>();
function phrasesOf(words: LaneWord[]): Phrase[] {
  let out = phrases.get(words);
  if (!out) {
    out = [];
    for (const w of words) {
      const last = out.at(-1);
      if (w.first || !last) out.push({ start: w.startMs, end: w.endMs, mine: w.mine });
      else last.end = Math.max(last.end, w.endMs);
    }
    phrases.set(words, out);
  }
  return out;
}

/** The share of these notes the voice was on, a tenth of a second at a time (close counts for part). Null: not sung. */
function shareSung(notes: LaneNote[], trace: TracePoint[]): number | null {
  let total = 0;
  let got = 0;
  let sang = false;
  for (const n of notes) {
    for (let a = n.startMs; a < n.startMs + n.durMs; a += 100) {
      total++;
      let best = 0;
      for (const p of trace) {
        if (p.t < a || p.t >= a + 100) continue;
        sang = true;
        best = Math.max(best, p.status === "ok" ? 1 : p.status === "near" ? 0.6 : 0);
      }
      got += best;
    }
  }
  return sang && total ? got / total : null;
}

/** A star with `points` points, the tips `r` from the middle. */
function star(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, points: number) {
  g.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = (Math.PI * i) / points - Math.PI / 2;
    const d = i % 2 ? r * 0.45 : r;
    g.lineTo(cx + Math.cos(a) * d, cy + Math.sin(a) * d);
  }
  g.closePath();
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
  const barH = Math.max(BAR_MIN, Math.min(BAR_MAX, rowH * BAR_ROWS));
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // A faint staff, without names: only to show high from low.
  g.lineWidth = 1;
  g.strokeStyle = "rgba(255,255,255,0.055)";
  for (let m = Math.ceil(lo); m <= hi; m++) {
    const note = ((m % 12) + 12) % 12;
    if (note !== 0 && note !== 7) continue;
    g.beginPath();
    g.moveTo(0, y(m));
    g.lineTo(w, y(m));
    g.stroke();
  }
  // What has gone by sits in a little shade.
  g.fillStyle = "rgba(0,0,0,0.22)";
  g.fillRect(0, 0, playX, h);

  if (s.loop) {
    g.fillStyle = "rgba(255,77,94,0.08)";
    g.fillRect(x(s.loop[0]), 0, (s.loop[1] - s.loop[0]) * pxPerMs, h);
  }

  /** The bar of a note as a path; false when it is off screen. */
  const barPath = (n: LaneNote, height: number): boolean => {
    const x0 = x(n.startMs);
    const x1 = x(n.startMs + n.durMs);
    if (x1 < 0 || x0 > w) return false;
    g.beginPath();
    g.roundRect(x0 + 1, y(n.midi + transpose) - height / 2, Math.max(height, x1 - x0 - 2), height, height / 2);
    return true;
  };

  // The other singer's part: thin and faint.
  g.globalAlpha = 0.24;
  for (const n of s.partnerNotes) {
    g.fillStyle = DARK[n.part];
    if (barPath(n, barH * 0.55)) g.fill();
  }

  // Thin links between notes sung one into the next.
  g.globalAlpha = 0.3;
  g.lineWidth = 2;
  for (let i = 1; i < s.userNotes.length; i++) {
    const a = s.userNotes[i - 1];
    const b = s.userNotes[i];
    const gap = b.startMs - (a.startMs + a.durMs);
    const from = x(a.startMs + a.durMs);
    if (gap > JOIN_MS || from > w || x(b.startMs) < 0 || a.midi === b.midi) continue;
    g.strokeStyle = DARK[b.part];
    g.beginPath();
    g.moveTo(from - 2, y(a.midi + transpose));
    g.lineTo(x(b.startMs) + 2, y(b.midi + transpose));
    g.stroke();
  }
  g.globalAlpha = 1;

  const gradient = g.createLinearGradient(0, PAD_TOP, 0, h - padBottom);
  gradient.addColorStop(0, LIT.from);
  gradient.addColorStop(1, LIT.to);
  // Without a voice to follow (no microphone, or not singing yet) the bars fill as the song passes them.
  const heard = s.trace.length > 0;
  for (const n of s.userNotes) {
    const end = n.startMs + n.durMs;
    const now = t >= n.startMs && t < end;
    if (!barPath(n, barH)) continue;
    g.fillStyle = DARK[n.part];
    g.globalAlpha = now ? 0.62 : 0.36;
    g.fill();
    g.globalAlpha = 1;
    if (now) {
      g.strokeStyle = "rgba(255,255,255,0.75)";
      g.lineWidth = 1.25;
      g.stroke();
    }
    if (t < n.startMs) continue;
    g.save();
    g.clip();
    const top = y(n.midi + transpose) - barH / 2;
    if (!heard) {
      g.fillStyle = DARK[n.part];
      g.fillRect(x(n.startMs), top, (Math.min(t, end) - n.startMs) * pxPerMs, barH);
    } else {
      for (let i = 0; i < s.trace.length; i++) {
        const p = s.trace[i];
        if (p.t < n.startMs || p.t >= end || p.status === "off") continue;
        const next = s.trace[i + 1];
        const step = next && next.t > p.t ? Math.min(next.t - p.t, 80) : 40;
        // Before the notes are known ("free") the voice lights the bar in the part's own colour.
        g.fillStyle = p.status === "free" ? DARK[n.part] : gradient;
        g.globalAlpha = p.status === "near" ? 0.7 : 1;
        g.fillRect(x(p.t) - 0.5, top, step * pxPerMs + 1, barH);
      }
    }
    g.restore();
    g.globalAlpha = 1;
  }

  // The words, each under the note it is sung on.
  const family = getComputedStyle(canvas).fontFamily;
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
    g.globalAlpha = done ? 0.45 : word.mine ? 1 : 0.55;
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
      g.fillStyle = LIT.from;
      g.fillText(word.text, tx, cy);
      g.restore();
    }
    g.globalAlpha = 1;
  });
  g.textBaseline = "alphabetic";

  // What the voice just did: a short tail behind the line.
  g.lineWidth = 2.5;
  g.lineCap = "round";
  for (let i = 1; i < s.trace.length; i++) {
    const a = s.trace[i - 1];
    const b = s.trace[i];
    if (b.t < t - Math.min(pastMs, 700) || b.t - a.t > 160 || b.t < a.t || b.t > t + 100) continue;
    g.strokeStyle = STATUS_HEX[b.status];
    g.globalAlpha = Math.max(0.15, 1 - (t - b.t) / 700);
    g.beginPath();
    g.moveTo(x(a.t), y(a.midi));
    g.lineTo(x(b.t), y(b.midi));
    g.stroke();
  }
  g.globalAlpha = 1;

  // The line the notes run to.
  const beam = g.createLinearGradient(0, 0, 0, h);
  beam.addColorStop(0, "rgba(255,255,255,0.15)");
  beam.addColorStop(0.5, "rgba(255,255,255,0.95)");
  beam.addColorStop(1, "rgba(255,255,255,0.15)");
  g.save();
  g.shadowColor = LIT.glow;
  g.shadowBlur = 10;
  g.fillStyle = beam;
  g.fillRect(playX - 1, 0, 2, h);
  g.restore();

  // Where the voice is now: a bright dot on the line, with sparks when it is on the note.
  const last = s.trace.at(-1);
  if (last && Math.abs(last.t - t) < 260) {
    const py = y(last.midi);
    const on = last.status === "ok";
    g.save();
    g.shadowColor = on ? LIT.glow : STATUS_HEX[last.status];
    g.shadowBlur = on ? 18 : 8;
    g.fillStyle = on ? LIT.from : STATUS_HEX[last.status];
    g.beginPath();
    g.arc(playX, py, on ? 7 : 6, 0, Math.PI * 2);
    g.fill();
    g.restore();
    if (on && !calm) {
      for (let k = 0; k < 8; k++) {
        const age = ((t + k * 83) % 660) / 660;
        const angle = k * 2.4 + Math.floor((t + k * 83) / 660);
        const far = 8 + age * 22;
        g.globalAlpha = 1 - age;
        g.fillStyle = k % 2 ? LIT.from : "#ffffff";
        star(g, playX + Math.cos(angle) * far, py + Math.sin(angle) * far, 3.6 * (1 - age) + 1, 4);
        g.fill();
      }
      g.globalAlpha = 1;
    }
  }

  // A line just finished: one to three stars for how much of it the voice was on.
  const sung = phrasesOf(s.words).findLast((p) => p.mine && p.end <= t);
  if (sung && t - sung.end < STARS_MS && s.trace.length) {
    const share = shareSung(
      s.userNotes.filter((n) => n.startMs >= sung.start - 150 && n.startMs < sung.end),
      s.trace,
    );
    const stars = share === null ? 0 : STAR_SHARES.filter((need) => share >= need).length;
    if (stars) {
      const age = t - sung.end;
      const grow = calm ? 1 : Math.min(1, age / 220);
      g.save();
      g.globalAlpha = Math.min(1, (STARS_MS - age) / 300);
      g.shadowColor = LIT.glow;
      g.shadowBlur = 12;
      for (let i = 0; i < 3; i++) {
        star(g, playX + 24 + i * 24, 26, (i < stars ? 11 : 8) * grow, 5);
        g.fillStyle = i < stars ? LIT.from : "rgba(255,255,255,0.18)";
        g.fill();
      }
      g.restore();
    }
  }
}
