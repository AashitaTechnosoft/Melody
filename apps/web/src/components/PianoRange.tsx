"use client";

import { midiToName } from "@songmate/shared";
import { useT } from "@/lib/i18n";

const BLACK = new Set([1, 3, 6, 8, 10]);

/** Whole octaves around the range, at least three, so the keys stay readable on a phone. */
function fitOctaves(low: number, high: number): [number, number] {
  let from = Math.floor((low - 1) / 12) * 12;
  let to = Math.ceil((high + 1) / 12) * 12;
  while (to - from < 36) {
    if (low - from <= to - high) from -= 12;
    else to += 12;
  }
  return [from, to];
}

/**
 * Piano strip highlighting a vocal range. `low`/`high` = full range,
 * `comfortLow`/`comfortHigh` = stronger inner band, `current` = the note being sung.
 * Shows the octaves around the range unless `from`/`to` are given.
 */
export function PianoRange({
  low,
  high,
  comfortLow,
  comfortHigh,
  current,
  from: fromProp,
  to: toProp,
  height = 96,
  showLabels = true,
}: {
  low?: number | null;
  high?: number | null;
  comfortLow?: number;
  comfortHigh?: number;
  current?: number | null;
  from?: number;
  to?: number;
  height?: number;
  showLabels?: boolean;
}) {
  const t = useT("practiceLib");
  const fitted = low != null && high != null ? fitOctaves(low, high) : [36, 84];
  const from = fromProp ?? fitted[0];
  const to = toProp ?? fitted[1];
  const whites: number[] = [];
  for (let m = from; m <= to; m++) if (!BLACK.has(m % 12)) whites.push(m);
  const W = 20;
  const width = whites.length * W;
  const keyH = showLabels ? height - 18 : height;
  const inRange = (m: number) => low != null && high != null && m >= low && m <= high;
  const inComfort = (m: number) => comfortLow != null && comfortHigh != null && m >= comfortLow && m <= comfortHigh;
  const cur = current != null ? Math.round(current) : null;
  const whiteX = new Map(whites.map((m, i) => [m, i * W]));

  const fillFor = (m: number, black: boolean) => {
    if (cur === m) return "var(--sm-success)";
    if (inComfort(m)) return black ? "var(--sm-key-comfort-black)" : "var(--sm-key-comfort-b)";
    if (inRange(m)) return black ? "var(--sm-key-range-black)" : "var(--sm-key-range)";
    return black ? "var(--sm-key-black)" : "var(--sm-key-white)";
  };

  const label =
    low != null && high != null
      ? comfortLow != null && comfortHigh != null
        ? t("rangeComfortLabel", { low: midiToName(low), high: midiToName(high), comfortLow: midiToName(comfortLow), comfortHigh: midiToName(comfortHigh) })
        : t("rangeLabel", { low: midiToName(low), high: midiToName(high) })
      : t("piano");

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${keyH}`} className="block h-auto w-full" role="img" aria-label={label}>
        {whites.map((m, i) => (
          <rect key={m} x={i * W + 0.5} y={0} width={W - 1} height={keyH} rx={3} style={{ fill: fillFor(m, false) }} className="stroke-line" strokeWidth={0.75} />
        ))}
        {Array.from({ length: to - from + 1 }, (_, k) => from + k)
          .filter((m) => BLACK.has(m % 12))
          .map((m) => {
            const left = whiteX.get(m - 1);
            if (left == null) return null;
            return <rect key={m} x={left + W * 0.65} y={0} width={W * 0.7} height={keyH * 0.6} rx={2} style={{ fill: fillFor(m, true) }} />;
          })}
      </svg>
      {showLabels && (
        // HTML, not SVG text, so the names keep their size when the strip is narrow.
        <div className="relative mt-1.5 h-4 text-[11px] leading-4 text-faint tabular-nums" aria-hidden>
          {whites.map((m, i) =>
            m % 12 === 0 ? (
              <span key={m} className="absolute -translate-x-1/2" style={{ left: `${((i + 0.5) / whites.length) * 100}%` }}>
                {midiToName(m)}
              </span>
            ) : null,
          )}
        </div>
      )}
    </div>
  );
}
