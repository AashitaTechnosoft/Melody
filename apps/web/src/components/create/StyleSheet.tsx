"use client";

import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Pause, Play, Search, Star, X } from "lucide-react";
import { GENRE_GROUPS, GENRES, type Genre, type Mood } from "@songmate/shared";
import type { StyleSamples } from "@/lib/api";
import { GENRE_LABEL, genreGroupLabel, moodLabel } from "@/lib/songs";
import { useT } from "@/lib/i18n";
import { Button, cx } from "@/components/ui";
import { toggleHidden, togglePin, useStylePrefs } from "./styles";
import type { SamplePlayer } from "./useSamplePlayer";

const ICON = "inline-flex size-11 shrink-0 items-center justify-center rounded-full transition-colors duration-150";

/** One style: tap the name to add it or take it off, then play, pin and hide. */
function StyleRow({ genre, on, url, mood, player, pinned, hidden, onPick }: { genre: Genre; on: boolean; url?: string; mood: Mood; player: SamplePlayer; pinned: boolean; hidden: boolean; onPick: () => void }) {
  const t = useT("createStyle");
  const label = GENRE_LABEL[genre];
  return (
    <li className={cx("flex min-h-13 items-center gap-0.5 rounded-2xl pr-1 transition-colors duration-150", pinned && "bg-accent3/[0.08]")}>
      <button
        type="button"
        aria-pressed={on}
        onClick={onPick}
        className={cx(
          "flex min-h-13 min-w-0 flex-1 items-center rounded-2xl pl-3 text-left text-base",
          on ? "font-semibold text-accent" : "font-medium",
          hidden && "opacity-45",
        )}
      >
        <span className="truncate">{label}</span>
        {on && <span className="sr-only"> {t("chosen")}</span>}
      </button>
      {url && (
        <button type="button" aria-label={t(player.playing === url ? "stopSample" : "playSample", { style: label, mood: moodLabel(mood) })} onClick={() => player.toggle(url)} className={cx(ICON, "text-accent hover:bg-fg/[0.06]")}>
          {player.playing === url ? <Pause className="size-4 fill-current" /> : <Play className="size-4 fill-current" />}
        </button>
      )}
      <button type="button" aria-pressed={pinned} aria-label={t("pin", { style: label })} title={pinned ? t("unpin") : t("pinTitle")} onClick={() => togglePin(genre)} className={cx(ICON, "hover:bg-fg/[0.06]", pinned ? "text-accent3" : "text-faint hover:text-fg")}>
        <Star className={cx("size-5", pinned && "fill-current")} />
      </button>
      <button type="button" aria-pressed={hidden} aria-label={t("hide", { style: label })} title={hidden ? t("showInSuggestions") : t("hideFromSuggestions")} onClick={() => toggleHidden(genre)} className={cx(ICON, "hover:bg-fg/[0.06]", hidden ? "text-fg" : "text-faint hover:text-fg")}>
        {hidden ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
      </button>
    </li>
  );
}

/** Every style, grouped by music type: search, pick (more than one), play, pin (shown first on Create) and hide (never suggested). */
export function StyleSheet({
  chosen,
  full,
  mood,
  samples,
  player,
  onPick,
  onClose,
}: {
  /** The styles picked, the main one first. */
  chosen: Genre[];
  /** The last pick was one too many. */
  full: boolean;
  mood: Mood;
  samples?: StyleSamples;
  player: SamplePlayer;
  onPick: (genre: Genre) => void;
  onClose: () => void;
}) {
  const t = useT("createStyle");
  const dialog = useRef<HTMLDialogElement>(null);
  const prefs = useStylePrefs();
  const [q, setQ] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const query = q.trim().toLowerCase();
  const groups = GENRE_GROUPS.map((g) => ({
    ...g,
    label: genreGroupLabel(g.id),
    genres: g.genres.filter((genre) => !query || GENRE_LABEL[genre].toLowerCase().includes(query) || genreGroupLabel(g.id).toLowerCase().includes(query)),
  })).filter((g) => g.genres.length);
  const close = () => dialog.current?.close();

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      // A tap on the dim backdrop (the dialog itself, outside its box) closes it.
      onClick={(e) => e.target === e.currentTarget && close()}
      aria-labelledby="style-sheet-title"
      className="m-auto h-dvh max-h-none w-full max-w-none overflow-hidden bg-elevated p-0 text-fg backdrop:bg-black/60 sm:h-[min(820px,90dvh)] sm:max-w-[720px] sm:rounded-[28px] sm:border sm:border-line"
    >
      <div className="flex h-full flex-col">
        <div className="space-y-3.5 border-b border-line px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3 sm:px-5 sm:pt-5">
          <div className="flex items-center justify-between gap-3">
            <h2 id="style-sheet-title" className="text-[22px] font-extrabold tracking-[-0.02em]">
              {t("allStyles")}
            </h2>
            <button type="button" aria-label={t("close")} onClick={close} className="-mr-2 grid size-11 place-items-center rounded-full text-muted hover:bg-fg/[0.06] hover:text-fg">
              <X className="size-5" />
            </button>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-faint" aria-hidden />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label={t("searchStyles")}
              placeholder={t("searchPlaceholder", { count: GENRES.length })}
              autoComplete="off"
              enterKeyHint="search"
              className="block h-12 w-full rounded-[14px] border border-line-strong bg-bg pr-4 pl-10 text-base placeholder:text-faint"
            />
          </div>
          <p className="text-[13px] text-muted">
            {t.rich("starHelp", {
              star: (
                <>
                  <Star className="inline size-3.5 -translate-y-px fill-current text-accent3" aria-hidden />
                  <span className="sr-only">{t("theStar")}</span>
                </>
              ),
              eye: (
                <>
                  <Eye className="inline size-3.5 -translate-y-px" aria-hidden />
                  <span className="sr-only">{t("theEye")}</span>
                </>
              ),
            })}
          </p>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain px-2 pt-1 pb-5 sm:px-3">
          {groups.map((g) => (
            <section key={g.id} aria-labelledby={`style-group-${g.id}`}>
              <h3 id={`style-group-${g.id}`} className="mx-3 mt-4 mb-1.5 text-[13px] font-semibold text-faint">
                {g.label}
              </h3>
              <ul className="space-y-0.5">
                {g.genres.map((genre) => (
                  <StyleRow
                    key={genre}
                    genre={genre}
                    on={chosen.includes(genre)}
                    url={samples?.[genre]?.[mood]}
                    mood={mood}
                    player={player}
                    pinned={prefs.pinned.includes(genre)}
                    hidden={prefs.hidden.includes(genre)}
                    onPick={() => onPick(genre)}
                  />
                ))}
              </ul>
            </section>
          ))}
          {!groups.length && (
            <p className="px-3 pt-8 text-center text-[15px] text-muted">
              {t("noStyle", { query: q.trim() })}
            </p>
          )}
          {player.failed && (
            <p role="status" className="px-3 pt-3 text-[13px] text-muted">
              {t("sampleFailed")}
            </p>
          )}
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-line px-4 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-5">
          <span role="status" className={cx("text-sm", full ? "font-semibold text-warning" : "text-muted")}>
            {full ? t("sheetFull", { count: chosen.length }) : t("sheetCounts", { picked: chosen.length, pinned: prefs.pinned.length, hidden: prefs.hidden.length })}
          </span>
          <Button onClick={close}>{t("done")}</Button>
        </div>
      </div>
    </dialog>
  );
}
