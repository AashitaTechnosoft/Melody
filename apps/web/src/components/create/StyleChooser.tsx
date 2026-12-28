"use client";

import { useEffect, useState } from "react";
import { Pause, Play, SlidersHorizontal, Star, X } from "lucide-react";
import { BLEND_MAX, type Genre, type Mood } from "@songmate/shared";
import { useStyleSamples } from "@/lib/data";
import { count, LIMITS } from "@/lib/lyrics";
import { GENRE_LABEL, languageLabel, moodLabel } from "@/lib/songs";
import { useT } from "@/lib/i18n";
import { tr } from "@/lib/words";
import { cx } from "@/components/ui";
import { StyleSheet } from "./StyleSheet";
import { suggestStyles, SUGGESTED, useStylePrefs } from "./styles";
import { useSamplePlayer, type SamplePlayer } from "./useSamplePlayer";
import type { CreateForm } from "./useCreateForm";

export const STYLE_BOX_ID = "style-box";

/** A style as a chip; with a sample in this mood it has a play button too. */
function StyleChip({ genre, on, pinned, url, mood, player, onPick }: { genre: Genre; on: boolean; pinned?: boolean; url?: string; mood: Mood; player: SamplePlayer; onPick: () => void }) {
  const t = useT("createStyle");
  return (
    <span className={cx("inline-flex min-h-11 items-center rounded-full transition-colors duration-150", on ? "bg-accent/[0.12] text-accent" : "bg-fg/[0.06] text-fg hover:bg-fg/[0.1]")}>
      <button
        type="button"
        aria-pressed={on}
        onClick={onPick}
        className={cx("inline-flex min-h-11 items-center gap-1.5 rounded-full pl-4 text-sm active:scale-[0.98]", url ? "pr-1.5" : "pr-4", on ? "font-semibold" : "font-medium")}
      >
        {pinned && <Star className={cx("size-3.5 fill-current", !on && "text-accent3")} aria-hidden />}
        {GENRE_LABEL[genre]}
      </button>
      {url && (
        <button
          type="button"
          aria-label={t(player.playing === url ? "stopSample" : "playSample", { style: GENRE_LABEL[genre], mood: moodLabel(mood) })}
          onClick={() => player.toggle(url)}
          className={cx("mr-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-full", on ? "hover:bg-accent/[0.12]" : "text-muted hover:bg-fg/[0.08] hover:text-fg")}
        >
          {player.playing === url ? <Pause className="size-4 fill-current" /> : <Play className="size-4 fill-current" />}
        </button>
      )}
    </span>
  );
}

