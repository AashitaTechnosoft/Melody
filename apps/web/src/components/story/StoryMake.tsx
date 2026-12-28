"use client";

import type { CSSProperties, ReactNode } from "react";
import { storyLangInfo } from "@songmate/shared";
import { storySerif, useStoryLang } from "./StoryLang";
import { useTick } from "./useTick";

/** Phase offsets of the song card's equaliser bars (from the design). */
const EQ = [-0.1, -0.6, -0.3, -0.9, -0.2, -0.7, -0.4, -0.8, -0.15, -0.5, -0.35, -0.75];

const ACTIVE_SHADOW =
  "0 0 0 4px color-mix(in srgb, var(--sm-accent) 10%, transparent), 0 20px 50px color-mix(in srgb, var(--sm-accent) 12%, transparent)";

/**
 * Step 2 of the landing page (design D): lyrics first, then your direction, then the song. Three cards
 * in order; the one being worked on lights up with a "Now" pill, moving on every 7 beats. On wide
 * screens a dot runs along a short line from each card to the next.
 */
export function StoryMake({ inApp }: { inApp?: boolean }) {
  const { t, shown } = useStoryLang();
  const beat = useTick(400, shown);
  const stage = Math.floor(beat / 7) % 3;
  const rtl = storyLangInfo(shown).dir === "rtl";

  return (
    <section aria-labelledby="make-title" className="mx-auto max-w-[1200px] px-4 pt-16 pb-8 sm:px-6 sm:pt-[72px]">
      <p className="text-[14px] font-semibold break-words text-accent3">{t.s2}</p>
      <h2
        id="make-title"
        className="mt-2 text-[30px] leading-[1.2] font-bold tracking-[-0.02em] text-balance break-words sm:text-[36px] lg:text-[44px]"
      >
        {t.makeTitle}
      </h2>
      <p className="mt-2.5 text-[17px] break-words text-muted sm:text-[18px]">{t.makeSub}</p>

      <ol className={`mt-10 grid list-none grid-cols-1 gap-5 p-0 ${inApp ? "xl:grid-cols-3 xl:gap-7" : "lg:grid-cols-3 lg:gap-7"}`}>
        <Card active={stage === 0} label={t.c1} labelClass="text-accent" now={t.now} flow rtl={rtl}>
          <span className="mt-4 inline-block self-start rounded-md bg-accent3/15 px-2.5 py-[3px] text-[12px] font-bold text-accent3">
            {t.chorus}
          </span>
          <span className="mt-3 block text-[18px] leading-[1.8] break-words text-fg sm:text-[19px]" style={{ fontFamily: storySerif(shown) }}>
            {t.ly1}
            <br />
            {t.ly2}
            <br />
            {t.ly3}
            <br />
            {t.ly4}
          </span>
          <span className="mt-auto flex items-center gap-2 pt-[18px] text-[13px] break-words text-muted">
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
              className="flex-none text-accent3"
            >
              <rect x="4" y="11" width="16" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
            <span className="min-w-0">{t.ownLyrics}</span>
          </span>
        </Card>

        <Card active={stage === 1} label={t.c2} labelClass="text-accent2" now={t.now} flow rtl={rtl}>
          <span className="mt-[18px] block text-[13px] text-muted">{t.tempo}</span>
          <span className="mt-2 flex items-center gap-3" aria-hidden>
            <span className="relative h-1.5 flex-1 rounded-[3px] bg-line">
              <span className="absolute inset-y-0 start-0 w-[46%] rounded-[3px] bg-accent2" />
              <span className="absolute top-1/2 start-[46%] -ms-[9px] -mt-[9px] size-[18px] rounded-full bg-white shadow-[0_1px_4px_rgb(0_0_0/0.35)]" />
            </span>
            <span className="text-[15px] font-bold" dir="ltr">
              96 BPM
            </span>
          </span>
          <span className="sr-only">{t.tempo}: 96 BPM</span>
          <span className="mt-5 flex flex-wrap gap-2 text-[13px] font-semibold">
            {[t.female, t.piano, t.flute, t.strings].map((c) => (
              <Chip key={c} className="bg-accent2/15 text-accent2">
                {c}
              </Chip>
            ))}
            <Chip className="bg-accent/15 text-accent">{t.names}</Chip>
            <Chip className="bg-accent3/15 text-accent3">{t.feeling}</Chip>
          </span>
          <span className="mt-auto block pt-[18px] text-[13px] break-words text-muted">{t.asYouSay}</span>
        </Card>

        <Card active={stage === 2} label={t.c3} labelClass="text-accent3" now={t.now} rtl={rtl}>
          <span className="sd-eq mt-6 flex h-24 items-end justify-center gap-1.5" aria-hidden>
            {EQ.map((d, i) => (
              <span key={i} style={{ height: 96, animationDelay: `${d}s` }} />
            ))}
          </span>
          <span className="mt-5 block text-[17px] font-bold break-words">{t.songTitle}</span>
          <span className="mt-0.5 block text-[13px] break-words text-muted">{t.songMeta}</span>
          <span className="relative mt-4 block h-1 overflow-hidden rounded-sm bg-line" aria-hidden>
            <span className="sd-progress absolute inset-y-0 start-0 w-3/5 rounded-sm bg-accent" />
          </span>
          <span className="mt-auto block pt-[18px] text-[13px] break-words text-muted">{t.listenChange}</span>
        </Card>
      </ol>
    </section>
  );
}

function Card({
  active,
  label,
  labelClass,
  now,
  flow,
  rtl,
  children,
}: {
  active: boolean;
  label: string;
  labelClass: string;
  now: string;
  flow?: boolean;
  rtl: boolean;
  children: ReactNode;
}) {
  // story.css puts the connector on the right; in a right-to-left page the next card is on the left.
  const flowStyle: CSSProperties | undefined = rtl ? { right: "auto", left: -28, transform: "scaleX(-1)" } : undefined;
  return (
    <li
      className={`relative flex min-w-0 flex-col rounded-[28px] border bg-card p-6 transition-all duration-500 ${
        active ? "border-accent/70" : "border-line"
      }`}
      style={{ boxShadow: active ? ACTIVE_SHADOW : "none" }}
    >
      {flow && (
        <span className="sd-flow hidden lg:block" style={flowStyle} aria-hidden>
          <i />
        </span>
      )}
      <span className="flex items-center justify-between gap-3">
        <span className={`min-w-0 text-[13px] font-bold break-words ${labelClass}`}>{label}</span>
        <span
          aria-hidden={!active}
          className={`shrink-0 rounded-full bg-accent px-2.5 py-[3px] text-[12px] font-semibold text-black transition-opacity duration-400 ${
            active ? "opacity-100" : "opacity-0"
          }`}
        >
          {now}
        </span>
      </span>
      {children}
    </li>
  );
}

function Chip({ className, children }: { className: string; children: ReactNode }) {
  return <span className={`rounded-full px-3 py-[7px] break-words ${className}`}>{children}</span>;
}
