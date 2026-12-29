"use client";

import { useEffect, useRef, useState, type ComponentProps, type CSSProperties, type PointerEvent } from "react";
import { cx, LinkButton } from "@/components/ui";
import "./MusicButton.css";

const GLYPHS = ["♪", "♫", "♩", "♬"];
const COLORS = ["var(--sm-accent)", "var(--sm-accent2)", "#f59e0b", "#e0407e", "#ee5a24"];

/** The front edge of a wave of colour: a sound wave running down it, four periods tall so it can roll. */
export const EDGE = `M0 0H9${[0, 20, 40, 60].map((y) => `C17 ${y + 3} 17 ${y + 7} 9 ${y + 10}S1 ${y + 17} 9 ${y + 20}`).join("")}H0Z`;

/** A note leaving the button: where it starts (% across) and how it flies. */
type Note = { id: number; x: number; glyph: string; color: string; size: number; dx: number; dy: number; turn: number; wait: number };

const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const between = (min: number, max: number) => min + Math.random() * (max - min);

/** Slides a layer of colour over its button from one side (-1 left, 1 right), or off past that side. */
function sweep(layer: HTMLElement | null, side: -1 | 1, into: boolean, seconds: number) {
  if (!layer?.parentElement) return;
  const away = `translateX(${side * 102}%)`;
  if (into) {
    const host = layer.parentElement.getBoundingClientRect();
    const box = layer.getBoundingClientRect();
    // Out of sight: jump to the side the pointer came from, then slide in from there.
    if (box.right <= host.left + 1 || box.left >= host.right - 1) {
      layer.style.transition = "none";
      layer.style.transform = away;
      void layer.offsetWidth;
      layer.style.transition = "";
    }
  }
  layer.style.transitionDuration = `${seconds}s`;
  layer.style.transform = into ? "translateX(0)" : away;
}

function Wave({ ref, className }: { ref: React.Ref<HTMLSpanElement>; className?: string }) {
  return (
    <span ref={ref} aria-hidden className={cx("mbtn-tide", className)}>
      {(["left", "right"] as const).map((end) => (
        <span key={end} className={`mbtn-edge mbtn-${end}`}>
          <svg viewBox="0 0 18 80" preserveAspectRatio="none">
            <path d={EDGE} transform={end === "left" ? "matrix(-1 0 0 1 18 0)" : undefined} />
          </svg>
        </span>
      ))}
      <span className="mbtn-body" />
    </span>
  );
}

/**
 * A LinkButton that plays when pointed at: a sound wave of colour washes across it from the side the
 * pointer came in (and leaves by the side it goes out), and music notes rise from under the pointer.
 * Keyboard focus does the same; with reduced motion only the colour changes.
 */
export function MusicLinkButton({ variant = "primary", className, children, onClick, ...props }: ComponentProps<typeof LinkButton>) {
  const echo = useRef<HTMLSpanElement>(null);
  const tide = useRef<HTMLSpanElement>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const made = useRef(0);
  const stream = useRef<number | undefined>(undefined);
  /** Where the pointer is across the button, 0 to 1, and where it last let a note go. */
  const at = useRef(0.5);
  const lastAt = useRef(0.5);

  const release = (count: number) => {
    if (calm()) return;
    const born = Array.from({ length: count }, (_, i): Note => {
      const n = made.current++;
      const spread = count > 1 ? 0.45 : 0.18;
      return {
        id: n,
        x: Math.min(0.94, Math.max(0.06, at.current + between(-spread, spread))) * 100,
        glyph: GLYPHS[n % GLYPHS.length],
        color: COLORS[n % COLORS.length],
        size: between(18, 30),
        dx: between(-46, 46),
        dy: -between(54, 112),
        turn: between(-32, 32),
        wait: i * 0.06,
      };
    });
    setNotes((all) => [...all, ...born].slice(-30));
  };

  const stop = () => window.clearInterval(stream.current);
  useEffect(() => () => window.clearInterval(stream.current), []);

  const play = (side: -1 | 1) => {
    sweep(echo.current, side, true, 0.4);
    sweep(tide.current, side, true, 0.62);
    stop();
    if (calm()) return;
    release(4);
    stream.current = window.setInterval(() => release(1), 260);
  };
  const rest = (side: -1 | 1) => {
    sweep(tide.current, side, false, 0.5);
    sweep(echo.current, side, false, 0.72);
    stop();
  };

  const track = (e: PointerEvent<HTMLSpanElement>): -1 | 1 => {
    const box = e.currentTarget.getBoundingClientRect();
    at.current = (e.clientX - box.left) / box.width;
    return at.current < 0.5 ? -1 : 1;
  };

  return (
    <span
      className={cx("mbtn-wrap", variant === "secondary" && "mbtn-soft")}
      onPointerEnter={(e) => {
        const side = track(e);
        lastAt.current = at.current;
        play(side);
      }}
      onPointerMove={(e) => {
        track(e);
        // Running the pointer along the button plays it: a note each time it has moved on a bit.
        if (Math.abs(at.current - lastAt.current) < 0.14) return;
        lastAt.current = at.current;
        release(1);
      }}
      onPointerLeave={(e) => rest(track(e))}
      onFocus={(e) => {
        if (!e.target.matches(":focus-visible")) return;
        at.current = 0.5;
        play(-1);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.matches(":hover")) rest(1);
      }}
    >
      <LinkButton
        variant={variant}
        className={cx("mbtn", className)}
        onClick={(e) => {
          release(8);
          stop();
          onClick?.(e);
        }}
        {...props}
      >
        <Wave ref={echo} className="mbtn-echo" />
        <Wave ref={tide} />
        <span className="mbtn-label">{children}</span>
      </LinkButton>
      <span aria-hidden className="mbtn-notes">
        {notes.map((n) => (
          <span
            key={n.id}
            className="mbtn-note"
            onAnimationEnd={() => setNotes((all) => all.filter((o) => o.id !== n.id))}
            style={{ left: `${n.x}%`, color: n.color, fontSize: n.size, animationDelay: `${n.wait}s`, "--dx": `${n.dx}px`, "--dy": `${n.dy}px`, "--turn": `${n.turn}deg` } as CSSProperties}
          >
            <span className="mbtn-sway">{n.glyph}</span>
          </span>
        ))}
      </span>
    </span>
  );
}
