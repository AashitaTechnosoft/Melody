"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Pause, Play } from "lucide-react";
import { cx } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { storySerif, useStoryLang } from "./StoryLang";
import { useReducedMotion } from "./useTick";
import y2001 from "./memories/2001.jpg";
import y2008 from "./memories/2008.jpg";
import y2012 from "./memories/2012.jpg";
import y2019 from "./memories/2019.jpg";
import y2023 from "./memories/2023.jpg";
import y2025 from "./memories/2025.jpg";
import "./storyVideo.css";

/** The Start button's colours. */
const FLAME = "linear-gradient(105deg,#e0407e 0%,#ff4d5e 45%,#ee5a24 100%)";

/**
 * One photo a year, oldest first (memories/SOURCES.md says where they are from). `line`: which of the
 * chorus's four lines is sung over it. `focus`: where its slow zoom heads.
 */
const MEMORIES = [
  { year: "2001", photo: y2001, line: "ly1", focus: "40% 45%" },
  { year: "2008", photo: y2008, line: "ly2", focus: "50% 35%" },
  { year: "2012", photo: y2012, line: "ly3", focus: "65% 65%" },
  { year: "2019", photo: y2019, line: "ly4", focus: "30% 70%" },
  { year: "2023", photo: y2023, line: "ly2", focus: "25% 60%" },
  { year: "2025", photo: y2025, line: "ly3", focus: "50% 35%" },
] as const;

/** The places the thumbnails start in, before they line up by age. */
const SHUFFLED = [3, 0, 5, 1, 4, 2];

/** How long each photo is on screen, the whole clip, and how often it moves on. */
const SHOT_MS = 4000;
const TOTAL_MS = SHOT_MS * MEMORIES.length;
const TICK_MS = 100;

const clock = (ms: number) => `0:${String(Math.floor(ms / 1000)).padStart(2, "0")}`;

/**
 * Step 3 of the landing page: your photos become a lyric video. A player shows one: each photo zooms
 * slowly and fades into the next while the line over it turns yellow word by word; under it the photos
 * in order of age (they slide into place when first seen), a play button and a bar to move through.
 * Beside it, the four things Melody does with the photos.
 */
