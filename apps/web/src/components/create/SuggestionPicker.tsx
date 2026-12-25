"use client";

import { useEffect, useRef } from "react";
import type { SongLyrics } from "@songmate/shared";
import { PartDot, cx } from "@/components/ui";
import { groupSections, SECTION_LABEL } from "@/lib/songs";
import type { Suggestion } from "./useCreateForm";
import { useT } from "@/lib/i18n";

/** The suggestions as radio cards: swipe through them on a phone, two columns on wider screens. */
export function SuggestionPicker({ list, value, isDuet, onChange }: { list: Suggestion[]; value: string; isDuet: boolean; onChange: (id: string) => void }) {
  const t = useT("createParts");
  const track = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  // Bring the chosen card into view (arrow keys, dots, coming back to this step, new ideas).
  useEffect(() => {
    const el = track.current;
    const card = el?.querySelector<HTMLElement>(`[data-id="${value}"]`);
    if (!el || !card || el.scrollWidth <= el.clientWidth) return;
    el.scrollTo({ left: card.offsetLeft - (el.clientWidth - card.clientWidth) / 2 });
  }, [value, list]);

  // Swiping picks the card nearest the middle once it settles.
  const onScroll = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const el = track.current;
      if (!el || el.scrollWidth <= el.clientWidth) return;
      const mid = el.scrollLeft + el.clientWidth / 2;
      const off = (n: HTMLElement) => Math.abs(n.offsetLeft + n.clientWidth / 2 - mid);
      const near = [...el.querySelectorAll<HTMLElement>("[data-id]")].sort((a, b) => off(a) - off(b))[0]?.dataset.id;
      if (near && near !== value) onChange(near);
    }, 120);
  };

  return (
    <>
      <div
        ref={track}
        role="radiogroup"
        aria-label={t("lyricSuggestions")}
        onScroll={onScroll}
        className={cx(
          "scrollbar-none relative -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth px-[7%] py-1 sm:mx-0 sm:grid sm:gap-4 sm:overflow-visible sm:p-0",
          list.length > 1 && "sm:grid-cols-2",
        )}
      >
        {list.map((s) => (
          <label
            key={s.id}
            data-id={s.id}
            className={cx(
              "relative flex h-[calc(100dvh-29rem)] min-h-64 w-full shrink-0 cursor-pointer snap-center flex-col overflow-hidden rounded-[24px] bg-card ring-inset transition-shadow duration-150 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent sm:h-auto",
              s.id === value ? "ring-2 ring-accent" : "ring-0",
            )}
          >
            <input type="radio" name="suggestion" className="sr-only" checked={s.id === value} onChange={() => onChange(s.id)} aria-label={s.lyrics.title || t("untitled")} />
            <LyricsPreview lyrics={s.lyrics} isDuet={isDuet} />
          </label>
        ))}
      </div>
      <div className="mt-3 flex justify-center gap-1.5 sm:hidden" aria-hidden>
        {list.length > 1 && list.map((s) => (
          <span key={s.id} className={cx("h-[7px] rounded-full transition-all duration-200", s.id === value ? "w-[18px] bg-accent" : "w-[7px] bg-line-strong")} />
        ))}
      </div>
    </>
  );
}

export function LyricsPreview({ lyrics, isDuet }: { lyrics: SongLyrics; isDuet: boolean }) {
  const t = useT("createParts");
  return (
    <div className="overflow-y-auto p-5">
      <p className="text-xl font-bold tracking-tight">{lyrics.title || t("untitled")}</p>
      {groupSections(lyrics.lines.filter((l) => l.text.trim())).map((g) => (
        <div key={g.items[0].index} className="mt-4">
          <p className="mb-1 text-[13px] text-muted">{SECTION_LABEL[g.section]}</p>
          {g.items.map(({ line, index }) => (
            <p key={index} className="flex gap-2.5 py-0.5 leading-normal">
              {isDuet && <PartDot part={line.part} className="mt-[0.5em] size-[7px]! shrink-0" />}
              <span>{line.text}</span>
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}
