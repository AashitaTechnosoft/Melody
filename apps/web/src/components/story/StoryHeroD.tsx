"use client";

import Image from "next/image";
import { useId, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { MusicLinkButton } from "@/components/MusicButton";
import { cx } from "@/components/ui";
import { signInFirst } from "@/components/auth/signInStore";
import { storyFontVars } from "./fonts";
import { storySerif, useStoryLang } from "./StoryLang";
import { useTick } from "./useTick";
import photo from "./pankaj.jpg";
import "./story.css";

/*
 * Design D, section 1: the founder's quote plays like a lyric video. Each beat lights the next word in the
 * "sung" colour; the heart / mind / far-sight tiles light while the karaoke is inside their part of the
 * quote, and all of them when it is done. His photo sits on the right (below on phones).
 * The signed-in home shows it too (`inApp`), smaller, under the create box and without the landing page's buttons.
 */

/** His own voice note, once there is a file for it. Until then the button only shows the waveform moving. */
const VOICE_NOTE_SRC: string | null = null;

/** Beats the finished quote stays lit before it starts again. */
const PAUSE_BEATS = 6;

/** Waveform bars of the voice-note button: height in px and animation delay in s. */
const WAVE: [number, number][] = [
  [10, -0.1], [18, -0.5], [24, -0.2], [14, -0.8], [22, -0.3], [26, -0.6], [16, -0.9],
  [20, -0.4], [12, -0.7], [24, -0.15], [18, -0.55], [10, -0.35], [22, -0.75], [14, -0.25],
];

const icon = {
  width: 26,
  height: 26,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

const TILE_ICONS = [
  <svg key="heart" {...icon}>
    <path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z" />
  </svg>,
  <svg key="mind" {...icon}>
    <path d="M9 18h6M10 22h4" />
    <path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V18h6v-1.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z" />
  </svg>,
  <svg key="far" {...icon}>
    <path d="M2 18h20M5 22h14" />
    <path d="M7 18a5 5 0 0 1 10 0" />
    <path d="M12 6V3M4.9 9.9 3.5 8.5M19.1 9.9l1.4-1.4" />
  </svg>,
];

function Note({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <ellipse cx="8" cy="18" rx="5" ry="3.6" transform="rotate(-20 8 18)" fill="currentColor" />
      <path d="M12.6 17V3.5c2.4 1 5.4 2.6 5.4 6.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function StoryHeroD({ inApp = false }: { inApp?: boolean }) {
  const { t, shown } = useStoryLang();
  const headingId = useId();
  // The home page has its own main heading above this card.
  const Heading = inApp ? "h2" : "h1";
  // How far the rings round the photo spread. Less on the home page, where it sits near the page's edge.
  const spread = inApp ? "[--sd-pulse-to:1.14]" : "[--sd-pulse-to:1.4]";
  const n = useTick(400, shown);

  // The quote's words, each with the part (0 heart, 1 mind, 2 far sight) it belongs to.
  const parts = (t.quoteParts ?? []).slice(0, 3);
  const words = parts.flatMap((p, part) =>
    p
      .split(/\s+/)
      .filter(Boolean)
      .map((text) => ({ text, part })),
  );
  const sentence = parts.join(" ");
  const qp = words.length ? n % (words.length + PAUSE_BEATS) : 0;
  const done = qp >= words.length;
  const currentPart = done ? -1 : words[qp]?.part ?? -1;

  const tiles = [
    { title: t.heart, sub: t.heartSub },
    { title: t.mind, sub: t.mindSub },
    { title: t.far, sub: t.farSub },
  ];

  const [playing, setPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);
  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) {
      setPlaying((p) => !p);
      return;
    }
    if (audio.paused) void audio.play().catch(() => setPlaying(false));
    else audio.pause();
  };

  return (
    <section
      aria-labelledby={headingId}
      className={
        inApp
          ? `${storyFontVars} py-4`
          : "mx-auto max-w-[1200px] overflow-x-clip px-4 pt-10 pb-20 sm:px-6 sm:pt-12 lg:pb-24"
      }
    >
      <div className={cx("grid items-center gap-12 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]", inApp ? "lg:gap-10" : "lg:gap-14")}>
        <div className="min-w-0">
          <p className="inline-flex max-w-full items-center gap-2 rounded-full bg-accent/12 px-3.5 py-1.5 text-[13px] font-semibold text-accent">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
              <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
            </svg>
            <span className="min-w-0">{t.badge}</span>
          </p>

          <Heading
            id={headingId}
            className={cx(
              "leading-[1.55] font-semibold tracking-[-0.01em] break-words",
              inApp ? "mt-4 text-[22px] sm:text-[26px] lg:text-[29px]" : "mt-6 text-[27px] sm:text-[34px] lg:text-[42px]",
            )}
            style={{ fontFamily: storySerif(shown) }}
          >
            <span className="sr-only">{sentence}</span>
            <span aria-hidden>
              {words.map((w, i) => {
                const lit = i <= qp;
                return (
                  <span
                    key={`${shown}-${i}`}
                    className={cx(
                      "transition-[color,text-shadow] duration-250",
                      lit ? undefined : "text-fg/90",
                      i === qp && "dark:[text-shadow:0_0_22px_color-mix(in_oklab,var(--sd-sung)_60%,transparent)]",
                    )}
                    style={lit ? { color: "var(--sd-sung)" } : undefined}
                  >
                    {w.text}
                    {i < words.length - 1 ? " " : ""}
                  </span>
                );
              })}
            </span>
          </Heading>
          {t.quoteNote ? <p className="mt-2.5 text-[13px] text-muted">{t.quoteNote}</p> : null}

          {(!inApp || VOICE_NOTE_SRC) && (
            <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={playing ? t.pause : t.play}
                className="inline-flex min-h-[52px] max-w-full cursor-pointer items-center gap-3 rounded-full border border-line bg-card py-1.5 pr-5 pl-2 text-fg transition-colors hover:bg-card-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="grid size-[38px] shrink-0 place-items-center rounded-full bg-accent text-accent-ink">
                  {playing ? (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                      <rect x="5" y="4" width="5" height="16" rx="1" />
                      <rect x="14" y="4" width="5" height="16" rx="1" />
                    </svg>
                  ) : (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden className="rtl:-scale-x-100">
                      <path d="M7 4v16l13-8z" />
                    </svg>
                  )}
                </span>
                <span aria-hidden className={cx("sd-wv flex h-[26px] shrink-0 items-center gap-[3px]", playing && "sd-on")}>
                  {WAVE.map(([h, d], i) => (
                    <span key={i} style={{ height: h, animationDelay: `${d}s` }} />
                  ))}
                </span>
                <span className="min-w-0 text-left text-sm font-semibold rtl:text-right">{t.listen}</span>
              </button>
              <span className="text-sm text-muted">{t.listenSub}</span>
              {VOICE_NOTE_SRC ? (
                <audio
                  ref={audioRef}
                  src={VOICE_NOTE_SRC}
                  preload="none"
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  onEnded={() => setPlaying(false)}
                />
              ) : null}
            </div>
          )}

          <ul className={cx("grid list-none gap-3 p-0 sm:grid-cols-3", inApp ? "mt-6" : "mt-8")}>
            {tiles.map((tile, i) => {
              const on = done || currentPart === i;
              return (
                <li
                  key={i}
                  className={cx(
                    "min-w-0 rounded-[18px] border transition-[border-color,background-color] duration-300",
                    inApp ? "p-3.5" : "p-4",
                    on ? undefined : "border-line bg-card",
                  )}
                  style={
                    on
                      ? {
                          borderColor: "color-mix(in oklab, var(--sd-sung) 55%, transparent)",
                          backgroundColor: "color-mix(in oklab, var(--sd-sung) 8%, transparent)",
                        }
                      : undefined
                  }
                >
                  <span
                    className={cx("block transition-colors duration-300", on ? undefined : "text-faint")}
                    style={on ? { color: "var(--sd-sung)" } : undefined}
                  >
                    {TILE_ICONS[i]}
                  </span>
                  <span className={cx("mt-2.5 block font-bold break-words", inApp ? "text-[15px]" : "text-[17px]")}>{tile.title}</span>
                  <span className="mt-0.5 block text-[13px] break-words text-muted">{tile.sub}</span>
                </li>
              );
            })}
          </ul>

          {!inApp && (
            <div className="mt-8 flex flex-wrap gap-3">
              <MusicLinkButton href="/app/create" onClick={(e) => signInFirst(e, "/app/create")} size="lg" className="!h-auto min-h-[52px] max-w-full !rounded-full py-3 !whitespace-normal text-center">
                {t.create}
              </MusicLinkButton>
              <MusicLinkButton href="/app" onClick={(e) => signInFirst(e, "/app")} size="lg" variant="secondary" className="!h-auto min-h-[52px] max-w-full !rounded-full py-3 !whitespace-normal text-center">
                {t.home}
                <ArrowRight className="size-[18px] shrink-0 rtl:-scale-x-100" strokeWidth={2.2} aria-hidden />
              </MusicLinkButton>
            </div>
          )}
        </div>

        <figure className={cx("relative isolate m-0 w-full justify-self-center", inApp ? "max-w-[240px] lg:max-w-[300px]" : "max-w-[280px] lg:max-w-[360px]")}>
          <span aria-hidden className={cx("sd-pulse pointer-events-none absolute inset-0 rounded-[36px] border-2 border-accent/60", spread)} />
          <span
            aria-hidden
            className={cx("sd-pulse pointer-events-none absolute inset-0 rounded-[36px] border-2 border-accent2/50", spread)}
            style={{ animationDelay: "-1.6s" }}
          />
          <div
            aria-hidden
            className="absolute -inset-5 -z-10 rounded-[48px] opacity-30 blur-[34px] dark:opacity-40"
            style={{ background: "conic-gradient(from 210deg, var(--sm-accent), var(--sm-accent2), var(--sm-accent3), var(--sm-accent))" }}
          />
          <div className="relative rounded-[36px] bg-gradient-to-br from-accent via-accent2 to-accent3 p-[3px]">
            <div className="relative overflow-hidden rounded-[33px] bg-card">
              <Image
                src={photo}
                alt={t.photoAlt}
                placeholder="blur"
                priority={!inApp}
                sizes="(min-width: 1024px) 360px, 280px"
                className="block aspect-[4/5] h-auto w-full object-cover saturate-[0.85]"
              />
              <div aria-hidden className="absolute inset-0 bg-gradient-to-br from-accent2/40 via-transparent to-accent/40 mix-blend-soft-light" />
              <div aria-hidden className="absolute inset-x-0 bottom-0 h-[45%] bg-gradient-to-t from-black/85 to-transparent" />
              <figcaption className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-5 text-white">
                <span className="min-w-0">
                  <span className="block text-xl font-bold tracking-[-0.02em] break-words">{t.name}</span>
                  <span className="block text-[13px] break-words text-white/80">{t.role}</span>
                </span>
                <span aria-hidden className="sd-eq flex h-[26px] shrink-0 items-end gap-[3px]">
                  {[-0.2, -0.6, -0.4, -0.8].map((d) => (
                    <span key={d} style={{ height: 26, animationDelay: `${d}s` }} />
                  ))}
                </span>
              </figcaption>
            </div>
          </div>
          <span aria-hidden className="sd-floatnote absolute top-[60px] -right-[30px] text-accent2" style={{ animationDelay: "-1s" }}>
            <Note size={24} />
          </span>
          <span aria-hidden className="sd-floatnote absolute top-[180px] -left-[30px] text-accent3" style={{ animationDelay: "-3.5s" }}>
            <Note size={20} />
          </span>
        </figure>
      </div>
    </section>
  );
}
