"use client";

import { useId } from "react";
import { LinkButton } from "@/components/ui";
import { storySerif, useStoryLang } from "./StoryLang";

/** A quaver, as in the design: filled head, stem and flag in the current colour. */
function Note({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <ellipse cx="8" cy="18" rx="5" ry="3.6" transform="rotate(-20 8 18)" fill="currentColor" />
      <path d="M12.6 17V3.5c2.4 1 5.4 2.6 5.4 6.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/**
 * The landing page's last section (design D, 6): a line that slowly climbs, with two notes popping at its
 * top, under the founder's closing words "a small effort that will grow step by step", then the two ways in.
 */
export function StoryEnd() {
  const { t, shown } = useStoryLang();
  // useId's colons do not survive inside url(#…), so keep only safe characters.
  const grad = `sd-end-${useId().replace(/[^\w-]/g, "")}`;

  return (
    <section aria-labelledby="end-title" className="bg-fg/[0.03] pt-20 pb-24 lg:pt-24 lg:pb-26">
      <div className="mx-auto max-w-6xl px-4 text-center sm:px-6">
        <svg
          viewBox="0 0 1000 160"
          width="100%"
          height="140"
          preserveAspectRatio="none"
          className="mx-auto block max-w-[900px]"
          aria-hidden
        >
          <defs>
            <linearGradient id={grad} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" style={{ stopColor: "var(--sm-accent)", stopOpacity: 0.2 }} />
              <stop offset="0.6" style={{ stopColor: "var(--sm-accent)" }} />
              <stop offset="1" style={{ stopColor: "var(--sm-accent3)" }} />
            </linearGradient>
          </defs>
          <path
            className="sd-draw"
            d="M10 140 C 120 140, 160 120, 230 112 S 360 96, 430 80 S 560 70, 620 52 S 760 40, 830 26 S 940 14, 990 10"
            fill="none"
            stroke={`url(#${grad})`}
            strokeWidth="4"
            strokeLinecap="round"
          />
        </svg>

        <p className="relative m-0 hidden h-0 lg:block" aria-hidden>
          <span className="sd-pop absolute top-[-150px] right-[12%] text-accent3">
            <Note size={26} />
          </span>
          <span className="sd-pop absolute top-[-176px] right-[7%] text-accent" style={{ animationDelay: "0.3s" }}>
            <Note size={20} />
          </span>
        </p>

        <h2
          id="end-title"
          className="mx-auto mt-6 max-w-[760px] text-[27px] leading-[1.5] font-semibold text-balance lg:text-[40px]"
          style={{ fontFamily: storySerif(shown) }}
        >
          {t.endQuote}
        </h2>
        <p className="mt-3 text-[15px] text-muted">
          <span className="font-semibold text-fg">— {t.name}</span> · {t.role}
        </p>

        <p className="mt-14 text-[22px] font-bold text-balance">{t.whoFor}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <LinkButton href="/app/create" size="lg" className="!rounded-full">
            {t.create}
          </LinkButton>
          <LinkButton href="/app" size="lg" variant="secondary" className="!rounded-full">
            {t.home}
          </LinkButton>
        </div>
      </div>
    </section>
  );
}
