"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { ArrowRight, Blend, ImagePlus, Repeat2, Scissors, Zap } from "lucide-react";
import { formatMs, type VideoTransition } from "@songmate/shared";
import { mediaUrl } from "@/lib/api";
import { cx } from "@/components/ui";
import { TRANSITIONS } from "./StudioPanels";
import type { Turn } from "./StudioPreview";
import { useT } from "@/lib/i18n";

const ICON: Record<VideoTransition, typeof Zap> = { flash: Zap, fade: Blend, slide: ArrowRight, cut: Scissors };

/** How far a mouse moves before a press becomes a drag; how long a finger holds still before it does (else it scrolls). */
const DRAG_PX = 6;
const HOLD_MS = 280;
const HOLD_SLOP_PX = 10;

interface Press {
  from: number;
  pointerId: number;
  x: number;
  y: number;
  touch: boolean;
  timer: number;
}

/**
 * Dragging photos along the strip to change their order, with a mouse or (after a short hold, so a swipe
 * still scrolls) a finger. `to` is the photo's new place, counted as `onMove` takes it (the others in order).
 */
function useDragOrder(count: number, onMove: (from: number, to: number) => void) {
  const press = useRef<Press | null>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const dragging = useRef(false);
  const dropped = useRef(false);
  const strip = useRef<HTMLDivElement>(null);

  /** Where the photo would go if dropped at `x`: how many of the others are left of it. */
  const slotAt = (from: number, x: number) => {
    let to = 0;
    strip.current?.querySelectorAll<HTMLElement>("[data-turn]").forEach((el) => {
      if (Number(el.dataset.turn) === from) return;
      const r = el.getBoundingClientRect();
      if (r.left + r.width / 2 < x) to++;
    });
    return to;
  };

  const start = (p: Press, el: Element, x: number) => {
    dragging.current = true;
    setDrag({ from: p.from, to: slotAt(p.from, x) });
    el.setPointerCapture?.(p.pointerId);
  };

  const end = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
    dragging.current = false;
    setDrag(null);
  };

  // While a finger drags, the strip must not scroll under it (only a listener that isn't passive can stop that).
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const stop = (e: TouchEvent) => {
      if (dragging.current) e.preventDefault();
    };
    el.addEventListener("touchmove", stop, { passive: false });
    return () => el.removeEventListener("touchmove", stop);
  }, []);

  /** On each photo's button, which carries its place as data-turn. */
  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      // A drop the browser sent no click for: this press is a new one.
      dropped.current = false;
      if (count < 2 || (e.pointerType === "mouse" && e.button !== 0)) return;
      const el = e.currentTarget;
      const touch = e.pointerType !== "mouse";
      const p: Press = { from: Number(el.dataset.turn), pointerId: e.pointerId, x: e.clientX, y: e.clientY, touch, timer: 0 };
      if (touch) p.timer = window.setTimeout(() => press.current === p && start(p, el, p.x), HOLD_MS);
      press.current = p;
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const p = press.current;
      if (!p || e.pointerId !== p.pointerId) return;
      if (dragging.current) {
        const to = slotAt(p.from, e.clientX);
        setDrag((d) => (d && d.to !== to ? { ...d, to } : d));
        return;
      }
      const moved = Math.hypot(e.clientX - p.x, e.clientY - p.y);
      // A finger that moves before the hold is a swipe: let the strip scroll.
      if (p.touch) {
        if (moved > HOLD_SLOP_PX) end();
      } else if (moved > DRAG_PX) start(p, e.currentTarget, e.clientX);
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      const p = press.current;
      if (!p || e.pointerId !== p.pointerId) return;
      if (dragging.current) {
        dropped.current = true;
        const to = slotAt(p.from, e.clientX);
        if (to !== p.from) onMove(p.from, to);
      }
      end();
    },
    onPointerCancel: end,
    onLostPointerCapture: () => dragging.current && end(),
    onContextMenu: (e: React.MouseEvent) => {
      // A held finger opens no menu.
      if (press.current?.touch) e.preventDefault();
    },
    // The click that ends a drag picks nothing.
    onClickCapture: (e: React.MouseEvent) => {
      if (!dropped.current) return;
      dropped.current = false;
      e.stopPropagation();
      e.preventDefault();
    },
  };

  /** The gap the photo would land in, as a place between photos in the strip (0: before the first; count: after the last); null: where it is. */
  const landing = drag && drag.to !== drag.from ? (drag.to < drag.from ? drag.to : drag.to + 1) : null;

  return { strip, drag, landing, handlers };
}


