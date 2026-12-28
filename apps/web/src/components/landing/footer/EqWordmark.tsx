"use client";

import { useEffect, useId, useRef, type RefObject } from "react";
import type { MidiNote } from "@songmate/shared";
import { useReducedMotion } from "@/components/story/useTick";

/*
 * The big "melody" with an equalizer dancing inside its letters. The bars move on their own; while the
 * player plays a tune, each note also pushes up the bars near its pitch (low notes left, high right).
 * The rects are changed directly, about 30 times a second, and only while the word is on screen.
 */

const BARS = 96;
const WIDTH = 1320;
/** The notes the tunes use, spread over the word's width. */
const LOW = 41;
const HIGH = 76;

/** What is sounding right now, and how strongly (1 as it starts, fading). */
export type Hit = { midi: number; strength: number };

export function hitsAt(notes: readonly MidiNote[], ms: number): Hit[] {
  const hits: Hit[] = [];
  for (const n of notes) {
    const age = ms - n.startMs;
    if (age < 0 || age > n.durMs + 250) continue;
    hits.push({ midi: n.midi, strength: (n.velocity / 96) * Math.max(0, 1 - age / (n.durMs + 250)) });
  }
  return hits;
}

function barHeight(i: number, t: number, hits: Hit[]): number {
  let h = 232 + 48 * Math.sin(i * 0.21 - t * 2.4) + 30 * Math.sin(i * 0.57 + t * 3.7) + 18 * Math.sin(i * 1.3 - t * 5);
  // With a tune playing the resting wave sits lower, so the notes stand out.
  if (hits.length) h -= 45;
  for (const hit of hits) {
    const at = ((hit.midi - LOW) / (HIGH - LOW)) * (BARS - 1);
    h += 130 * hit.strength * Math.exp(-((i - at) ** 2) / 30);
  }
  return Math.max(150, Math.min(318, h));
}

const rectY = (h: number) => (300 - h).toFixed(1);
const rectHeight = (h: number) => (h + 30).toFixed(1);

/** The frame shown before the page is running, and with reduced motion. */
const STILL = Array.from({ length: BARS }, (_, i) => barHeight(i, 1.35, []));

const wordProps = {
  x: WIDTH / 2,
  y: 252,
  textAnchor: "middle" as const,
  fontWeight: 900,
  fontSize: 340,
  letterSpacing: -14,
  textLength: 1300,
  lengthAdjust: "spacingAndGlyphs" as const,
  style: { fontFamily: "var(--font-body), Inter, system-ui, sans-serif" },
};

export function EqWordmark({ sounding, className }: { /** What is playing now; empty when nothing is. */ sounding: RefObject<() => Hit[]>; className?: string }) {
  const id = useId().replace(/[^\w-]/g, "");
  const clip = `sf-clip-${id}`;
  const paint = `sf-paint-${id}`;
  const svg = useRef<SVGSVGElement>(null);
  const bars = useRef<(SVGRectElement | null)[]>([]);
  const still = useReducedMotion();

  useEffect(() => {
    const el = svg.current;
    if (!el || still) return;
    let frame = 0;
    let drawn = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - drawn < 30) return;
      drawn = now;
      const hits = sounding.current?.() ?? [];
      for (let i = 0; i < BARS; i++) {
        const rect = bars.current[i];
        if (!rect) continue;
        const h = barHeight(i, now / 1000, hits);
        rect.setAttribute("y", rectY(h));
        rect.setAttribute("height", rectHeight(h));
      }
    };
    const watch = new IntersectionObserver((entries) => {
      cancelAnimationFrame(frame);
      // Several changes can come in one call: the last is how things are now.
      if (entries.at(-1)?.isIntersecting) frame = requestAnimationFrame(draw);
    });
    watch.observe(el);
    return () => {
      watch.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [still, sounding]);

  return (
    // A brand name: the same in every language, and never mirrored. Only decoration, so no clicks: the
    // letters' boxes reach above the picture, over the player's buttons.
    <svg ref={svg} viewBox="0 0 1320 330" className={className} style={{ direction: "ltr", pointerEvents: "none", userSelect: "none" }} aria-hidden>
      <defs>
        <linearGradient id={paint} x1="0" x2={WIDTH} y1="0" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#e0407e" />
          <stop offset=".45" stopColor="#ff4d5e" />
          <stop offset="1" stopColor="#ff9a3c" />
        </linearGradient>
        <clipPath id={clip}>
          <text {...wordProps}>melody</text>
        </clipPath>
      </defs>
      <text {...wordProps} fill={`url(#${paint})`} fillOpacity={0.24}>
        melody
      </text>
      <g clipPath={`url(#${clip})`} fill={`url(#${paint})`}>
        {STILL.map((h, i) => (
          <rect
            key={i}
            ref={(rect) => {
              bars.current[i] = rect;
            }}
            x={((i * WIDTH) / BARS + 1.5).toFixed(2)}
            width={(WIDTH / BARS - 3).toFixed(2)}
            y={rectY(h)}
            height={rectHeight(h)}
            rx={3}
          />
        ))}
      </g>
    </svg>
  );
}
