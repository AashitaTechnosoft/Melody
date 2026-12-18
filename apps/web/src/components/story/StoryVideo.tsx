"use client";

import { useState, type ReactNode } from "react";
import { storySerif, useStoryLang } from "./StoryLang";
import { useTick } from "./useTick";

/** The video's own colours: the phone is a video, so it stays dark in both themes. */
const YELLOW = "#FFD54A";
const WHITE = "#ffffff";

/** Photos of six years, out of order at first, then sorted by age. */
const YEARS = [
  { year: "2006", bg: "linear-gradient(160deg,#f0a35a,#c2456a)" },
  { year: "2010", bg: "linear-gradient(160deg,#e8a84b,#a8582c)" },
  { year: "2013", bg: "linear-gradient(160deg,#9ea2f2,#3d5a98)" },
  { year: "2017", bg: "linear-gradient(160deg,#ff8a95,#7a2a4a)" },
  { year: "2021", bg: "linear-gradient(160deg,#c9cbfa,#5a4fa0)" },
  { year: "2025", bg: "linear-gradient(160deg,#ffd54a,#c2456a)" },
];
const SHUFFLED = [3, 0, 5, 1, 4, 2];
/** Slot `i` of six across the strip, 6px apart, whatever the strip's width. */
const slotLeft = (i: number) => `calc(${i} * ((100% - 30px) / 6 + 6px))`;

/**
 * Step 3 of the landing page (design D): your photos become a 9:16 lyric video. On the left a phone
 * plays one: photos zoom slowly (Ken Burns), the song's name on top, and the chorus turns yellow word
 * by word; a switch below shows or hides the credit line. On the right, four things Melody does to the
 * photos: puts them in order of age, colours the lyrics, crops borders away, and makes it Reels-ready.
 */
