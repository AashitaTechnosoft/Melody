"use client";

import { useStoryLang } from "./StoryLang";
import { useTick } from "./useTick";

/** Heights and phase offsets of the recording card's waveform bars (from the design). */
const WAVE: [number, number][] = [
  [20, -0.1], [40, -0.5], [52, -0.2], [30, -0.8], [46, -0.3], [56, -0.6], [34, -0.9], [44, -0.4], [24, -0.7], [50, -0.15],
  [38, -0.55], [22, -0.35], [48, -0.75], [30, -0.25], [42, -0.65], [26, -0.45], [54, -0.05], [32, -0.85], [46, -0.3], [20, -0.6],
];

/** Example languages a voice note can be in, each in its own script. */
const SPOKEN = [
  { code: "hi", label: "हिंदी" },
  { code: "en", label: "English" },
  { code: "ta", label: "தமிழ்" },
];

/**
 * Step 1 of the landing page (design D): you only give a short description, as a voice note or in
 * writing. The recording card pulses and its waveform moves; the writing card types the example out
 * word by word and starts over. Screen readers get the whole example sentence at once.
 */
export function StoryDescribe() {
  const { t, shown } = useStoryLang();
  const beat = useTick(400, shown);
  /** Reduced motion: useTick jumps to a large count; show the sentence finished. */
  const still = beat >= 10_000;

  const words = t.typed.split(" ");
  const count = still ? words.length : Math.min(beat % (words.length + 10), words.length);
  const typed = words.slice(0, count).join(" ");

  return (
    <section aria-labelledby="desc-title" className="mx-auto max-w-[1200px] px-4 pt-16 pb-8 sm:px-6 sm:pt-[104px]">
      <p className="text-[14px] font-semibold break-words text-accent">{t.s1}</p>
      <h2
        id="desc-title"
        className="mt-2 text-[30px] leading-[1.2] font-bold tracking-[-0.02em] text-balance break-words sm:text-[36px] lg:text-[44px]"
      >
        {t.descTitle}
      </h2>
      <p className="mt-2.5 text-[17px] break-words text-muted sm:text-[18px]">{t.descSub}</p>

      <div className="mt-10 grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Voice note */}
        <div className="relative flex min-h-[260px] min-w-0 flex-col overflow-hidden rounded-[28px] border border-line bg-card p-6 sm:p-7">
          <span className="inline-flex items-center gap-2 text-[13px] font-semibold break-words text-accent">
            <span className="sd-blink size-2 shrink-0 rounded-full bg-accent" aria-hidden />
            {t.recording}
          </span>
          <div className="mt-5 flex flex-1 items-center gap-6">
            <div className="relative size-[72px] flex-none" aria-hidden>
              <span className="sd-pulse absolute inset-0 rounded-full border-2 border-accent" style={{ animationDuration: "2.4s" }} />
              <span
                className="sd-pulse absolute inset-0 rounded-full border-2 border-accent"
                style={{ animationDuration: "2.4s", animationDelay: "-1.2s" }}
              />
              <span className="absolute inset-0 grid place-items-center rounded-full bg-accent">
                <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round">
                  <rect x="9" y="2" width="6" height="12" rx="3" />
                  <path d="M5 10a7 7 0 0 0 14 0M12 17v4" />
                </svg>
              </span>
            </div>
            <span className="sd-wv sd-on flex h-14 min-w-0 flex-1 items-center gap-1 overflow-hidden" aria-hidden>
              {WAVE.map(([h, d], i) => (
                <span key={i} className="shrink-0" style={{ height: h, animationDelay: `${d}s` }} />
              ))}
            </span>
          </div>
          <p className="mt-5 flex flex-wrap gap-2 text-[13px] text-fg/80">
            {SPOKEN.map((l) => (
              <span key={l.code} lang={l.code} className="rounded-full bg-fg/[0.06] px-3 py-1.5">
                {l.label}
              </span>
            ))}
            <span className="rounded-full bg-fg/[0.06] px-3 py-1.5">{t.andMore}</span>
          </p>
        </div>

        {/* Writing */}
        <div className="flex min-h-[260px] min-w-0 flex-col rounded-[28px] border border-line bg-card p-6 sm:p-7">
          <span className="inline-flex items-center gap-2 text-[13px] font-semibold break-words text-accent2">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
              className="shrink-0"
            >
              <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
            </svg>
            {t.orWrite}
          </span>
          <p className="sr-only">{t.typed}</p>
          {/* The full sentence, invisible, holds the box at its final height while the words type in over it. */}
          <div
            aria-hidden
            className="mt-5 grid min-h-[110px] flex-1 rounded-[18px] border border-line bg-fg/[0.03] px-5 py-[18px] text-[18px] leading-[1.7] break-words text-fg sm:text-[20px]"
          >
            <span className="invisible [grid-area:1/1]">{t.typed}</span>
            <span className="[grid-area:1/1]">
              {typed}
              <span className="sd-caret ms-0.5 inline-block h-[1.1em] w-0.5 bg-accent2 align-[-0.15em]" />
            </span>
          </div>
          <p className="mt-4 flex items-center gap-2 text-[14px] break-words text-muted">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
              className="shrink-0 rtl:-scale-x-100"
            >
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
            <span className="min-w-0">{t.turnsInto}</span>
          </p>
        </div>
      </div>
    </section>
  );
}
