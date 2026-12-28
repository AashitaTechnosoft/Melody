"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Kalam } from "next/font/google";
import { cx } from "@/components/ui";
import { useStoryLang } from "./StoryLang";

/*
 * Design D, section 2: who a song can be for, told as a mixtape. The nine relations the founder listed are
 * cassettes in a rack. One at a time stands out of it and drops in large with its name written on it, and
 * the headline ("A song for your ___") says the same. Tapping a cassette picks it. It changes even with
 * reduced motion (the owner's Mac has it on and wants the change), but then nothing slides, spins or
 * writes itself (story.css). The columns follow the room the section has, not the window: the signed-in
 * home has a sidebar beside it.
 */

/** The handwriting on the cassettes (Latin and Devanagari; other scripts use the system's). */
const hand = Kalam({ weight: "700", subsets: ["latin", "devanagari"], display: "swap" });

/** Each relation's cassette, [dark, light], in the order of `rels`. */
const COLOURS: [string, string][] = [
  ["#0f766e", "#17b3a3"],
  ["#b3122e", "#f4506a"],
  ["#5b21b6", "#8b5cf6"],
  ["#c2410c", "#f98b3b"],
  ["#9a5b06", "#e79c1c"],
  ["#0369a1", "#35a6e6"],
  ["#26262b", "#5a5a66"],
  ["#14632f", "#2ba856"],
  ["#1e3a8a", "#3f73d9"],
];

/** The notes rising off the cassette: where, and when. */
const NOTES = [
  { note: "♪", left: "26%", delay: 0 },
  { note: "♫", left: "52%", delay: -2 },
  { note: "♬", left: "74%", delay: -4 },
];

/** How long a cassette stays before the next one; longer for one the visitor picked. */
const STAY_MS = 2600;
const PICKED_MS = 6000;
const NO_RELS: string[] = [];

