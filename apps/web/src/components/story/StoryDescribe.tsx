"use client";

import { useId, useState } from "react";
import { Mic, Play } from "lucide-react";
import { STORY_STRINGS, type StoryLang } from "@songmate/shared";
import { storySerif, useStoryLang } from "./StoryLang";
import { useReducedMotion, useTick } from "./useTick";

/** The mic's and the play button's colours, as on the Start button. */
const FLAME = "linear-gradient(105deg,#e0407e 0%,#ff4d5e 45%,#ee5a24 100%)";

/** Beats a finished sentence stays before the next one starts (400ms each, one word a beat). */
const HOLD = 10;

/** Example languages a voice note can be in, each in its own script, with the example said in it. */
const SPOKEN: { code: StoryLang; label: string; text: string }[] = [
  { code: "hi", label: "हिंदी", text: STORY_STRINGS.hi.typed },
  { code: "en", label: "English", text: STORY_STRINGS.en.typed },
  {
    code: "ta",
    label: "தமிழ்",
    // Kept short: Tamil words are long, and the page is as tall as the longest sentence.
    text: "அக்காவுக்குக் கல்யாணம். சிறுவயது முதல் அவளே என் உயிர்த் தோழி. எப்போதும் சிரிக்க வைப்பாள், கவனித்துக்கொள்வாள்.",
  },
];

/** The beats one sentence takes: written word by word, then left to be read. */
const beatsFor = (text: string) => text.split(" ").length + HOLD;

/** The wave that leaves the letter; the staff's five lines follow it and the words ride it. */
const STAFF = "M -20 170 C 60 90, 140 250, 220 170 S 350 50, 440 100";

/** What each rider turns into, its colour, and where it rests when nothing moves. */
const RIDERS = [
  { note: "♪", color: "var(--sm-accent)", x: 40, y: 145 },
  { note: "♫", color: "var(--sm-accent2)", x: 125, y: 195 },
  { note: "♬", color: "var(--sm-accent3)", x: 215, y: 165 },
  { note: "♩", color: "var(--sm-accent)", x: 300, y: 105 },
  { note: "♫", color: "var(--sm-accent2)", x: 375, y: 88 },
];

/** Seconds one word takes to cross the staff. */
const CROSSING = 9;

/** The longest words of the example (they carry the most meaning), in the order they are said. */
function liftedWords(sentence: string): string[] {
  const words = sentence.split(" ").map((w) => w.replace(/[.,!?;:…।॥۔،]/g, ""));
  const longest = [...new Set(words.filter((w) => w.length > 2 && w.length <= 12))].sort((a, b) => b.length - a.length);
  const picked = longest.slice(0, RIDERS.length);
  return words.filter((w, i) => picked.includes(w) && words.indexOf(w) === i);
}

/**
 * Step 1 of the landing page (design D): you only give a short description, as a voice note or in
 * writing. It is drawn as a letter that writes itself; its words lift off the page onto a music staff
 * and turn into notes. The example is written in the page's language and then in the others, and the
 * language buttons switch it. Screen readers get the whole example sentence at once.
 */
