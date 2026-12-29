"use client";

import { useRef, type ReactNode } from "react";
import { Plus, SlidersVertical } from "lucide-react";
import { IdeaChips } from "@/components/home/IdeaChips";
import { rangSection, RangTitle } from "@/components/home/RangTitle";
import { useT } from "@/lib/i18n";
import { LIMITS } from "@/lib/lyrics";

function RoundButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="grid size-[30px] place-items-center rounded-full bg-card-hover text-muted transition-colors hover:bg-line-strong hover:text-fg">
      {children}
    </button>
  );
}

/** A note with a sparkle, on the Start button. */
function NoteSpark() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M9 18V7l6-2" />
      <circle cx="6" cy="18" r="3" fill="currentColor" />
      <path d="M18.5 9.5l1.1 2.9 2.9 1.1-2.9 1.1-1.1 2.9-1.1-2.9-2.9-1.1 2.9-1.1z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** The headline, the song ideas, the idea box and "Start creating". */
export function CreateHero({ idea, onIdea, onStart }: { idea: string; onIdea: (idea: string) => void; onStart: () => void }) {
  const t = useT("front");
  const box = useRef<HTMLTextAreaElement>(null);

  // The chip's words go in the box with the cursor after them, to be finished.
  const pick = (text: string) => {
    onIdea(text);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(text.length, text.length);
    });
  };

  return (
    <section aria-labelledby="front-title" className={rangSection}>
      <RangTitle id="front-title" first={t("title1")} second={t("title2")} className="pt-9 sm:pt-12" />

      <IdeaChips onPick={pick} dots />

      <form
        className="mt-3 flex w-full max-w-[46rem] flex-col items-center"
        onSubmit={(e) => {
          e.preventDefault();
          onStart();
        }}
      >
        <div className="w-full rounded-[20px] bg-card px-3.5 pt-4 pb-3 focus-within:ring-1 focus-within:ring-line-strong">
          <textarea
            ref={box}
            value={idea}
            onChange={(e) => onIdea(e.target.value)}
            onKeyDown={(e) => {
              // Enter starts; Shift+Enter is a new line. Not while an input method is still composing the word.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onStart();
              }
            }}
            maxLength={LIMITS.boxMax}
            placeholder={t("placeholder")}
            aria-label={t("ideaLabel")}
            className="block h-[58px] w-full resize-none bg-transparent px-1 text-sm leading-6 text-fg placeholder:text-faint focus:outline-none"
          />
          <div className="mt-1.5 flex gap-1.5">
            <RoundButton label={t("addPhotos")} onClick={onStart}>
              <Plus className="size-4" aria-hidden />
            </RoundButton>
            <RoundButton label={t("options")} onClick={onStart}>
              <SlidersVertical className="size-3.5" aria-hidden />
            </RoundButton>
          </div>
        </div>
        <button
          type="submit"
          data-hover-music
          className="mt-[11px] inline-flex h-[46px] items-center gap-2 rounded-full bg-[linear-gradient(105deg,#e0407e_0%,#ff4d5e_38%,#ee5a24_100%)] px-11 text-[15px] font-bold text-white shadow-[0_8px_32px_-8px_rgba(255,86,50,0.65)] transition-[filter] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <NoteSpark />
          {t("start")}
        </button>
      </form>
    </section>
  );
}