export function StoryForWhom() {
  const { t, shown } = useStoryLang();
  const rels = t.rels ?? NO_RELS;
  const count = rels.length || 1;

  /** `turn` counts the changes, so that each one is a new pair of cassettes and plays again. */
  const [tape, setTape] = useState({ now: 0, last: 0, turn: 0, picked: false });
  const current = tape.now % count;

  useEffect(() => {
    const id = setTimeout(
      () => setTape((v) => ({ now: (v.now + 1) % count, last: v.now, turn: v.turn + 1, picked: false })),
      tape.picked ? PICKED_MS : STAY_MS,
    );
    return () => clearTimeout(id);
  }, [tape, count]);

  const pick = (i: number) =>
    setTape((v) => (i === v.now ? { ...v, picked: true } : { now: i, last: v.now, turn: v.turn + 1, picked: true }));

  const written = (i: number) => [t.tapeBefore, rels[i], t.tapeAfter].filter(Boolean).join(" ");

  return (
    <section
      aria-labelledby="who-title"
      className="overflow-x-clip bg-fg/[0.03] py-16 lg:py-[88px]"
      style={{
        backgroundImage:
          "radial-gradient(ellipse 60% 55% at 50% 50%, color-mix(in oklab, var(--sm-accent) 10%, transparent), transparent 70%)",
      }}
    >
      <div className="@container mx-auto max-w-[1200px] px-4 sm:px-6">
        <div className="grid grid-cols-1 gap-y-10 @3xl:grid-cols-2 @3xl:items-center @3xl:gap-x-12 @3xl:gap-y-16">
          <div className="min-w-0 text-center @3xl:col-start-1 @3xl:row-start-1 @3xl:text-start">
            {t.mixtape && (
              <p className="m-0 mb-2.5 flex items-center justify-center gap-2 text-[12px] font-bold text-accent uppercase @3xl:justify-start">
                <span aria-hidden className="size-2 rounded-full bg-accent" />
                <span className={cx(shown === "en" && "tracking-[0.14em]")}>{t.mixtape}</span>
              </p>
            )}
            <h2
              id="who-title"
              className="m-0 text-[30px] leading-tight font-bold tracking-[-0.02em] text-balance break-words text-fg @3xl:text-[38px]"
            >
              <span className="block">{t.forBefore}</span>
              {/* Read as the whole list; the rolling word below is only for the eye. */}
              <span className="sr-only"> {rels.join(", ")} </span>
              <span aria-hidden className="relative my-1 block h-[66px] overflow-hidden @3xl:h-[90px]">
                {tape.turn > 0 && <Word key={`out-${tape.turn}`} text={rels[tape.last % count]} className="sd-wordout" />}
                <Word key={`in-${tape.turn}`} text={rels[current]} className={tape.turn > 0 ? "sd-wordin" : undefined} />
              </span>
              {t.forAfter ? <span className="block">{t.forAfter}</span> : null}
            </h2>
            <p className="mx-auto mt-2 mb-0 max-w-[30rem] text-[15px] break-words text-muted @3xl:mx-0 @3xl:text-base">{t.forSub}</p>
          </div>

          {/* The cassette out of the rack: only for the eye, the headline says the same. */}
          <div aria-hidden className="relative mx-auto mt-4 w-full max-w-[520px] @3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1 @3xl:mt-0">
            {NOTES.map((n) => (
              <span
                key={n.note}
                className="sd-floatnote pointer-events-none absolute -top-9 text-[26px] leading-none text-accent"
                style={{ left: n.left, animationDelay: `${n.delay}s` }}
              >
                {n.note}
              </span>
            ))}
            <div className="sd-float">
              <div className="relative aspect-[520/330] -rotate-2">
                {tape.turn > 0 && (
                  <Cassette key={`out-${tape.turn}`} name={written(tape.last % count)} colours={COLOURS[tape.last % COLOURS.length]} className="sd-tapeout" />
                )}
                <Cassette
                  key={`in-${tape.turn}`}
                  name={written(current)}
                  colours={COLOURS[current % COLOURS.length]}
                  className={tape.turn > 0 ? "sd-tapein" : undefined}
                />
              </div>
            </div>
          </div>

          <div className="mx-auto w-full max-w-[486px] @3xl:col-start-1 @3xl:row-start-2 @3xl:mx-0">
            <div className="flex items-end justify-center gap-1 px-1 sm:gap-1.5 sm:px-3">
              {rels.map((label, i) => {
                const on = i === current;
                const [dark, light] = COLOURS[i % COLOURS.length];
                return (
                  <button
                    key={`${shown}-${i}`}
                    type="button"
                    aria-pressed={on}
                    onClick={() => pick(i)}
                    className={cx(
                      "relative h-[170px] max-w-[46px] min-w-0 flex-1 cursor-pointer rounded-[7px] transition-[translate,box-shadow] duration-350 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent motion-reduce:transition-none sm:h-[196px]",
                      on
                        ? "-translate-y-6 shadow-[0_16px_24px_color-mix(in_oklab,var(--sm-accent)_30%,transparent)] ring-3 ring-accent"
                        : "shadow-[inset_0_0_0_1px_rgba(255,255,255,.2),0_2px_6px_rgba(0,0,0,.14)] hover:-translate-y-2",
                    )}
                    style={{ background: `linear-gradient(160deg, ${light}, ${dark})` }}
                  >
                    <SpineHole className="top-2" />
                    <span className="absolute inset-x-[15%] top-8 bottom-8 flex items-center justify-center overflow-hidden rounded bg-[#fff8ec]">
                      <span
                        className={cx(
                          hand.className,
                          "max-h-full rotate-180 truncate leading-tight text-[#2b2320] [writing-mode:vertical-rl]",
                          label.length > 14 ? "text-[12px]" : "text-[13px] sm:text-base",
                        )}
                      >
                        {label}
                      </span>
                    </span>
                    <SpineHole className="bottom-2" />
                  </button>
                );
              })}
            </div>
            <div aria-hidden className="h-3 rounded-lg bg-gradient-to-b from-card to-line-strong shadow-[0_8px_16px_rgba(0,0,0,.1)]" />
          </div>
        </div>
      </div>
    </section>
  );
}

/** The relation in the headline, on the line it is given: one too wide for it is scaled down to fit. */
function Word({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const word = ref.current;
    const line = word?.parentElement;
    if (!word || !line) return;
    let alive = true;
    // Scaling does not change layout, so offsetWidth stays the word's natural width.
    const fit = () => {
      if (!alive) return;
      const wide = word.offsetWidth;
      const room = line.clientWidth;
      word.style.transform = room && wide > room ? `scale(${room / wide})` : "";
    };
    fit();
    const resized = new ResizeObserver(fit);
    resized.observe(line);
    void document.fonts?.ready.then(fit);
    return () => {
      alive = false;
      resized.disconnect();
    };
  }, [text]);

  return (
    <span className={cx("absolute inset-0 flex items-center justify-center whitespace-nowrap @3xl:justify-start", className)}>
      <span
        ref={ref}
        className="inline-block bg-gradient-to-r from-accent to-accent3 bg-clip-text px-1 text-[44px] leading-[1.5] font-extrabold tracking-[-0.02em] text-transparent @3xl:origin-left @3xl:text-[60px] @3xl:rtl:origin-right"
      >
        {text}
      </span>
    </span>
  );
}

