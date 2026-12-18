"use client";

import { c, tint } from "@/lib/theme";
import { useT } from "@/lib/i18n";

/**
 * Tuner-style arc. `cents` is the offset from the reference note (±100 shown),
 * `null` when nothing is being sung.
 */
// Trig results differ in the last digit between Node and browsers; round so SSR markup hydrates cleanly.
const round2 = (n: number) => Math.round(n * 100) / 100;

export function PitchMeter({
  note,
  cents,
  caption,
  tolerance = 50,
  size = 280,
}: {
  note: string | null;
  cents: number | null;
  caption?: string;
  tolerance?: number;
  size?: number;
}) {
  const t = useT("practiceLib");
  const w = size;
  const h = size * 0.62;
  const cx = w / 2;
  const cy = h - 8;
  const r = w / 2 - 18;
  const clamp = cents == null ? 0 : Math.max(-100, Math.min(100, cents));
  const angle = (clamp / 100) * 70; // degrees either side
  const status = cents == null ? "idle" : Math.abs(cents) <= tolerance ? "ok" : Math.abs(cents) <= tolerance * 3 ? "near" : "off";
  const color = status === "ok" ? c.success : status === "near" ? c.warning : status === "off" ? c.danger : c.faint;
  const arc = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return [round2(cx + r * Math.cos(rad)), round2(cy + r * Math.sin(rad))];
  };
  const path = (a: number, b: number) => {
    const [x1, y1] = arc(a);
    const [x2, y2] = arc(b);
    return `M ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2}`;
  };
  const tolDeg = (tolerance / 100) * 70;
  const [nx, ny] = arc(angle);

  return (
    <div className="flex flex-col items-center">
      <div className="relative" style={{ width: w, maxWidth: "100%" }}>
        <svg viewBox={`0 0 ${w} ${h}`} className="h-auto w-full" aria-hidden>
          <path d={path(-70, 70)} className="stroke-line" strokeWidth={10} fill="none" strokeLinecap="round" />
          <path d={path(-tolDeg, tolDeg)} style={{ stroke: tint(c.success, 35) }} strokeWidth={10} fill="none" strokeLinecap="round" />
          {[-70, -35, 0, 35, 70].map((d) => {
            const [x1, y1] = arc(d);
            const rad = ((d - 90) * Math.PI) / 180;
            return <line key={d} x1={x1} y1={y1} x2={round2(x1 - 14 * Math.cos(rad) * 1.4)} y2={round2(y1 - 14 * Math.sin(rad) * 1.4)} className="stroke-faint" strokeWidth={1.5} />;
          })}
          <line x1={cx} y1={cy} x2={nx} y2={ny} strokeWidth={2} strokeLinecap="round" style={{ stroke: color, transition: "all 90ms linear" }} />
          <circle cx={cx} cy={cy} r={4} style={{ fill: color }} />
          {cents != null && <circle cx={nx} cy={ny} r={7} className="stroke-bg" strokeWidth={2} style={{ fill: color, transition: "all 90ms linear" }} />}
        </svg>
      </div>
      <span className="-mt-1 text-5xl font-bold tracking-tight tabular-nums transition-colors duration-150 sm:text-6xl" style={{ color: note ? c.text : c.faint }}>
        {note ?? "–"}
      </span>
      <div className="mt-2 flex items-center gap-3 text-sm">
        <span className="text-faint">{t("flat")}</span>
        <span className="min-w-24 text-center font-medium tabular-nums" style={{ color }}>
          {cents == null ? caption ?? t("sing") : `${cents > 0 ? "+" : ""}${Math.round(cents)}¢`}
        </span>
        <span className="text-faint">{t("sharp")}</span>
      </div>
    </div>
  );
}
