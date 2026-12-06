"use client";

import { useRef } from "react";
import { partProgress, wordProgress, type WordTiming } from "@songmate/shared";
import { c } from "@/lib/theme";
import { useFrame, type Clock } from "./clock";

/**
 * What the mic heard while singing, as lyric times (ms) in order: every frame it listened to, and those
 * with a voice in them. Kept in a ref and pushed to on every mic frame, so the lines read it each
 * animation frame without rendering.
 */
export interface Heard {
  /** Every mic frame, voice or not: a word is judged only where the mic was listening. */
  listened: number[];
  /** The frames with a voice in them. */
  times: number[];
  /** Song time one mic frame covers: the time between two frames, times the tempo. */
  stepMs: number;
  /** The room's own level (mic RMS when no one sings): falls to a quiet frame at once, rises only slowly. */
  floor: number;
}

export const newHeard = (stepMs = 40): Heard => ({ listened: [], times: [], stepMs, floor: LOUD_MIN });

/** A frame this loud (RMS) counts as voice even without a clear pitch... */
const LOUD_MIN = 0.02;
/** ...and this many times the room's level. */
const LOUD_OVER_FLOOR = 4;
/** How fast the room level follows louder frames, per frame (about 40 s to catch up). */
const FLOOR_RISE = 0.001;

/**
 * Push one mic frame at lyric time `t`. A voice is a clear pitch, or a frame well above the room's level:
 * a soft, breathy or reverby voice often has no clear pitch on many of its frames, yet it is singing.
 */
export function hear(h: Heard, t: number, pitched: boolean, rms = 0) {
  h.listened.push(t);
  h.floor = rms < h.floor ? rms : h.floor + (rms - h.floor) * FLOOR_RISE;
  if (pitched || rms > Math.max(LOUD_MIN, LOUD_OVER_FLOOR * h.floor)) h.times.push(t);
}

/** A word is judged this long after it ends, once the mic frames for its last moments are in. */
const JUDGE_AFTER_MS = 250;
/**
 * Singing a little early or late still counts for the word (the word times can be off by this much too): the
 * word's time is slid this far either way. Slid, not widened, so the words around it don't count for it.
 */
const SLACK_MS = 160;
/** A word needs a voice through this share of its time (and at least 80 ms) to count as sung. */
const VOICED_SHARE = 0.35;
/**
 * A word is judged only when the mic heard at least this share of its time: not before the take began,
 * nor while the browser slowed the mic down (a tab in the background gets about one frame a second).
 */
const LISTENED_SHARE = 0.6;
/** The word being sung lights up while a voice was heard this recently. */
const NOW_MS = 300;

