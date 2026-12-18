"use client";

import { partColor, c } from "@/lib/theme";
import { scoreColor } from "@/lib/songs";
import { useT } from "@/lib/i18n";
import type { Part } from "@songmate/shared";

/*
 * The parts of components/ui.tsx that show words: client components (they read the language), exported
 * from ui.tsx as before. ui.tsx itself stays usable from server components.
 */

const cx = (...cls: (string | false | null | undefined)[]) => cls.filter(Boolean).join(" ");

const PART_WORD = { male: "partMale", female: "partFemale", both: "partBoth" } as const;

/** Quiet outlined tag: a part-coloured dot plus the part name. */
export function PartTag({ part, onClick, className }: { part: Part; onClick?: () => void; className?: string }) {
  const t = useT("commonUi");
  const cls = cx(
    "inline-flex h-7 min-w-[4.75rem] items-center gap-1.5 rounded-lg bg-fg/[0.06] px-2 text-xs font-medium text-fg",
    className,
  );
  const body = (
    <>
      {/* The same classes as ui.tsx's <PartDot className="size-2" />. */}
      <span className="inline-block size-2.5 rounded-full size-2" style={{ background: partColor[part] }} />
      {t(PART_WORD[part])}
    </>
  );
  if (!onClick) return <span className={cls}>{body}</span>;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(cls, "transition-colors duration-150 hover:bg-fg/[0.1] active:scale-[0.98]")}
      title={t("changePart")}
    >
      {body}
    </button>
  );
}

export function ScoreRing({ score, size = 160, label }: { score: number; size?: number; label?: string }) {
  const t = useT("commonUi");
  const shownLabel = label ?? t("overall");
  const stroke = Math.max(6, size / 20);
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const color = scoreColor(score);
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" role="img" aria-label={t("scoreOf", { label: shownLabel, score })}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" className="stroke-line" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - Math.max(0, Math.min(100, score)) / 100)}
          style={{ stroke: color, transition: "stroke-dashoffset 1s ease-out" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-mono font-semibold tracking-tight tabular-nums" style={{ fontSize: size / 3.8, color: size > 100 ? c.text : color }}>
          {score}
        </span>
        <span className="text-xs text-muted">{shownLabel}</span>
      </div>
    </div>
  );
}
