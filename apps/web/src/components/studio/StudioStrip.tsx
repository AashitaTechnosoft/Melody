"use client";

import { Fragment } from "react";
import { ArrowRight, Blend, ImagePlus, Scissors, Zap } from "lucide-react";
import { formatMs, type VideoTransition } from "@songmate/shared";
import { mediaUrl } from "@/lib/api";
import { cx } from "@/components/ui";
import { TRANSITIONS } from "./StudioPanels";
import type { Turn } from "./StudioPreview";

const ICON: Record<VideoTransition, typeof Zap> = { flash: Zap, fade: Blend, slide: ArrowRight, cut: Scissors };

/**
 * The video from start to end: each photo as wide as its turn, with the part of the song it opens on and
 * its times, and a dot between two photos for the transition. A photo or a dot can be picked; the playhead
 * shows where the preview is.
 */
export function StudioStrip({
  turns,
  transitions,
  t,
  selected,
  gap,
  onPhoto,
  onGap,
  onAdd,
  summary,
}: {
  turns: Turn[];
  transitions: VideoTransition[];
  t: number;
  selected: number | null;
  gap: number | null;
  onPhoto: (i: number) => void;
  onGap: (i: number) => void;
  onAdd: () => void;
  summary: string;
}) {
  return (
    <section aria-label="Your video, photo by photo" className="flex h-full min-h-0 flex-col gap-2 sm:gap-2.5">
      <div className="flex justify-between gap-4 text-[13px] text-muted max-sm:hidden">
        <span>{summary}</span>
        <span>Tap a photo to move it, or a dot to change its transition</span>
      </div>
      <div className="flex min-h-0 flex-1 items-stretch overflow-x-auto max-sm:pr-4 sm:overflow-visible">
        {turns.map((turn, i) => {
          const ms = turn.endMs - turn.startMs;
          const on = selected === i;
          const here = t >= turn.startMs && t < turn.endMs;
          return (
            <Fragment key={`${turn.photo.id}-${i}`}>
              <div className="flex min-w-0 flex-col gap-1.5 max-sm:shrink-0" style={{ flexGrow: ms, flexBasis: 0, minWidth: `${Math.max(64, Math.min(140, ms / 100))}px` }}>
                <button
                  type="button"
                  onClick={() => onPhoto(i)}
                  aria-pressed={on}
                  aria-label={`Photo ${i + 1}${turn.label ? `, ${turn.label}` : ""}, ${formatMs(turn.startMs)} to ${formatMs(turn.endMs)}`}
                  className={cx(
                    "relative min-h-[52px] flex-1 overflow-hidden rounded-[10px] bg-fg/[0.05] bg-cover bg-center transition-shadow duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:rounded-xl",
                    on && "shadow-[inset_0_0_0_2px_var(--color-fg)]",
                  )}
                  style={{ backgroundImage: `url(${mediaUrl(turn.photo.url)})` }}
                >
                  {here && <span aria-hidden className="absolute inset-y-0 w-0.5 rounded-full bg-white shadow-[0_0_4px_rgba(0,0,0,.6)]" style={{ left: `${((t - turn.startMs) / ms) * 100}%` }} />}
                </button>
                <span className="truncate text-[11px] text-muted sm:text-xs">
                  <b className="font-semibold text-fg">{turn.label || `Photo ${i + 1}`}</b>
                  <span className="max-sm:hidden">
                    {" "}
                    · {formatMs(turn.startMs)}–{formatMs(turn.endMs)}
                  </span>
                </span>
              </div>
              {i < turns.length - 1 && (
                <div className="flex w-7 shrink-0 items-center justify-center pb-5 sm:w-9">
                  <GapDot i={i} value={transitions[i]} picked={gap === i} onPick={onGap} />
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
            <span className="max-sm:sr-only">Add photos</span>
          </button>
          <span className="text-[11px] sm:text-xs">&nbsp;</span>
        </div>
      </div>
    </section>
  );
}

function GapDot({ i, value, picked, onPick }: { i: number; value: VideoTransition; picked: boolean; onPick: (i: number) => void }) {
  const Icon = ICON[value];
  return (
    <button
      type="button"
      onClick={() => onPick(i)}
      aria-pressed={picked}
      aria-label={`Transition between photo ${i + 1} and ${i + 2}: ${TRANSITIONS.find((x) => x.value === value)?.label}`}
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
