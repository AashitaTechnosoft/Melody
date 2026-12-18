"use client";

import Image from "next/image";
import Link from "next/link";
import { Noto_Serif_Devanagari } from "next/font/google";
import { ArrowRight, ChevronDown, Heart, PenLine, Sparkles } from "lucide-react";
import { NoteGlyph } from "@/components/landing/SoundWaveHero";
import { cx } from "@/components/ui";
import { useLang, useT } from "@/lib/i18n";
import photo from "./pankaj.jpg";

/*
 * Why Melody exists, in the founder's words, with his photo: shown as a card on the signed-in home page
 * (FounderNote). The photo was taken outside an airport, so the frame dims its edges and tints it toward
 * the app's accent colours, which keeps the eye on him and makes it match the site in light and dark.
 */

export const FOUNDER = { name: "Pankaj", role: "Founder, Aashita" };

/**
 * His thought, word for word as he said it in his voice note (only "गीक", a voice-typing slip, is read as
 * "गीत"). Split at its own sentences so it reads well at length; joined with spaces it is the quote exactly.
 * The first part is the opening line, set large; the rest follows it.
 */
export const THOUGHT_HI = [
  "कुछ दिल से सोचिए, कुछ दिमाग से सोचिए और कुछ अपनी दूर की सोच से भी सोचिए।",
  "अपने किसी खास दोस्त के लिए, अपने प्यार के लिए, अपने किसी रिश्तेदार के लिए, अपने किसी भाई बहन के लिए, अपने माँ बाप के लिए, अपने बच्चे के लिए, अपने बॉस के लिए, अपने सबऑर्डिनेट के लिए, अपने इवन प्रधानमंत्री के लिए, अपने किसी भी।",
  "और उसको एक छोटी सी डिस्क्रिप्शन आप बस यहाँ पे दीजिए, चाहे वॉइस नोट से चाहे लिखित में। और उसको हम एक गीत, एक लिरिक्स के रूप में हम डालेंगे और फिर आपकी ही चॉइस, आपके डायरेक्शन के हिसाब से उसको एक गीत संगीत में करेंगे।",
  "एक छोटी सी कोशिश है और ये धीरे धीरे आगे बढ़ेगी। धन्यवाद।",
];
/** The same in English, part for part, behind "Read it in English". */
export const THOUGHT_EN = [
  "Think a little with your heart, a little with your mind, and a little with your vision for the future too.",
  "For a special friend, for your love, for a relative, for a brother or sister, for your mother and father, for your child, for your boss, for someone who works under you, even for the Prime Minister: for anyone at all.",
  "Just give a short description of them here, by voice note or in writing. We will put it into a song, into lyrics, and then, by your own choice and your direction, make it a song with music.",
  "It is a small effort, and it will grow step by step. Thank you.",
];

const devanagari = Noto_Serif_Devanagari({ subsets: ["devanagari"], weight: ["500"], display: "swap" });

/** The three steps that thought becomes, used under it on the landing page. */
export const STEPS = [
  { icon: Heart, title: "Think of someone", line: "A friend, your love, a brother or sister, Maa and Papa, your child, your boss — even the Prime Minister." },
  { icon: PenLine, title: "Describe them", line: "A few words about them, as a voice note or in writing, in Hindi, English or more." },
  { icon: Sparkles, title: "We make the song", line: "First the lyrics, then the music, the way you choose and direct it." },
];

/** His photo in the app's colours: a gradient edge, a soft glow, dimmed corners and his name across the bottom. */
export function FounderPhoto({ className, compact, priority }: { className?: string; compact?: boolean; priority?: boolean }) {
  const story = useLang().words.story;
  return (
    <figure className={cx("motion-always relative isolate", className)}>
      <div
        aria-hidden
        className="absolute -inset-4 -z-10 rounded-[40px] bg-[conic-gradient(from_210deg,var(--sm-accent),var(--sm-accent2),var(--sm-accent3),var(--sm-accent))] opacity-35 blur-2xl dark:opacity-45"
      />
      <div className={cx("bg-gradient-to-br from-accent via-accent2 to-accent3 p-[3px]", compact ? "rounded-[20px]" : "rounded-[30px]")}>
        <div className={cx("relative overflow-hidden bg-card", compact ? "rounded-[17px]" : "rounded-[27px]")}>
          <Image
            src={photo}
            alt={story.photoAlt}
            placeholder="blur"
            priority={priority}
            sizes={compact ? "160px" : "(min-width: 1024px) 300px, 60vw"}
            className="block h-auto w-full saturate-[0.85]"
          />
          {/* The airport behind him: corners dimmed toward a deep indigo, then the whole picture tinted toward the accents. */}
          <div
            aria-hidden
            className="absolute inset-0 bg-[radial-gradient(ellipse_60%_70%_at_50%_42%,transparent_45%,color-mix(in_oklab,var(--sm-accent2)_45%,#0b0b1a)_100%)] opacity-75"
          />
          <div aria-hidden className="absolute inset-0 bg-gradient-to-br from-accent2/40 via-transparent to-accent/40 mix-blend-soft-light" />
          {!compact && (
            <>
              <div aria-hidden className="absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/75 to-transparent" />
              <figcaption className="absolute inset-x-0 bottom-0 p-4 text-white sm:p-5">
                <span className="block text-lg leading-tight font-bold tracking-[-0.02em]">{story.name}</span>
                <span className="block text-[13px] text-white/75">{story.role}</span>
              </figcaption>
            </>
          )}
        </div>
      </div>
      {/* Two notes drifting off the frame, as on the rest of the site. */}
      <span
        aria-hidden
        className={cx(
          "absolute grid place-items-center rounded-full bg-accent text-accent-ink shadow-[0_8px_24px_color-mix(in_oklab,var(--sm-accent)_40%,transparent)]",
          compact ? "-top-2 -right-2 size-8" : "-top-3 -right-3 size-12",
        )}
      >
        <NoteGlyph size={compact ? 16 : 24} />
      </span>
      {!compact && (
        <>
          <span aria-hidden className="absolute top-10 -right-8 animate-note-float text-accent2" style={{ animationDelay: "-1s" }}>
            <NoteGlyph size={22} />
          </span>
          <span aria-hidden className="absolute top-24 -left-7 animate-note-float text-accent3" style={{ animationDelay: "-3.5s" }}>
            <NoteGlyph size={18} />
          </span>
        </>
      )}
    </figure>
  );
}