export function StoryVideo() {
  const { t, shown } = useStoryLang();
  const tf = useT("front");
  // People who ask for reduced motion start on the last photo with its line sung; Play is theirs to press.
  const reduced = useReducedMotion();
  const [moved, setAt] = useState<number | null>(null);
  const [chosen, setPlaying] = useState<boolean | null>(null);
  const at = moved ?? (reduced ? TOTAL_MS - TICK_MS : 0);
  const playing = chosen ?? !reduced;

  // The clip runs only while a good part of it is on screen, so it starts at the first photo when you get
  // to it. The thumbnails line up only once they can be seen whole, so the move isn't missed.
  const player = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(false);
  const [reached, setReached] = useState(false);
  useEffect(() => {
    const watch = (el: Element | null, share: number, seen: (yes: boolean) => void) => {
      if (!el) return undefined;
      // The share that shows is what counts: isIntersecting is already true at the first pixel.
      const observer = new IntersectionObserver((entries) => seen(entries[entries.length - 1].intersectionRatio >= share), { threshold: share });
      observer.observe(el);
      return observer;
    };
    const clip = watch(player.current, 0.4, setOnScreen);
    const thumbs = watch(strip.current, 0.9, (yes) => yes && setReached(true));
    return () => {
      clip?.disconnect();
      thumbs?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!playing || !onScreen) return;
    const id = setInterval(() => setAt((v) => ((v ?? 0) + TICK_MS) % TOTAL_MS), TICK_MS);
    return () => clearInterval(id);
  }, [playing, onScreen]);

  const index = Math.floor(at / SHOT_MS);
  const into = (at % SHOT_MS) / SHOT_MS;
  // The photo before this one stays under it while this one fades in.
  const [shots, setShots] = useState({ now: index, before: index });
  if (shots.now !== index) setShots({ now: index, before: shots.now });

  const words = t[MEMORIES[index].line].split(" ");
  const sung = Math.floor(into * (words.length + 1.5));
  const arranged = reached || reduced;
  const features = [
    [t.f1, t.f1Sub],
    [t.f2, t.f2Sub],
    [t.f3, t.f3Sub],
    [t.f4, t.f4Sub],
  ];

  return (
    <section aria-labelledby="video-title" className="mx-auto max-w-[1200px] px-4 pt-16 pb-20 sm:px-6 sm:pt-[72px] sm:pb-[104px]">
      {/* Side by side when the section itself is wide enough, wherever it sits. */}
      <div className="@container">
        <div className="grid grid-cols-1 gap-x-12 gap-y-8 @4xl:grid-cols-[minmax(0,360px)_minmax(0,1fr)] @4xl:grid-rows-[auto_auto] @6xl:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
          <div className="min-w-0 @4xl:self-end">
            <p className="text-[14px] font-semibold break-words text-accent2">{t.s3}</p>
            <h2 id="video-title" className="mt-2 text-[30px] leading-[1.2] font-bold tracking-[-0.02em] text-balance break-words sm:text-[36px] lg:text-[40px]">
              {t.videoTitle}
            </h2>
            <p className="mt-2.5 text-[17px] break-words text-muted">{t.videoSub}</p>
          </div>

          <div ref={player} className="min-w-0 @4xl:col-start-2 @4xl:row-span-2 @4xl:row-start-1 @4xl:self-center">
            <div role="img" aria-label={t.phoneAria} className="relative isolate aspect-[4/3] overflow-hidden rounded-[18px] bg-black shadow-[0_30px_70px_-30px_rgba(224,64,126,0.55)] sm:aspect-[16/10]">
              {MEMORIES.map((m, i) => {
                const current = i === index;
                const under = !current && i === shots.before;
                return (
                  <div key={m.year} className={cx("sv-shot", current && "sv-on", under && "sv-under")}>
                    <Image
                      src={m.photo}
                      alt=""
                      fill
                      sizes="(min-width: 1024px) 720px, 100vw"
                      placeholder="blur"
                      className="object-cover"
                      style={{ transform: `scale(${current ? 1 + into * 0.1 : under ? 1.1 : 1})`, transformOrigin: m.focus }}
                    />
                  </div>
                );
              })}
              <span className="absolute inset-x-0 bottom-0 z-[3] h-1/2 bg-gradient-to-t from-black/85 via-black/40 to-transparent" />
              <p
                key={index}
                className="sv-line absolute inset-x-0 bottom-0 z-[4] m-0 px-4 pb-4 text-center text-[19px] leading-[1.45] font-semibold text-balance break-words sm:px-8 sm:pb-6 sm:text-[25px]"
                style={{ fontFamily: storySerif(shown), textShadow: "0 2px 10px rgba(0,0,0,0.7)" }}
              >
                {words.map((w, i) => (
                  <span key={i} className={cx("transition-colors duration-200", i < sung ? "text-[#ffd54a]" : "text-white/70")}>
                    {w}
                    {i < words.length - 1 ? " " : ""}
                  </span>
                ))}
              </p>
            </div>

            {/* The photos by age, oldest first: a tap goes to that one. Left to right in every language, like the bar. */}
            <div ref={strip} className="sv-thumbs mt-3 grid grid-cols-6" dir="ltr">
              {MEMORIES.map((m, i) => {
                const current = i === index;
                return (
                  <button
                    key={m.year}
                    type="button"
                    onClick={() => setAt(i * SHOT_MS)}
                    aria-pressed={current}
                    className="sv-thumb group min-w-0 cursor-pointer text-start focus-visible:outline-none"
                    style={{ "--d": arranged ? 0 : SHUFFLED[i] - i, "--i": i } as CSSProperties}
                  >
                    {/* Faded by a veil in the page's colour, not by opacity: photos that cross while sorting stay solid. */}
                    <span
                      className={cx(
                        "relative block h-12 overflow-hidden rounded-lg after:absolute after:inset-0 after:transition-colors after:duration-300 group-focus-visible:ring-2 group-focus-visible:ring-accent sm:h-[68px]",
                        current ? "ring-2 ring-accent ring-offset-2 ring-offset-bg" : "after:bg-bg/45 group-hover:after:bg-bg/10",
                      )}
                    >
                      <Image src={m.photo} alt="" fill sizes="120px" className="object-cover" />
                    </span>
                    <span className={cx("mt-1.5 block text-[11px] tabular-nums sm:text-[12px]", current ? "font-bold text-fg" : "text-muted")}>{m.year}</span>
                  </button>
                );
              })}
            </div>

            <div className="mt-2 flex items-center gap-3 sm:gap-4" dir="ltr">
              <button
                type="button"
                onClick={() => setPlaying(!playing)}
                aria-label={tf(playing ? "pause" : "play", { title: t.songTitle })}
                className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-white shadow-[0_8px_24px_-8px_rgba(255,77,94,0.85)] transition-transform duration-150 hover:scale-105 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                style={{ background: FLAME }}
              >
                {playing ? <Pause className="size-4 fill-current" aria-hidden /> : <Play className="size-4 translate-x-px fill-current" aria-hidden />}
              </button>
              <input
                type="range"
                min={0}
                max={TOTAL_MS}
                step={TICK_MS}
                value={at}
                onChange={(e) => setAt(Math.min(TOTAL_MS - TICK_MS, Number(e.target.value)))}
                aria-label={t.songTitle}
                aria-valuetext={`${clock(at)} / ${clock(TOTAL_MS)}`}
                className="sv-seek min-w-0 flex-1"
                style={{ "--p": `${(at / TOTAL_MS) * 100}%` } as CSSProperties}
              />
              <span className="shrink-0 text-[13px] text-muted tabular-nums">
                {clock(at)} / {clock(TOTAL_MS)}
              </span>
            </div>
          </div>

          <ol className="m-0 min-w-0 list-none p-0 @4xl:self-start">
            {features.map(([title, sub], i) => (
              <li key={i} className="flex gap-4 border-t border-line py-3.5">
                <span aria-hidden className="pt-0.5 text-[13px] text-faint tabular-nums">
                  0{i + 1}
                </span>
                <div className="min-w-0">
                  <p className="text-[15px] font-bold break-words">{title}</p>
                  <p className="mt-0.5 text-[13px] break-words text-muted">{sub}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