/** The style in the person's own words: added to the music prompt after the chosen style. */
function StyleBox({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const t = useT("createStyle");
  const max = LIMITS.styleMax;
  return (
    <div>
      <div className="relative">
        <input
          id={id}
          value={value}
          maxLength={max}
          onChange={(e) => onChange(e.target.value.slice(0, max))}
          aria-label={t("describeStyle")}
          placeholder={t("stylePlaceholder")}
          autoComplete="off"
          enterKeyHint="done"
          className={cx("block h-13 w-full rounded-2xl bg-card pl-4 text-base placeholder:text-faint", value ? "pr-12" : "pr-4")}
        />
        {value && (
          <button
            type="button"
            aria-label={t("clearStyle")}
            onClick={() => {
              onChange("");
              document.getElementById(id)?.focus();
            }}
            className="absolute top-1/2 right-1 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:bg-fg/[0.06] hover:text-fg"
          >
            <X className="size-4" />
          </button>
        )}
      </div>
      {value.length > max - 40 && (
        <p className={cx("mt-1.5 px-1 text-right text-[13px] tabular-nums", value.length >= max ? "font-semibold text-warning" : "text-muted")}>
          {count(value.length)} / {count(max)}
        </p>
      )}
    </div>
  );
}

/**
 * Tapping a style adds it to the song or takes it off, up to 1 + BLEND_MAX styles: the first stays the
 * main one (it sets the tempo, rhythm and singing), the others are mixed in. The last one can't be taken
 * off; taking off the main one makes the next one main.
 */
export function pickStyle(form: Pick<CreateForm, "genre" | "blendGenres">, g: Genre): Pick<CreateForm, "genre" | "blendGenres"> | "full" | null {
  const { genre, blendGenres: blend } = form;
  if (g === genre) return blend.length ? { genre: blend[0], blendGenres: blend.slice(1) } : null;
  if (blend.includes(g)) return { genre, blendGenres: blend.filter((b) => b !== g) };
  return blend.length < BLEND_MAX ? { genre, blendGenres: [...blend, g] } : "full";
}

/** "Pop", "Pop with Sufi rock", "Pop with Sufi rock and Thumri". */
const chosenWords = ([a, b, c]: Genre[]) =>
  !b ? GENRE_LABEL[a] : !c ? tr("createStyle", "chosenTwo", { a: GENRE_LABEL[a], b: GENRE_LABEL[b] }) : tr("createStyle", "chosenThree", { a: GENRE_LABEL[a], b: GENRE_LABEL[b], c: GENRE_LABEL[c] });

/**
 * "Style": the person's words for it, their pinned styles, and six suggested for the mood and language.
 * More than one can be picked (pickStyle). "All styles · customize" opens every style, to play, pin or hide.
 */
export function StyleChooser({ form, onChange, idPrefix = "" }: { form: CreateForm; onChange: (p: Partial<CreateForm>) => void; idPrefix?: string }) {
  const t = useT("createStyle");
  const titleId = `${idPrefix}style-title`;
  const samples = useStyleSamples().data;
  const prefs = useStylePrefs();
  const player = useSamplePlayer();
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  const { genre, mood, language } = form;
  const chosen = [genre, ...form.blendGenres];
  const { stop } = player;

  // Another mood has other samples. (Leaving the step removes the player, which stops it.)
  useEffect(() => stop, [mood, stop]);

  const pinned = prefs.pinned;
  // The chosen styles are always in view: first among the suggestions when they aren't pinned or suggested.
  const suggested = suggestStyles(mood, language, [...pinned, ...prefs.hidden]);
  const extra = chosen.filter((g) => !pinned.includes(g) && !suggested.includes(g));
  const shown = [...extra, ...suggested.slice(0, Math.max(0, SUGGESTED - extra.length))];
  const pick = (g: Genre) => {
    const next = pickStyle(form, g);
    setFull(next === "full");
    if (next && next !== "full") onChange(next);
  };
  const failed = player.failed && !open;

  return (
    <section aria-labelledby={titleId}>
      {player.element}
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <h3 id={titleId} className="text-[15px] font-semibold">
          {t("style")}
        </h3>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          className="-mr-2 inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 text-[15px] font-semibold text-accent hover:bg-fg/[0.05]"
        >
          <SlidersHorizontal className="size-4" aria-hidden />
          {t("allStylesCustomize")}
        </button>
      </div>
      <StyleBox id={`${idPrefix}${STYLE_BOX_ID}`} value={form.styleText} onChange={(styleText) => onChange({ styleText })} />
      {pinned.length > 0 && (
        <>
          <p className="mt-4 mb-2 text-[13px] text-muted">{t("yourStyles")}</p>
          <div role="group" aria-label={t("yourStyles")} className="flex flex-wrap gap-2">
            {pinned.map((g) => (
              <StyleChip key={g} genre={g} on={chosen.includes(g)} pinned url={samples?.[g]?.[mood]} mood={mood} player={player} onPick={() => pick(g)} />
            ))}
          </div>
        </>
      )}
      <p className="mt-4 mb-2 text-[13px] text-muted">
        {t("suggestedFor", { mood: moodLabel(mood), language: languageLabel(language) })}
      </p>
      <div role="group" aria-label={t("suggestedStyles")} className="flex flex-wrap gap-2">
        {shown.map((g) => (
          <StyleChip key={g} genre={g} on={chosen.includes(g)} url={samples?.[g]?.[mood]} mood={mood} player={player} onPick={() => pick(g)} />
        ))}
      </div>
      <p role="status" className={cx("mt-2.5 text-[13px]", full ? "font-semibold text-warning" : "text-muted")}>
        {full
          ? t("blendFull", { count: BLEND_MAX + 1 })
          : chosen.length > 1
            ? t("leads", { chosen: chosenWords(chosen), main: GENRE_LABEL[genre] })
            : t("tapMore", { count: BLEND_MAX + 1 })}
      </p>
      {failed && (
        <p role="status" className="mt-2 text-[13px] text-muted">
          {t("sampleFailed")}
        </p>
      )}
      {open && <StyleSheet chosen={chosen} full={full} mood={mood} samples={samples} player={player} onPick={pick} onClose={() => setOpen(false)} />}
    </section>
  );
}
