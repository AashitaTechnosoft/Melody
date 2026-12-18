"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { cx } from "@/components/ui";
import { useStoryLang } from "./StoryLang";
import { useTick } from "./useTick";

/*
 * Design D, section 2: the nine relations the founder listed orbit the headline ("A song for your ___"),
 * and the blank rolls to the next one every few beats; clicking a relation jumps to it. On phones the
 * relations wrap under the headline instead and the ring is hidden. It rolls even with reduced motion
 * (the owner's Mac has it on and wants the roll), but then the word swaps in place without sliding.
 */

/** Where each relation sits around the headline on large screens (percent of the orbit box). */
const SPOTS: [number, number][] = [
  [50, 8], [77, 17.8], [91.4, 42.7], [86.4, 71], [64.4, 89.5],
  [35.6, 89.5], [13.6, 71], [8.6, 42.7], [23, 17.8],
];

/** Beats each relation stays in the headline. */
const BEATS_PER_REL = 5;
const NO_RELS: string[] = [];

export function StoryForWhom() {
  const { t, shown } = useStoryLang();
  const n = useTick(400, shown, true);
  const rels = t.rels ?? NO_RELS;
  const count = rels.length || 1;

  const [offset, setOffset] = useState(0);
  const slot = Math.floor(n / BEATS_PER_REL);
  const current = (((slot + offset) % count) + count) % count;

  // A relation too wide for the window is scaled down to fit (scale does not change layout, so the
  // measured widths are always the natural ones).
  const windowRef = useRef<HTMLSpanElement>(null);
  const wordRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const [fit, setFit] = useState<number[]>([]);
  const measure = useCallback(() => {
    const box = windowRef.current;
    if (!box) return;
    const avail = box.clientWidth;
    if (!avail) return;
    const next = wordRefs.current.slice(0, rels.length).map((el) => {
      const w = el?.offsetWidth ?? 0;
      return w > avail ? avail / w : 1;
    });
    setFit((prev) => (prev.length === next.length && prev.every((v, i) => Math.abs(v - next[i]) < 0.005) ? prev : next));
  }, [rels.length]);

  useLayoutEffect(() => {
    measure();
    const box = windowRef.current;
    if (!box) return;
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    let alive = true;
    void document.fonts?.ready.then(() => alive && measure());
    return () => {
      alive = false;
      ro.disconnect();
    };
  }, [measure, rels]);

  return (
    <section
      aria-labelledby="who-title"
      className="overflow-x-clip bg-fg/[0.03] py-16 lg:py-[88px]"
      style={{
        backgroundImage:
          "radial-gradient(ellipse 60% 55% at 50% 50%, color-mix(in oklab, var(--sm-accent) 10%, transparent), transparent 70%)",
      }}
    >
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
        <div className="flex flex-wrap justify-center gap-2.5 lg:relative lg:block lg:h-[460px]">
          <span
            aria-hidden
            className="sd-ring pointer-events-none absolute top-1/2 left-1/2 hidden h-[76%] w-[74%] rounded-full border border-dashed border-fg/10 lg:block"
            style={{ transform: "translate(-50%, -50%)" }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-1/2 hidden size-[300px] rounded-full lg:block"
            style={{
              transform: "translate(-50%, -50%)",
              background: "radial-gradient(circle, color-mix(in oklab, var(--sm-accent) 16%, transparent), transparent 70%)",
            }}
          />

          <div className="order-first mb-5 w-full text-center lg:absolute lg:top-1/2 lg:left-1/2 lg:mb-0 lg:w-[560px] lg:max-w-full lg:-translate-x-1/2 lg:-translate-y-1/2">
            <h2
              id="who-title"
              className="m-0 text-[30px] leading-tight font-bold tracking-[-0.02em] text-balance break-words text-fg lg:text-[34px]"
            >
              <span className="block">{t.forBefore}</span>
              {/* Read as the whole list; the rolling word below is only for the eye. */}
              <span className="sr-only"> {rels.join(", ")} </span>
              <span
                ref={windowRef}
                aria-hidden
                className="my-1 block h-[var(--row)] overflow-hidden [--row:64px] lg:[--row:84px]"
              >
                <span
                  className="block transition-transform duration-600 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none"
                  style={{ transform: `translateY(calc(var(--row) * ${-current}))` }}
                >
                  {rels.map((label, i) => (
                    <span key={`${shown}-${i}`} className="flex h-[var(--row)] items-center justify-center whitespace-nowrap">
                      <span
                        ref={(el) => {
                          wordRefs.current[i] = el;
                        }}
                        className="inline-block bg-gradient-to-r from-accent to-accent3 bg-clip-text px-1 text-[40px] leading-[1.5] font-extrabold tracking-[-0.02em] text-transparent lg:text-[56px]"
                        style={fit[i] && fit[i] < 1 ? { transform: `scale(${fit[i]})` } : undefined}
                      >
                        {label}
                      </span>
                    </span>
                  ))}
                </span>
              </span>
              {t.forAfter ? <span className="block">{t.forAfter}</span> : null}
            </h2>
            <p className="mx-auto mt-3 mb-0 max-w-[30rem] text-[15px] break-words text-muted">{t.forSub}</p>
          </div>

          {rels.map((label, i) => {
            const on = i === current;
            const [left, top] = SPOTS[i % SPOTS.length];
            return (
              <button
                key={`${shown}-${i}`}
                type="button"
                aria-pressed={on}
                onClick={() => setOffset(i - slot)}
                className={cx(
                  "inline-flex min-h-12 max-w-full cursor-pointer items-center justify-center rounded-full border px-5 py-2 text-center text-base leading-snug font-bold break-words transition-all duration-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:absolute lg:max-w-[12rem] lg:-translate-x-1/2 lg:-translate-y-1/2",
                  on
                    ? "border-accent bg-accent text-accent-ink shadow-[0_10px_30px_color-mix(in_oklab,var(--sm-accent)_35%,transparent)]"
                    : "border-line bg-card text-fg/80 hover:text-fg",
                )}
                style={{ left: `${left}%`, top: `${top}%` }}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