export function StoryDescribe() {
  const { t, shown } = useStoryLang();
  const beat = useTick(400, shown);
  /** Reduced motion: useTick jumps to a large count; show the sentence finished. */
  const still = beat >= 10_000;
  const moving = !useReducedMotion();
  // useId's colons do not survive inside url(#…), so keep only safe characters.
  const id = useId().replace(/[^\w-]/g, "");
  const grad = `sd-desc-${id}`;
  const path = `sd-staff-${id}`;

  /** The language the visitor pressed, the beat it was pressed on, and the page's language then. */
  const [picked, setPicked] = useState<{ code: StoryLang; at: number; on: StoryLang } | null>(null);
  // A new page language starts over, with that language.
  if (picked && picked.on !== shown) setPicked(null);

  // Until one is pressed: the page's own language, then the other examples, round and round.
  const own = SPOKEN.findIndex((l) => l.code === shown);
  const takes = own >= 0 ? [...SPOKEN.slice(own), ...SPOKEN.slice(0, own)] : [{ code: shown, text: t.typed }, ...SPOKEN];
  let current: { code: StoryLang; text: string } = takes[0];
  let at = 0;
  const pressed = picked && SPOKEN.find((l) => l.code === picked.code);
  if (picked && pressed) {
    current = pressed;
    at = (beat - picked.at) % beatsFor(pressed.text);
  } else if (!still) {
    at = beat % takes.reduce((sum, take) => sum + beatsFor(take.text), 0);
    for (const take of takes) {
      current = take;
      if (at < beatsFor(take.text)) break;
      at -= beatsFor(take.text);
    }
  }

  const words = current.text.split(" ");
  const count = still ? words.length : Math.min(at + 1, words.length);
  const typed = words.slice(0, count).join(" ");
  const seconds = still ? 15 : Math.floor(at * 0.4);
  const lifted = liftedWords(current.text);

  return (
    <section aria-labelledby="desc-title" className="mx-auto max-w-[1200px] px-4 pt-16 pb-8 sm:px-6 sm:pt-[104px]">
      <div className="text-center">
        <p className="text-[14px] font-semibold break-words text-accent">{t.s1}</p>
        <h2
          id="desc-title"
          className="mt-2 text-[30px] leading-[1.2] font-bold tracking-[-0.02em] text-balance break-words sm:text-[36px] lg:text-[44px]"
        >
          {t.descTitle}
        </h2>
        <p className="mt-2.5 text-[17px] break-words text-muted sm:text-[18px]">{t.descSub}</p>
      </div>

      <div className="mt-12 grid grid-cols-1 items-center gap-8 lg:grid-cols-[minmax(0,470px)_minmax(0,1fr)] lg:gap-2">
        {/* The letter */}
        <div
          className="relative z-10 flex min-w-0 flex-col rounded-[22px] border border-line p-6 shadow-[0_28px_60px_-30px_rgba(255,77,94,0.45)] sm:p-8 lg:-rotate-2"
          style={{ background: "color-mix(in srgb, var(--sd-sung) 6%, var(--sm-bg))" }}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 text-[13px] font-semibold break-words text-accent2">{t.orWrite}</span>
            <span className="inline-flex shrink-0 items-center gap-2 text-[13px] font-semibold text-accent">
              <span className="sd-blink size-2 rounded-full bg-accent" aria-hidden />
              <span className="sr-only">{t.recording}</span>
              <span aria-hidden dir="ltr" className="tabular-nums">
                0:{String(seconds).padStart(2, "0")}
              </span>
            </span>
          </div>

          <p className="sr-only" lang={current.code} dir="auto">
            {current.text}
          </p>
          {/* Ruled paper. Every language's full sentence, invisible, holds the page at the height of the longest. */}
          <div
            aria-hidden
            className="mt-3 grid min-h-[184px] text-[18px] leading-[46px] break-words text-fg sm:text-[21px]"
            style={{ backgroundImage: "repeating-linear-gradient(transparent 0 45px, color-mix(in srgb, var(--sd-sung) 22%, transparent) 45px 46px)" }}
          >
            {takes.map((take) => (
              <span key={take.code} lang={take.code} dir="auto" className="invisible [grid-area:1/1]" style={{ fontFamily: storySerif(take.code) }}>
                {take.text}
              </span>
            ))}
            <span lang={current.code} dir="auto" className="[grid-area:1/1]" style={{ fontFamily: storySerif(current.code) }}>
              {typed}
              <span className="sd-caret ms-0.5 inline-block h-[1.1em] w-0.5 bg-accent align-[-0.15em]" />
            </span>
          </div>

          <div className="mt-5 flex items-end justify-between gap-4">
            <div className="flex min-w-0 flex-wrap gap-2 text-[13px]">
              {SPOKEN.map((l) => (
                <button
                  key={l.code}
                  type="button"
                  lang={l.code}
                  aria-pressed={l.code === current.code}
                  onClick={() => setPicked({ code: l.code, at: beat, on: shown })}
                  className={`relative cursor-pointer rounded-full border px-3 py-1.5 transition-colors duration-300 after:absolute after:-inset-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${l.code === current.code ? "border-accent/60 bg-accent/10 font-semibold text-accent" : "border-line bg-bg text-fg/80 hover:border-accent/40 hover:text-accent"}`}
                >
                  {l.label}
                </button>
              ))}
              <span className="rounded-full border border-line bg-bg px-3 py-1.5 text-fg/80">{t.andMore}</span>
            </div>
            <span aria-hidden className="relative size-16 flex-none">
              {[0, -0.8, -1.6].map((d) => (
                <span
                  key={d}
                  className="sd-pulse absolute inset-0 rounded-full border border-accent"
                  style={{ animationDuration: "2.4s", animationDelay: `${d}s` }}
                />
              ))}
              <span
                className="absolute inset-0 grid place-items-center rounded-full text-white shadow-[0_10px_30px_-6px_rgba(255,77,94,0.7)]"
                style={{ background: FLAME }}
              >
                <Mic className="size-7" />
              </span>
            </span>
          </div>
        </div>

        {/* The words leaving the page and becoming music */}
        <div className="min-w-0">
          <svg viewBox="0 0 420 270" direction="ltr" className="block w-full overflow-visible lg:-ms-6 lg:w-[calc(100%+1.5rem)]" aria-hidden>
            <defs>
              <linearGradient id={grad} x1="0" x2="420" y1="0" y2="0" gradientUnits="userSpaceOnUse">
                <stop offset="0" style={{ stopColor: "var(--sm-accent2)" }} />
                <stop offset="0.5" style={{ stopColor: "var(--sm-accent)" }} />
                <stop offset="1" style={{ stopColor: "var(--sm-accent3)" }} />
              </linearGradient>
              <path id={path} d={STAFF} />
            </defs>
            {[-20, -10, 0, 10, 20].map((y) => (
              <use key={y} href={`#${path}`} y={y} fill="none" stroke={`url(#${grad})`} strokeWidth="1.2" opacity={y ? 0.45 : 0.9} />
            ))}
            {RIDERS.map((r, i) => {
              const timing = { dur: `${CROSSING}s`, begin: `${(-CROSSING / RIDERS.length) * i}s`, repeatCount: "indefinite" };
              return moving ? (
                // One rider: a word for the first half of the way, a note for the second.
                <g key={i} fill={r.color} textAnchor="middle">
                  <animateMotion {...timing}>
                    <mpath href={`#${path}`} />
                  </animateMotion>
                  <text y="-4" fontSize="19" fontWeight="700" opacity="0" lang={current.code} style={{ fontFamily: storySerif(current.code) }}>
                    {lifted[i]}
                    <animate attributeName="opacity" values="0;1;1;0;0" keyTimes="0;0.08;0.42;0.52;1" {...timing} />
                  </text>
                  <text y="6" fontSize="34" opacity="0">
                    {r.note}
                    <animate attributeName="opacity" values="0;0;1;1;0" keyTimes="0;0.46;0.56;0.9;1" {...timing} />
                  </text>
                </g>
              ) : (
                <text key={i} x={r.x} y={r.y} fontSize="34" textAnchor="middle" fill={r.color}>
                  {r.note}
                </text>
              );
            })}
          </svg>

          <div className="mt-2 flex items-center gap-4 rounded-[22px] border border-line bg-card p-4 lg:ms-auto lg:max-w-[440px]">
            <span aria-hidden className="grid size-12 flex-none place-items-center rounded-full text-white" style={{ background: FLAME }}>
              <Play className="size-5 fill-current rtl:-scale-x-100" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-semibold break-words">{t.turnsInto}</span>
              <span aria-hidden dir="ltr" className="sd-wv sd-on mt-2 flex h-6 items-center justify-between overflow-hidden">
                {Array.from({ length: 34 }, (_, i) => (
                  <span key={i} className="shrink-0" style={{ height: 8 + Math.abs(Math.sin(i * 0.7)) * 16, animationDelay: `${-i * 0.09}s` }} />
                ))}
              </span>
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