/** First index in sorted `xs` with a value >= x. */
function lowerBound(xs: number[], x: number) {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Frames in sorted `xs` from `a` to `b`. */
const within = (xs: number[], a: number, b: number) => lowerBound(xs, b) - lowerBound(xs, a);

/**
 * A word the mic listened to all through that went by with too little voice in it: under VOICED_SHARE of
 * its time (and 80 ms) wherever it is slid within SLACK_MS. A word the mic did not hear the whole of is never marked.
 */
function missed(w: WordTiming, heard: Heard) {
  const dur = w.endMs - w.startMs;
  if (within(heard.listened, w.startMs, w.endMs) * heard.stepMs < LISTENED_SHARE * dur) return false;
  const need = Math.max(80, VOICED_SHARE * dur);
  for (let s = -SLACK_MS; s <= SLACK_MS; s += 20) if (within(heard.times, w.startMs + s, w.endMs + s) * heard.stepMs >= need) return false;
  return true;
}

type Edges = Map<HTMLElement, { width: number; xs: number[] }>;

/** Where each syllable of a word starts and ends across it, in px; measured again only when its width changes. */
function edges(el: HTMLElement, w: WordTiming, cache: Edges) {
  const width = el.offsetWidth;
  const hit = cache.get(el);
  if (hit && hit.width === width) return hit.xs;
  const xs = [0];
  const text = el.firstChild;
  if (text?.nodeType === Node.TEXT_NODE && w.parts.length > 1) {
    const left = el.getBoundingClientRect().left;
    const range = document.createRange();
    const len = text.textContent?.length ?? 0;
    let at = 0;
    for (const p of w.parts.slice(0, -1)) {
      at += p.text.length;
      range.setStart(text, 0);
      range.setEnd(text, Math.min(at, len));
      xs.push(range.getBoundingClientRect().right - left);
    }
  }
  xs.push(width);
  cache.set(el, { width, xs });
  return xs;
}

/**
 * Typed in time: sung words are in colour, and the word being sung fills from left to right one sung
 * syllable at a time, each over its own note, so a held syllable fills slowly and the fill never runs
 * ahead to the next one. The words to come stay readable. The fill is set on every frame straight on the
 * page, not through React, so it never steps.
 *
 * With `heard` (the user's own line, mic on): the word being sung lights up while the mic hears a voice,
 * and a word that went by without one stays unfilled with a red wavy line under it.
 */
export function TypedLine({ words, clock, color, rest = c.text, heard }: { words: WordTiming[]; clock: Clock; color: string; rest?: string; heard?: { current: Heard } }) {
  const refs = useRef<(HTMLSpanElement | null)[]>([]);
  const boxes = useRef<(HTMLSpanElement | null)[]>([]);
  const cache = useRef<Edges>(new Map());
  useFrame(clock, (t) => {
    const { index } = wordProgress(words, t);
    const h = heard?.current;
    const voice = !!h && h.times.length > 0 && h.times[h.times.length - 1] >= t - NOW_MS;
    words.forEach((w, i) => {
      const el = refs.current[i];
      if (!el) return;
      const miss = !!h && t >= w.endMs + JUDGE_AFTER_MS && missed(w, h);
      let fill = "0px";
      if (!miss && i < index) fill = "100%";
      else if (!miss && i === index) {
        const { index: p, frac } = partProgress(w, t);
        const xs = edges(el, w, cache.current);
        if (p >= 0) fill = `${(xs[p] + frac * (xs[p + 1] - xs[p])).toFixed(1)}px`;
      }
      // The word being sung keeps its line under it until the next word starts: a held note stays on its word.
      const until = i + 1 < words.length ? words[i + 1].startMs : w.endMs;
      const state = miss ? "missed" : i < index || (i === index && t >= until) ? "sung" : i === index ? "now" : "next";
      el.style.setProperty("--fill", fill);
      if (el.dataset.word !== state) {
        el.dataset.word = state;
        el.style.textDecorationColor = miss ? c.danger : color;
      }
      const box = boxes.current[i];
      const lit = state === "now" && voice && t >= w.startMs;
      if (box && box.hasAttribute("data-heard") !== lit) box.toggleAttribute("data-heard", lit);
    });
  });
  return words.map((w, i) => (
    <span key={i}>
      {i > 0 && " "}
      <span
        ref={(el) => {
          boxes.current[i] = el;
        }}
        className="rounded-md transition-[background-color] duration-150 data-[heard]:bg-[color-mix(in_srgb,var(--heard)_20%,transparent)]"
        style={{ ["--heard" as string]: color }}
      >
        <span
          ref={(el) => {
            refs.current[i] = el;
          }}
          className="rounded-sm box-decoration-clone decoration-[3px] underline-offset-[6px] data-[word=missed]:underline data-[word=missed]:decoration-wavy data-[word=now]:underline"
          style={{
            // The colour only paints inside the box, and Hindi vowel signs reach past it.
            padding: "0.25em 0.06em",
            margin: "0 -0.06em",
            // Cut by width, not into two elements: Hindi letters join up and must stay in one run of text.
            backgroundImage: `linear-gradient(90deg, ${color} var(--fill, 0px), ${rest} var(--fill, 0px))`,
            WebkitBackgroundClip: "text",
            backgroundClip: "text",
            color: "transparent",
            textDecorationColor: color,
          }}
        >
          {/* The syllables are measured on this text: the same characters they are made of. */}
          {w.text.normalize("NFC")}
        </span>
      </span>
    </span>
  ));
}
