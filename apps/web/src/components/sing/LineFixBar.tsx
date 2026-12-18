"use client";

import { useEffect, useRef } from "react";
import { RotateCcw, Undo2, X } from "lucide-react";
import type { LyricLine } from "@songmate/shared";
import { useT } from "@/lib/i18n";

/** One tap moves a line this much. */
export const LINE_NUDGE_MS = 250;

const at = (ms: number) => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(2).padStart(5, "0")}`;

/**
 * Fixing when one line is sung, under the lyrics: "It starts now" while the music plays, or a quarter of a
 * second earlier / later, and undo. Escape closes it.
 */
export function LineFixBar({
  line,
  canTapNow,
  hint,
  canUndo,
  onNow,
  onNudge,
  onReplay,
  onUndo,
  onClose,
}: {
  line: LyricLine;
  /** The real band is playing, so a tap can be timed against it. */
  canTapNow: boolean;
  /** What to do next, or what went wrong. */
  hint: string;
  canUndo: boolean;
  onNow: () => void;
  onNudge: (ms: number) => void;
  /** Back a few seconds before the line, playing. */
  onReplay: () => void;
  onUndo: () => void;
  onClose: () => void;
}) {
  const t = useT("singStudio");
  const nowRef = useRef<HTMLButtonElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  // Opened from a line: straight to the button that matters, for keyboards too.
  useEffect(() => {
    (nowRef.current?.disabled ? boxRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)") : nowRef.current)?.focus({ preventScroll: true });
  }, [line.id]);
  const icon = "grid size-11 shrink-0 place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-fg/[0.06] hover:text-fg disabled:pointer-events-none disabled:opacity-30";
  const step = "h-11 min-w-11 shrink-0 rounded-full px-2 text-sm font-semibold tabular-nums text-fg transition-colors duration-150 hover:bg-fg/[0.06] sm:px-3.5";
  return (
    <div
      ref={boxRef}
      id="line-fix"
      role="group"
      aria-label={t("fixBarLabel")}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
      className="shrink-0 border-t border-line px-1.5 pt-1 pb-1.5 sm:px-3"
    >
      <div className="flex items-center gap-2 pl-2">
        <p className="min-w-0 flex-1 truncate text-sm">
          <span className="text-muted">{t("startsAt", { at: at(line.startMs) })}</span>
          <span className="font-medium">{line.text}</span>
        </p>
        <button type="button" onClick={onClose} aria-label={t("doneFixing")} className={icon}>
          <X className="size-4" />
        </button>
      </div>
      <div className="flex items-center gap-0.5 sm:gap-1">
        <button type="button" onClick={onReplay} aria-label={t("hearLineAgain")} title={t("hearAgain")} className={icon}>
          <RotateCcw className="size-4" />
        </button>
        <button type="button" onClick={() => onNudge(-LINE_NUDGE_MS)} aria-label={t("earlierLabel")} className={step}>
          −0.25<span className="max-sm:hidden"> s</span>
        </button>
        <button
          ref={nowRef}
          type="button"
          onClick={onNow}
          disabled={!canTapNow}
          className="h-11 min-w-0 flex-1 truncate rounded-full bg-accent px-3 text-sm font-semibold text-accent-ink transition-colors duration-150 hover:bg-accent/90 active:scale-[0.98] disabled:opacity-40"
        >
          {t("startsNow")}
        </button>
        <button type="button" onClick={() => onNudge(LINE_NUDGE_MS)} aria-label={t("laterLabel")} className={step}>
          +0.25<span className="max-sm:hidden"> s</span>
        </button>
        <button type="button" onClick={onUndo} disabled={!canUndo} aria-label={t("undoLabel")} title={t("undo")} className={icon}>
          <Undo2 className="size-4" />
        </button>
      </div>
      <p aria-live="polite" className="px-2 pt-0.5 text-xs text-muted">
        {hint}
      </p>
    </div>
  );
}
