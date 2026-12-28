import type { CSSProperties, ReactNode } from "react";
import { cx } from "@/components/ui";
import "./ideaChips.css";

export interface ChipItem {
  key: string;
  label: string;
  /** Set for a chip that is a choice, not words for the box. */
  active?: boolean;
  /** Shown before the words in place of the coloured dot. */
  icon?: ReactNode;
  onClick: () => void;
}

/** A short list is repeated up to this many chips, so the line is wider than the page and never shows a gap. */
const ENOUGH = 12;

/** Seconds each chip takes to pass, so lines of every length move at about the same speed. */
const SECONDS_EACH = 3.6;

/** One line of chips that keeps moving from right to left (ideaChips.css). */
export function ChipLine({ label, items, className }: { label: string; items: ChipItem[]; className?: string }) {
  const line = Array.from({ length: Math.ceil(ENOUGH / Math.max(items.length, 1)) }, () => items).flat();

  return (
    // Left to right in every language, so the line always moves the same way.
    <div role="group" aria-label={label} dir="ltr" className={cx("ideas-view mt-7 w-full py-1", className)}>
      <div className="ideas-track" style={{ "--ideas-time": `${line.length * SECONDS_EACH}s` } as CSSProperties}>
        {/* The second copy only fills the gap the first leaves behind. */}
        {[0, 1].map((copy) => (
          <div key={copy} className={cx("flex gap-1.5 pe-1.5", copy === 1 && "ideas-copy")}>
            {line.map(({ key, label: text, active, icon, onClick }, i) => {
              // Each chip once for the keyboard and screen readers; the rest is only to be seen and tapped.
              const extra = copy === 1 || i >= items.length;
              return (
                <button
                  key={`${key}-${i}`}
                  type="button"
                  aria-hidden={extra || undefined}
                  tabIndex={extra ? -1 : undefined}
                  aria-pressed={active}
                  onClick={onClick}
                  className={cx(
                    "inline-flex h-[34px] cursor-pointer items-center gap-2 rounded-full px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors",
                    active ? "rang-chip-on" : "bg-card text-fg/90 hover:bg-card-hover hover:text-fg",
                  )}
                >
                  {icon ?? <span aria-hidden className="rang-dot" />}
                  <span dir="auto">{text}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
