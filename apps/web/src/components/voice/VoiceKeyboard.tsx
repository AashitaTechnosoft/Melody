"use client";

import { midiToName } from "@songmate/shared";
import { useT } from "@/lib/i18n";

/*
 * The landing page's keyboard strip (landing/RangeKeyboard.tsx), drawn for a real voice: the reachable and
 * comfortable bands are the person's own, and a short melody inside their comfort zone lights the keys in turn.
 * Same `key-lit` keyframe (shaped for 16 steps), same theme colours. Wrapped in `.motion-always`, as the owner wants.
 */
const BLACK = new Set([1, 3, 6, 8, 10]);
/** The landing melody's contour (G major, D4–C5), squeezed into the comfort zone below. 16 notes: see `key-lit`. */
const CONTOUR = [67, 71, 69, 67, 64, 66, 67, 62, 64, 67, 69, 72, 71, 69, 66, 62];
const STEP = 0.42; // seconds per note
const LOOP = CONTOUR.length * STEP;

/** Whole octaves around the range, at least three, so the keys stay readable on a phone (as PianoRange does). */
function fitOctaves(low: number, high: number): [number, number] {
  let from = Math.floor((low - 1) / 12) * 12;
  let to = Math.ceil((high + 1) / 12) * 12;
  while (to - from < 36) {
    if (low - from <= to - high) from -= 12;
    else to += 12;
  }
  return [from, to];
}

/** The contour moved onto white keys inside [lo, hi]. */
function melodyIn(lo: number, hi: number) {
  const whites: number[] = [];
  for (let m = lo; m <= hi; m++) if (!BLACK.has(m % 12)) whites.push(m);
  if (!whites.length) return [];
  return CONTOUR.map((m) => {
    const want = lo + ((m - 62) / 10) * (hi - lo);
    return whites.reduce((best, w) => (Math.abs(w - want) < Math.abs(best - want) ? w : best), whites[0]);
  });
}

function Lit({ midi, melody }: { midi: number; melody: number[] }) {
  return melody.map((m, i) =>
    m === midi ? (
      <span
        key={i}
        className="animate-key-lit pointer-events-none absolute inset-0 flex items-end justify-center rounded-[inherit] pb-2 opacity-0"
        style={{ animationDuration: `${LOOP}s`, animationDelay: `${(i * STEP).toFixed(2)}s` }}
      >
        <span className="absolute inset-0 rounded-[inherit] bg-[var(--sm-key-white)] opacity-35" />
        <span className="relative size-1.5 rounded-full bg-[var(--sm-key-white)] sm:size-2" />
      </span>
    ) : null,
  );
}

export function VoiceKeyboard({ low, high, comfortLow, comfortHigh }: { low: number; high: number; comfortLow: number; comfortHigh: number }) {
  const t = useT("voiceParts");
  const [from, to] = fitOctaves(low, high);
  const whites: number[] = [];
  for (let m = from; m <= to; m++) if (!BLACK.has(m % 12)) whites.push(m);
  const blacks: { midi: number; left: number }[] = [];
  whites.forEach((m, i) => {
    if (m + 1 <= to && BLACK.has((m + 1) % 12)) blacks.push({ midi: m + 1, left: i + 1 });
  });
  const keyW = 100 / whites.length;
  const melody = melodyIn(comfortLow, comfortHigh);
  const band = (m: number) => (m >= comfortLow && m <= comfortHigh ? "comfort" : m >= low && m <= high ? "reach" : "none");
  const whiteBg = { comfort: "bg-[var(--sm-key-comfort-b)]", reach: "bg-[var(--sm-key-range)]", none: "bg-[var(--sm-key-white)]" };
  const blackBg = { comfort: "bg-[var(--sm-key-comfort-black)]", reach: "bg-[var(--sm-key-range-black)]", none: "bg-[var(--sm-key-black)]" };
  const label = t("rangeLabel", { comfortLow: midiToName(comfortLow), comfortHigh: midiToName(comfortHigh), low: midiToName(low), high: midiToName(high) });

  return (
    <div className="motion-always" role="img" aria-label={label}>
      <div className="relative flex h-28 overflow-hidden rounded-[18px] border border-line-strong sm:h-36" aria-hidden>
        {whites.map((m) => (
          <div key={m} className={`relative h-full flex-1 border-r border-line-strong last:border-r-0 ${whiteBg[band(m)]}`}>
            <Lit midi={m} melody={melody} />
          </div>
        ))}
        {blacks.map((b) => (
          <div
            key={b.midi}
            className={`absolute top-0 h-[58%] rounded-b-sm ${blackBg[band(b.midi)]}`}
            style={{ left: `${(b.left - 0.32) * keyW}%`, width: `${keyW * 0.64}%` }}
          >
            <Lit midi={b.midi} melody={melody} />
          </div>
        ))}
      </div>
      <div className="relative mt-2 h-4 text-xs text-muted tabular-nums" aria-hidden>
        {whites.map((m, i) =>
          m % 12 === 0 ? (
            <span key={m} className="absolute -translate-x-1/2 first:translate-x-0 last:-translate-x-full" style={{ left: `${(i + 0.5) * keyW}%` }}>
              {midiToName(m)}
            </span>
          ) : null,
        )}
      </div>
    </div>
  );
}