type Size = "md" | "lg";

/** The opening line, set large with an accent quote mark. "lg" on the landing page, "md" in the home card. */
export function ThoughtLead({ size = "md", className }: { size?: Size; className?: string }) {
  return (
    <p
      lang="hi"
      className={cx(
        devanagari.className,
        "text-balance text-fg",
        size === "lg" ? "text-[1.35rem] leading-[1.6] sm:text-[1.6rem]" : "text-[1.1rem] leading-[1.65] sm:text-[1.2rem]",
        className,
      )}
    >
      <span aria-hidden className="mr-1 align-[-0.3em] text-[1.8em] leading-none text-accent">
        &ldquo;
      </span>
      {THOUGHT_HI[0]}
    </p>
  );
}

/**
 * The rest of the thought, then its meaning behind a toggle (it is long; Hindi is how he said it), then his
 * name. The meaning is in the language on screen; on a Hindi screen it is the English.
 */
export function ThoughtRest({ size = "md", className }: { size?: Size; className?: string }) {
  const { shown, words } = useLang();
  const t = useT("homeScreen");
  const story = words.story;
  const rest = THOUGHT_HI.slice(1);
  const meaning = shown === "hi" ? THOUGHT_EN : [t("meaning1"), t("meaning2"), t("meaning3"), t("meaning4")];
  return (
    <div className={className}>
      <div
        lang="hi"
        className={cx(
          devanagari.className,
          "space-y-3 text-pretty text-fg/90",
          size === "lg" ? "text-[1.05rem] leading-[1.8] sm:text-[1.15rem]" : "text-[0.98rem] leading-[1.75] sm:text-base",
        )}
      >
        {rest.map((part, i) => (
          <p key={i}>
            {part}
            {i === rest.length - 1 && (
              <span aria-hidden className="ml-0.5 text-accent">
                &rdquo;
              </span>
            )}
          </p>
        ))}
      </div>
      <details className="group mt-3">
        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-lg text-sm font-semibold text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
          {t("readMeaning")}
          <ChevronDown className="size-4 transition-transform duration-150 group-open:rotate-180" aria-hidden />
        </summary>
        <div lang={shown === "hi" ? "en" : shown} className={cx("space-y-2 text-pretty text-muted", size === "lg" ? "sm:text-[17px]" : "text-[15px]")}>
          {meaning.map((part, i) => (
            <p key={i}>{part}</p>
          ))}
        </div>
      </details>
      <footer className="mt-3 text-sm font-semibold text-fg">
        — {story.name} <span className="font-normal text-muted">· {story.role}</span>
      </footer>
    </div>
  );
}

/** The whole thought as one quote, for places without the photo beside the opening line. */
export function FounderThought({ size = "md", className }: { size?: Size; className?: string }) {
  return (
    <blockquote className={className}>
      <ThoughtLead size={size} />
      <ThoughtRest size={size} className="mt-3" />
    </blockquote>
  );
}

/** The card on the signed-in home page: his small photo, the thought, and the way to start. */
export function FounderNote() {
  const { words } = useLang();
  return (
    <section
      aria-labelledby="founder-note"
      className="relative grid gap-6 overflow-hidden rounded-[24px] border border-line bg-[linear-gradient(135deg,color-mix(in_oklab,var(--sm-accent)_14%,transparent),color-mix(in_oklab,var(--sm-accent2)_12%,transparent)_55%,color-mix(in_oklab,var(--sm-accent3)_10%,transparent))] bg-card p-6 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-7 sm:px-7"
    >
      <FounderPhoto compact className="mx-auto w-[132px] sm:mx-0 sm:mt-1" />
      <div className="min-w-0">
        <h2 id="founder-note" className="text-[13px] font-semibold text-accent">
          {words.story.badge}
        </h2>
        <FounderThought className="mt-2" />
        <Link
          href="/app/create"
          className="group mt-4 inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-5 text-[15px] font-semibold text-accent-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {words.story.create}
          <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </Link>
      </div>
    </section>
  );
}