/**
 * The video from start to end: each turn as wide as it lasts, with the part of the song it opens on and
 * its times, and a dot between two turns for the transition. A photo or a dot can be picked, and a photo
 * dragged to another place (an opening photo coming back moves with the opening one, so it isn't dragged);
 * the playhead shows where the preview is.
 */
export function StudioStrip({
  turns,
  transitions,
  t,
  selectedId,
  gap,
  onPhoto,
  onGap,
  onAdd,
  onMove,
  summary,
}: {
  turns: Turn[];
  transitions: VideoTransition[];
  t: number;
  /** The photo picked: each of its turns shows it. */
  selectedId: string | null;
  gap: number | null;
  onPhoto: (i: number) => void;
  onGap: (i: number) => void;
  onAdd: () => void;
  /** A photo dragged from one place to another, counted among the photos' first turns (`to` among the others, as the studio's move takes it). */
  onMove: (from: number, to: number) => void;
  summary: string;
}) {
  const w = useT("studioParts");
  // Each photo's place among the photos (its first turn); null for a turn where a photo comes back.
  const places: (number | null)[] = [];
  let count = 0;
  for (const turn of turns) places.push(turn.again ? null : count++);
  const { strip, drag, landing, handlers } = useDragOrder(count, onMove);
  /** The gap between turns the bar shows in (0: before the first turn; turns.length: after the last). */
  const barAt = landing === null ? null : landing < count ? places.indexOf(landing) : places.findLastIndex((x) => x !== null) + 1;
  /** The accent bar where a dragged photo would land. */
  const bar = <span aria-hidden className="pointer-events-none absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 rounded-full bg-accent shadow-[0_0_8px_var(--color-accent)]" />;
  return (
    <section aria-label={w("strip")} className="flex h-full min-h-0 flex-col gap-2 sm:gap-2.5">
      <div className="flex justify-between gap-4 text-[13px] text-muted max-sm:hidden">
        <span>{summary}</span>
        <span>{w("stripHint")}</span>
      </div>
      <div ref={strip} className="flex min-h-0 flex-1 items-stretch overflow-x-auto max-sm:pr-4 sm:overflow-visible">
        {turns.map((turn, i) => {
          const ms = turn.endMs - turn.startMs;
          const on = selectedId === turn.photo.id;
          const place = places[i];
          const here = t >= turn.startMs && t < turn.endMs;
          return (
            <Fragment key={`${turn.photo.id}-${i}`}>
              <div
                className={cx("relative flex min-w-0 flex-col gap-1.5 transition-opacity duration-150 max-sm:shrink-0", place !== null && drag?.from === place && "opacity-40")}
                style={{ flexGrow: ms, flexBasis: 0, minWidth: `${Math.max(64, Math.min(140, ms / 100))}px` }}
              >
                {barAt === 0 && i === 0 && <span className="absolute inset-y-0 -left-2 w-0">{bar}</span>}
                {barAt === turns.length && i === turns.length - 1 && <span className="absolute inset-y-0 -right-2 w-0">{bar}</span>}
                <button
                  type="button"
                  {...(place !== null && { "data-turn": place, ...handlers })}
                  onClick={() => onPhoto(i)}
                  aria-pressed={on}
                  aria-label={w(turn.label ? "turnLabelPart" : "turnLabel", {
                    name: turn.again ? w("openingAgain") : turn.group === "opening" ? w("turnOpening", { n: place! + 1 }) : turn.group === "closing" ? w("turnClosing", { n: place! + 1 }) : w("photoN", { n: place! + 1 }),
                    part: turn.label,
                    from: formatMs(turn.startMs),
                    to: formatMs(turn.endMs),
                  })}
                  className={cx(
                    "relative min-h-[52px] flex-1 touch-pan-x overflow-hidden rounded-[10px] bg-fg/[0.05] bg-cover bg-center transition-shadow duration-150 select-none [-webkit-touch-callout:none] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:rounded-xl",
                    place !== null && "cursor-grab active:cursor-grabbing",
                    on && "shadow-[inset_0_0_0_2px_var(--color-fg)]",
                  )}
                  style={{ backgroundImage: `url(${mediaUrl(turn.photo.url)})` }}
                >
                  {(turn.again || turn.group !== "story") && (
                    <span aria-hidden className="absolute top-1 left-1 inline-flex items-center gap-0.5 rounded-md bg-black/60 px-1 py-px text-[10px] font-semibold text-white">
                      {turn.again ? (
                        <>
                          <Repeat2 className="size-3" /> {w("again")}
                        </>
                      ) : (
                        w(turn.group === "opening" ? "opening" : "closing")
                      )}
                    </span>
                  )}
                  {here && <span aria-hidden className="absolute inset-y-0 w-0.5 rounded-full bg-white shadow-[0_0_4px_rgba(0,0,0,.6)]" style={{ left: `${((t - turn.startMs) / ms) * 100}%` }} />}
                </button>
                <span className="truncate text-[11px] text-muted sm:text-xs">
                  <b className="font-semibold text-fg">{turn.label || (turn.again ? w("again") : w("photoN", { n: place! + 1 }))}</b>
                  <span className="max-sm:hidden">
                    {" "}
                    · {formatMs(turn.startMs)}–{formatMs(turn.endMs)}
                  </span>
                </span>
              </div>
              {i < turns.length - 1 && (
                <div className="relative flex w-7 shrink-0 items-center justify-center pb-5 sm:w-9">
                  {barAt === i + 1 ? bar : <GapDot i={i} value={transitions[i]} picked={gap === i} onPick={onGap} />}
                </div>
              )}
            </Fragment>
          );
        })}
        <div className="ml-2 flex w-[52px] shrink-0 flex-col gap-1.5 sm:ml-3 sm:w-[104px]">
          <button
            type="button"
            onClick={onAdd}
            className="flex min-h-[52px] flex-1 items-center justify-center gap-1.5 rounded-[10px] border-[1.5px] border-dashed border-line-strong text-[13px] font-semibold text-muted transition-colors duration-150 hover:border-fg/40 hover:text-fg sm:rounded-xl"
          >
            <ImagePlus className="size-5 sm:size-4" aria-hidden />
            <span className="max-sm:sr-only">{w("addPhotos")}</span>
          </button>
          <span className="text-[11px] sm:text-xs">&nbsp;</span>
        </div>
      </div>
    </section>
  );
}

function GapDot({ i, value, picked, onPick }: { i: number; value: VideoTransition; picked: boolean; onPick: (i: number) => void }) {
  const Icon = ICON[value];
  const w = useT("studioParts");
  return (
    <button
      type="button"
      onClick={() => onPick(i)}
      aria-pressed={picked}
      aria-label={w("transitionBetween", { a: i + 1, b: i + 2, name: TRANSITIONS.find((x) => x.value === value)?.label ?? "" })}
      title={TRANSITIONS.find((x) => x.value === value)?.label}
      className={cx(
        "grid size-[26px] place-items-center rounded-full transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:size-[30px]",
        picked ? "bg-accent text-accent-ink" : "bg-fg/[0.1] text-fg hover:bg-fg/[0.16]",
      )}
    >
      <Icon className="size-3.5" aria-hidden />
    </button>
  );
}