export function StoryVideo() {
  const { t, shown } = useStoryLang();
  const beat = useTick(400, shown);
  /** Reduced motion: useTick jumps to a large count; show the karaoke finished and the photos sorted. */
  const still = beat >= 10_000;
  const [credit, setCredit] = useState(true);
  const serif = storySerif(shown);

  const line1 = t.ly3.split(" ");
  const line2 = t.ly4.split(" ");
  const sung = still ? Infinity : beat % (line1.length + line2.length + 4);
  const sorted = still || Math.floor(beat / 8) % 2 === 1;

  return (
    <section aria-labelledby="video-title" className="mx-auto max-w-[1200px] px-4 pt-16 pb-20 sm:px-6 sm:pt-[72px] sm:pb-[104px]">
      <p className="text-[14px] font-semibold break-words text-accent2">{t.s3}</p>
      <h2
        id="video-title"
        className="mt-2 text-[30px] leading-[1.2] font-bold tracking-[-0.02em] text-balance break-words sm:text-[36px] lg:text-[44px]"
      >
        {t.videoTitle}
      </h2>
      <p className="mt-2.5 text-[17px] break-words text-muted sm:text-[18px]">{t.videoSub}</p>

      <div className="mt-12 grid grid-cols-1 items-center gap-12 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)] lg:gap-[72px]">
        <div className="flex min-w-0 flex-col items-center">
          <div
            role="img"
            aria-label={t.phoneAria}
            className="relative aspect-[9/16] w-[260px] overflow-hidden rounded-[40px] border-8 border-[#1c1c1e] bg-black shadow-[0_30px_80px_rgba(255,77,94,0.18)] sm:w-[300px] sm:rounded-[44px]"
          >
            {/* The first scene must stay first: with reduced motion story.css shows only it. */}
            <div className="sd-kb" style={{ animationDelay: "0s", background: "linear-gradient(180deg,#3a1d4f 0%,#c2456a 55%,#f0a35a 100%)" }}>
              <svg viewBox="0 0 300 533" width="100%" height="100%" aria-hidden preserveAspectRatio="xMidYMid slice">
                <circle cx="210" cy="250" r="46" fill="#ffd9a0" opacity="0.55" />
                <path d="M0 400 Q150 360 300 410 V533 H0z" fill="#1d0f2a" />
                <circle cx="118" cy="318" r="20" fill="#1d0f2a" />
                <path d="M92 410 q0-60 26-70 q26 10 26 70z" fill="#1d0f2a" />
                <circle cx="168" cy="300" r="24" fill="#1d0f2a" />
                <path d="M138 410 q0-72 30-84 q30 12 30 84z" fill="#1d0f2a" />
              </svg>
            </div>
            <div className="sd-kb" style={{ animationDelay: "-8s", background: "linear-gradient(180deg,#14213d 0%,#3d5a98 50%,#9ea2f2 100%)" }}>
              <svg viewBox="0 0 300 533" width="100%" height="100%" aria-hidden preserveAspectRatio="xMidYMid slice">
                <circle cx="70" cy="120" r="2" fill="#fff" />
                <circle cx="230" cy="90" r="2" fill="#fff" />
                <circle cx="160" cy="160" r="1.5" fill="#fff" />
                <path d="M0 430 Q80 380 160 420 T300 400 V533 H0z" fill="#0c1428" />
                <circle cx="150" cy="330" r="22" fill="#0c1428" />
                <path d="M120 430 q0-66 30-78 q30 12 30 78z" fill="#0c1428" />
              </svg>
            </div>
            <div className="sd-kb" style={{ animationDelay: "-4s", background: "linear-gradient(180deg,#2b1a10 0%,#a8582c 50%,#e8a84b 100%)" }}>
              <svg viewBox="0 0 300 533" width="100%" height="100%" aria-hidden preserveAspectRatio="xMidYMid slice">
                <path d="M0 420 H300 V533 H0z" fill="#1e120a" />
                <circle cx="96" cy="300" r="26" fill="#1e120a" />
                <path d="M62 420 q0-80 34-94 q34 14 34 94z" fill="#1e120a" />
                <circle cx="196" cy="340" r="16" fill="#1e120a" />
                <path d="M176 420 q0-46 20-54 q20 8 20 54z" fill="#1e120a" />
              </svg>
            </div>
            <div
              aria-hidden
              className="absolute inset-0"
              style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.55) 0%, transparent 22%, transparent 58%, rgba(0,0,0,0.8) 100%)" }}
            />
            <p
              className="absolute inset-x-0 top-[30px] m-0 flex items-center justify-center gap-1.5 px-5 text-center text-[18px] font-semibold break-words text-white sm:top-[34px] sm:text-[20px]"
              style={{ fontFamily: serif }}
            >
              <span className="min-w-0">{t.songTitle}</span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="#ff4d5e" aria-hidden className="shrink-0">
                <path d="M12 21 4.5 13.6C2.8 11.9 2 10.4 2 8.5A5.5 5.5 0 0 1 12 5a5.5 5.5 0 0 1 10 3.5c0 1.9-.8 3.4-2.5 5.1z" />
              </svg>
            </p>
            <div
              className="absolute inset-x-0 px-[18px] text-center text-[17px] leading-[1.6] font-semibold break-words transition-[bottom] duration-300 sm:text-[19px]"
              style={{ bottom: credit ? 44 : 28, fontFamily: serif, textShadow: "0 2px 8px rgba(0,0,0,0.6)" }}
            >
              <p className="m-0">
                {line1.map((w, i) => (
                  <span key={i} className="transition-colors duration-200" style={{ color: i <= sung ? YELLOW : WHITE }}>
                    {w}{" "}
                  </span>
                ))}
              </p>
              <p className="m-0">
                {line2.map((w, i) => (
                  <span key={i} className="transition-colors duration-200" style={{ color: line1.length + i <= sung ? YELLOW : WHITE }}>
                    {w}{" "}
                  </span>
                ))}
              </p>
            </div>
            {credit && (
              <p lang="en" dir="ltr" className="absolute inset-x-0 bottom-[18px] m-0 text-center text-[10px] tracking-[0.02em] text-white/70">
                {"Creativity - ai (Aashita's Intelligence)"}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => setCredit((c) => !c)}
            aria-pressed={credit}
            className="mt-5 flex min-h-11 max-w-full items-center gap-3 rounded-full border border-line bg-card px-4 text-[14px] text-fg/80 transition-colors hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <span
              aria-hidden
              className={`relative h-5 w-9 shrink-0 rounded-[10px] transition-colors duration-200 ${credit ? "bg-accent" : "bg-line-strong"}`}
            >
              <span
                className="absolute top-0.5 size-4 rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/0.3)] transition-[inset-inline-start] duration-200"
                style={{ insetInlineStart: credit ? 18 : 2 }}
              />
            </span>
            <span className="min-w-0 break-words">{`${t.credit} ${credit ? t.on : t.off}`}</span>
          </button>
        </div>

        <ul className="grid min-w-0 list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2">
          <Feature title={t.f1} sub={t.f1Sub}>
            <div aria-hidden dir="ltr" className="relative h-16 w-[294px] max-w-full">
              {YEARS.map((y, i) => (
                <span
                  key={y.year}
                  className="absolute top-0 box-border flex h-16 items-end justify-center rounded-lg pb-1 text-[10px] font-bold text-white/90"
                  style={{
                    width: "calc((100% - 30px) / 6)",
                    left: slotLeft(sorted ? i : SHUFFLED[i]),
                    background: y.bg,
                    transition: "left 900ms cubic-bezier(.2,.8,.2,1)",
                  }}
                >
                  {y.year}
                </span>
              ))}
            </div>
          </Feature>

          <Feature title={t.f2} sub={t.f2Sub}>
            <p aria-hidden className="m-0 flex min-h-16 items-center text-[22px] leading-[1.3] font-semibold break-words sm:text-[26px]" style={{ fontFamily: serif }}>
              <span className="sd-sweep">{t.ly4}</span>
            </p>
          </Feature>

          <Feature title={t.f3} sub={t.f3Sub}>
            <div aria-hidden className="relative h-16 w-28 overflow-hidden rounded-lg" style={{ background: "linear-gradient(135deg,#c2456a,#e8a84b)" }}>
              <span className="sd-crop absolute inset-x-0 top-0 h-0 bg-black" />
              <span className="sd-crop absolute inset-x-0 bottom-0 h-0 bg-black" />
              <span className="sd-cropfade absolute inset-x-1.5 bottom-3.5 h-2.5 rounded-[5px] bg-white/85 opacity-0" />
            </div>
          </Feature>

          <Feature title={t.f4} sub={t.f4Sub}>
            <div aria-hidden className="flex h-16 items-center gap-2.5">
              <span className="grid h-16 w-9 place-items-center rounded-lg border-2 border-accent2 text-[10px] font-bold text-accent2" dir="ltr">
                9:16
              </span>
              <svg
                width="28"
                height="28"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="text-faint"
              >
                <circle cx="12" cy="8" r="4" />
                <path d="M4 21a8 8 0 0 1 16 0" />
                <path d="M3 3l18 18" />
              </svg>
            </div>
          </Feature>
        </ul>
      </div>
    </section>
  );
}

function Feature({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <li className="min-w-0 rounded-[24px] border border-line bg-card p-[22px]">
      {children}
      <p className="mt-4 text-[17px] font-bold break-words">{title}</p>
      <p className="mt-1 text-[14px] leading-[1.5] break-words text-muted">{sub}</p>
    </li>
  );
}