function SpineHole({ className }: { className: string }) {
  return (
    <span
      aria-hidden
      className={cx(
        "absolute left-1/2 aspect-square w-[40%] -translate-x-1/2 rounded-full bg-[#1d1d1f] shadow-[inset_0_0_0_3px_rgba(255,255,255,.75)]",
        className,
      )}
    />
  );
}

/** The large cassette, drawn at 520 by 330 and scaled to its box. */
function Cassette({ name, colours: [dark, light], className }: { name: string; colours: [string, string]; className?: string }) {
  // A name too long for the label is written smaller.
  const nameRef = useRef<SVGTextElement>(null);
  useLayoutEffect(() => {
    let alive = true;
    const shrink = () => {
      const text = nameRef.current;
      if (!alive || !text) return;
      text.style.fontSize = "";
      const width = text.getComputedTextLength();
      if (width > 400) text.style.fontSize = `${(38 * 400) / width}px`;
    };
    shrink();
    void document.fonts?.ready.then(shrink);
    return () => {
      alive = false;
    };
  }, [name]);

  return (
    <svg
      viewBox="0 0 520 330"
      className={cx("absolute inset-0 size-full shadow-[0_22px_40px_rgba(0,0,0,.2)]", className)}
      style={{ background: `linear-gradient(135deg, ${light}, ${dark})`, borderRadius: "5% / 7.9%" }}
    >
      <rect x="10" y="10" width="500" height="310" rx="19" fill="none" stroke="#fff" strokeOpacity=".2" strokeWidth="1.5" />
      <g fill="#000" fillOpacity=".32">
        <circle cx="21" cy="21" r="7" />
        <circle cx="499" cy="21" r="7" />
        <circle cx="21" cy="309" r="7" />
        <circle cx="499" cy="309" r="7" />
      </g>
      <path d="M17 21h8M495 21h8M17 309h8M495 309h8" stroke="#fff" strokeOpacity=".55" strokeWidth="2" />

      {/* The paper label */}
      <rect x="34" y="30" width="452" height="212" rx="12" fill="#fff8ec" />
      <rect x="34" y="42" width="452" height="9" fill="#e8344a" />
      <rect x="34" y="54" width="452" height="4" fill="#b0650a" />
      <g direction="ltr" fontSize="13" fontWeight="800" letterSpacing="2">
        <text x="54" y="80" fill="#8a7a66">
          SIDE A
        </text>
        <text x="466" y="80" fill="#e8344a" textAnchor="end">
          MELODY ♪
        </text>
      </g>
      <path d="M70 134H450" stroke="#e3d6c2" strokeWidth="1.5" />
      <text ref={nameRef} x="260" y="124" fontSize="38" textAnchor="middle" fill="#2b2320" className={hand.className}>
        {name}
      </text>
      {/* Paper drawn back off the name, so it seems to be written. */}
      <rect className="sd-write" x="40" y="86" width="440" height="46" fill="#fff8ec" />

      {/* The window and its reels */}
      <rect x="112" y="142" width="296" height="86" rx="43" fill="#26252a" />
      <rect x="206" y="166" width="108" height="38" rx="6" fill="#fff" fillOpacity=".07" />
      <path d="M194 214H326" stroke="#6d4a32" strokeWidth="5" />
      <Reel x={167} wound={36} />
      <Reel x={353} wound={30} />

      {/* The edge the tape is read at */}
      <path d="M112 330L136 260H384L408 330Z" fill="#000" fillOpacity=".24" />
      <g fill="#101012">
        <circle cx="166" cy="298" r="9" />
        <rect x="204" y="290" width="14" height="14" rx="3" />
        <circle cx="260" cy="283" r="6" />
        <rect x="302" y="290" width="14" height="14" rx="3" />
        <circle cx="354" cy="298" r="9" />
      </g>
    </svg>
  );
}

/** One reel: the tape wound on it, and the toothed hub that turns. */
function Reel({ x, wound }: { x: number; wound: number }) {
  return (
    <g transform={`translate(${x} 185)`}>
      <circle r={wound} fill="#5a3d2b" />
      <circle r="24" fill="#f4efe6" />
      <g className="sd-reel">
        {[0, 60, 120, 180, 240, 300].map((turn) => (
          <rect key={turn} x="-3" y="-20" width="6" height="9" rx="1.5" fill="#26252a" transform={`rotate(${turn})`} />
        ))}
      </g>
      <circle r="8" fill="#26252a" />
    </g>
  );
}
