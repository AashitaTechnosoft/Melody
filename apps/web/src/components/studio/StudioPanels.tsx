"use client";

import { useId, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Ban, Check, EyeOff, History, Loader2, Sparkles, Trash2 } from "lucide-react";
import {
  byAge,
  DEDICATION_LIMITS,
  formatMs,
  VIDEO_RANGE_MIN_MS,
  VIDEO_TEXT_COLOR_KEYS,
  VIDEO_TEXT_COLORS,
  wordKey,
  type LyricBack,
  type LyricEffect,
  type LyricLine,
  type LyricPlace,
  type LyricSize,
  type PhotoGroup,
  type PhotoRef,
  type PhotoVideoPlan,
  type Song,
  type VideoFont,
  type VideoMotion,
  type VideoRange,
  type VideoTextColor,
  type VideoTransition,
} from "@songmate/shared";
import { mediaUrl } from "@/lib/api";
import { usePhotoRemover, VideoPhotoPicker } from "@/components/songs/VideoPhotoPicker";
import { Button, Segmented, cx } from "@/components/ui";
import { groupSections, SECTION_LABEL } from "@/lib/songs";
import { STUDIO_FONTS } from "./StudioPreview";
import { useT } from "@/lib/i18n";
import { tr } from "@/lib/words";
import type { AppKey } from "@songmate/shared";
import type { StudioSettings, StudioTurn } from "./useStudio";

/** A transition with its name and line in the language on screen (read when shown). */
const transition = (value: VideoTransition) => ({
  value,
  get label() {
    return tr("studioPanels", value);
  },
  get about() {
    return tr("studioPanels", `${value}About`);
  },
});

export const TRANSITIONS: { value: VideoTransition; label: string; about: string }[] = [transition("cut"), transition("fade"), transition("flash"), transition("slide")];

/** A colour's name ("Gold") in the language on screen. */
export const colorLabel = (c: VideoTextColor) => tr("studioLyrics", `color_${c}`);

/** A small picture of the transition: two photos meeting the way it joins them. */
function TransitionArt({ value, a, b }: { value: VideoTransition; a?: string; b?: string }) {
  const left = a ? { backgroundImage: `url(${a})` } : { background: "#5b3a3a" };
  const right = b ? { backgroundImage: `url(${b})` } : { background: "#3d5266" };
  const cover = "bg-cover bg-center";
  return (
    <span aria-hidden className="relative flex h-12 overflow-hidden rounded-lg sm:h-[52px]">
      {value === "cut" && (
        <>
          <span className={cx("flex-1", cover)} style={left} />
          <span className="w-0.5 bg-bg" />
          <span className={cx("flex-1", cover)} style={right} />
        </>
      )}
      {value === "fade" && (
        <>
          <span className={cx("absolute inset-0", cover)} style={left} />
          <span className={cx("absolute inset-0 [mask-image:linear-gradient(90deg,transparent,black)]", cover)} style={right} />
        </>
      )}
      {value === "flash" && (
        <>
          <span className={cx("flex-1", cover)} style={left} />
          <span className="w-1/3 bg-gradient-to-r from-transparent via-[#FFE3A8] to-transparent" />
          <span className={cx("flex-1", cover)} style={right} />
        </>
      )}
      {value === "slide" && (
        <>
          <span className={cx("absolute inset-0", cover)} style={left} />
          <span className={cx("absolute inset-y-0 right-0 left-[40%] shadow-[-6px_0_10px_rgba(0,0,0,.4)]", cover)} style={right} />
        </>
      )}
    </span>
  );
}

export function PanelTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-4 max-sm:hidden">
      <h2 className="text-lg font-bold">{children}</h2>
      {sub && <p className="mt-0.5 text-[13px] text-muted">{sub}</p>}
    </div>
  );
}

const Label = ({ children, id }: { children: ReactNode; id?: string }) => (
  <h3 id={id} className="mt-5 mb-2.5 text-[13px] font-semibold text-muted first:mt-0">
    {children}
  </h3>
);

/** An on/off choice with a line saying what it does. */
export function Switch({ checked, onChange, label, help }: { checked: boolean; onChange: (v: boolean) => void; label: string; help: string }) {
  const id = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-describedby={id}
      onClick={() => onChange(!checked)}
      className="flex min-h-11 w-full items-center gap-3 rounded-[12px] py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{label}</span>
        <span id={id} className="block text-xs text-muted">
          {help}
        </span>
      </span>
      <span className={cx("relative h-[26px] w-11 shrink-0 rounded-full transition-colors duration-150", checked ? "bg-accent" : "bg-line-strong")}>
        <span className={cx("absolute top-[3px] size-5 rounded-full bg-white shadow-card transition-all duration-150", checked ? "left-[21px]" : "left-[3px]")} />
      </span>
    </button>
  );
}

/** Photos: which go in the video and in what order; the one picked on the strip can move, be left out, or be taken off the song. */
export function PhotosPanel({
  song,
  chosen,
  onChoose,
  placed,
  selected,
  onMove,
  onGroup,
  returns,
  onReturns,
  onRemoved,
}: {
  song: Song;
  chosen: string[] | null;
  onChoose: (ids: string[] | null) => void;
  /** The video's photos in its order (opening, story, closing), each with its group. */
  placed: StudioTurn[];
  /** The photo picked on the strip, by id. */
  selected: string | null;
  /** Moves the photo at one place among `placed` to another, or leaves it out (null). */
  onMove: (from: number, to: number | null) => void;
  onGroup: (id: string, group: PhotoGroup) => void;
  returns: number;
  onReturns: (returns: number) => void;
  /** A photo was taken off the song: nothing is picked any more. */
  onRemoved: () => void;
}) {
  const w = useT("studioPanels");
  const remover = usePhotoRemover(song, chosen, onChoose);
  const photos = placed.map((t) => t.photo);
  const found = placed.findIndex((t) => t.photo.id === selected);
  const sel = found >= 0 ? found : null;
  const remove = (id: string) => void remover.remove(id).then(onRemoved);
  // Oldest first within each group: the opening ones first and the closing ones last, as they are.
  const byGroup = (["opening", "story", "closing"] as const).flatMap((g) => byAge(placed.filter((t) => t.group === g).map((t) => t.photo)));
  const aged = byGroup.every((p, i) => p.id === photos[i]?.id);
  const opens = placed.some((t) => t.group === "opening");
  const storyCount = placed.filter((t) => t.group === "story").length;
  return (
    <div>
      <PanelTitle sub={photos.length ? w("photosSub") : undefined}>{w("photos")}</PanelTitle>
      {photos.length > 1 && !aged && photos.some((p) => p.takenAt) && (
        <div className="mb-5 flex items-center justify-between gap-3 rounded-[14px] bg-fg/[0.05] p-3">
          <p className="text-[13px] text-muted">{w("orderChanged")}</p>
          <Button size="sm" variant="secondary" className="shrink-0" onClick={() => onChoose(byGroup.map((p) => p.id))}>
            <History className="size-4" aria-hidden /> {w("oldestFirst")}
          </Button>
        </div>
      )}
      {sel !== null && (
        <div className="mb-5 rounded-[14px] bg-fg/[0.05] p-3">
          <p className="text-sm font-semibold">
            {w("photoOf", { n: sel + 1, count: photos.length })}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={sel === 0} onClick={() => onMove(sel, sel - 1)}>
              <ArrowLeft className="size-4" aria-hidden /> {w("earlier")}
            </Button>
            <Button size="sm" variant="secondary" disabled={sel === photos.length - 1} onClick={() => onMove(sel, sel + 1)}>
              {w("later")} <ArrowRight className="size-4" aria-hidden />
            </Button>
            <Button size="sm" variant="ghost" disabled={photos.length <= 1} onClick={() => onMove(sel, null)}>
              <EyeOff className="size-4" aria-hidden /> {w("leaveOut")}
            </Button>
            <Button size="sm" variant="ghost" disabled={!!remover.busy} onClick={() => remove(photos[sel].id)} className="text-warning">
              {remover.busy === photos[sel].id ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Trash2 className="size-4" aria-hidden />} {w("removeFromSong")}
            </Button>
          </div>
          {photos.length > 1 && (
            <>
              <p className="mt-4 mb-1.5 text-[13px] font-semibold">{w("wherePlays")}</p>
              <Segmented<PhotoGroup>
                label={w("whereThisPlays")}
                value={placed[sel].group}
                onChange={(g) => onGroup(placed[sel].photo.id, g)}
                options={[
                  { value: "opening", label: w("opening") },
                  { value: "story", label: w("story") },
                  { value: "closing", label: w("closing") },
                ]}
              />
              <p className="mt-1.5 text-xs text-muted">{w("groupHelp")}</p>
            </>
          )}
        </div>
      )}
      {opens && (
        <div className="mb-5">
          <p className="mb-1.5 text-[13px] font-semibold">{w("comesBack")}</p>
          <Segmented<number>
            label={w("comesBackLabel")}
            value={storyCount >= 2 ? returns : 0}
            onChange={onReturns}
            options={[
              { value: 0, label: w("no") },
              { value: 1, label: w("once") },
              { value: 2, label: w("twice") },
            ]}
          />
          {storyCount < 2 && <p className="mt-1.5 text-xs text-muted">{w("needsTwo")}</p>}
        </div>
      )}
      <VideoPhotoPicker song={song} chosen={chosen} onChoose={onChoose} remover={remover} />
    </div>
  );
}

/**
 * Effects: how photos give way to each other (all at once, or the gap picked on the strip), how they move,
 * and the touch-up.
 */
export function EffectsPanel({
  settings,
  set,
  photos,
  gap,
  gapValue,
  onGap,
  onAll,
}: {
  settings: StudioSettings;
  set: (p: Partial<StudioSettings>) => void;
  photos: PhotoRef[];
  /** The gap picked on the strip (after photo `gap`), or null for every gap. */
  gap: number | null;
  gapValue: VideoTransition;
  onGap: (t: VideoTransition) => void;
  onAll: () => void;
}) {
  const many = photos.length > 1;
  const one = gap !== null && gap < photos.length - 1;
  const value = one ? gapValue : settings.transition;
  const a = one ? photos[gap] : photos[0];
  const b = one ? photos[gap + 1] : photos[1];
  const labelId = useId();
  const w = useT("studioPanels");
  return (
    <div>
      <PanelTitle>{w("effects")}</PanelTitle>
      {many && (
        <>
          <Label id={labelId}>{one ? w("betweenTwo", { a: gap + 1, b: gap + 2 }) : w("betweenPhotos")}</Label>
          <div role="radiogroup" aria-labelledby={labelId} className="grid grid-cols-4 gap-2 sm:grid-cols-2 sm:gap-2.5">
            {TRANSITIONS.map((t) => {
              const on = value === t.value;
              return (
                <button
                  key={t.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => (one ? onGap(t.value) : set({ transition: t.value, gaps: {} }))}
                  className={cx(
                    "rounded-[14px] p-1.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:p-2",
                    on ? "bg-accent/10 shadow-[inset_0_0_0_2px_var(--color-accent)]" : "bg-fg/[0.05] hover:bg-fg/[0.08]",
                  )}
                >
                  <TransitionArt value={t.value} a={a && mediaUrl(a.url)} b={b && mediaUrl(b.url)} />
                  <span className="mt-1.5 block text-center text-xs font-semibold sm:mt-2 sm:text-left sm:text-sm">{t.label}</span>
                  <span className="block text-xs text-muted max-sm:hidden">{t.about}</span>
                </button>
              );
            })}
          </div>
          {one ? (
            <Button variant="ghost" size="sm" className="mt-2 -ml-3" onClick={onAll}>
              {w("useBetweenAll", { name: TRANSITIONS.find((t) => t.value === value)?.label.toLowerCase() ?? "" })}
            </Button>
          ) : (
            <p className="mt-2 text-xs text-muted">{w("oneGapHint")}</p>
          )}
        </>
      )}

      <Label>{photos.length === 1 ? w("howPhotoMoves") : w("howPhotosMove")}</Label>
      <Segmented<VideoMotion>
        label={w("howPhotosMove")}
        value={settings.motion}
        onChange={(motion) => set({ motion })}
        options={[
          { value: "zoom", label: w("zoom") },
          { value: "pan", label: w("pan") },
          { value: "still", label: w("still") },
          { value: "animate", label: w("aiVideo") },
        ]}
      />
      {settings.motion === "animate" && (
        <p className="mt-2 text-xs text-muted">{w("aiVideoHelp")}</p>
      )}

      <div className="mt-4">
        <Switch checked={settings.touchUp} onChange={(touchUp) => set({ touchUp })} label={w("touchUp")} help={w("touchUpHelp")} />
      </div>
    </div>
  );
}

const EFFECTS: { value: LyricEffect; label: AppKey<"studioLyrics">; about: AppKey<"studioLyrics"> }[] = [
  { value: "colour", label: "effectColour", about: "effectColourAbout" },
  { value: "pop", label: "effectPop", about: "effectPopAbout" },
  { value: "reveal", label: "effectReveal", about: "effectRevealAbout" },
  { value: "line", label: "effectLine", about: "effectLineAbout" },
];

/** A small picture of the effect: the sample's words, the first ones sung. */
function EffectArt({ effect, words, color, font }: { effect: LyricEffect; words: string[]; color: VideoTextColor; font: VideoFont }) {
  const tone = VIDEO_TEXT_COLORS[color].top;
  const sung = effect === "line" ? words.length : Math.min(2, words.length);
  return (
    <span aria-hidden className={cx("flex h-9 items-center justify-center overflow-hidden rounded-lg bg-black/70 px-2 text-[13px] font-bold whitespace-nowrap", effect === "pop" ? "gap-2" : "gap-1")} style={{ fontFamily: STUDIO_FONTS[font].family }}>
      {words.map((w, k) => (
        <span
          key={k}
          className={cx(effect === "pop" && k === sung - 1 && "inline-block scale-[1.25] px-0.5")}
          style={{ color: k < sung ? tone : color === "white" ? "rgba(255,255,255,.55)" : "#fff", opacity: effect === "reveal" && k >= sung ? 0 : undefined }}
        >
          {w}
        </span>
      ))}
    </span>
  );
}

/** A row of colour dots to pick from; `none` adds a dot for no colour. */
function ColorDots({
  value,
  onChange,
  colors,
  label,
  disabled,
  none,
}: {
  value: VideoTextColor | null;
  onChange: (c: VideoTextColor | null) => void;
  colors: VideoTextColor[];
  label: string;
  disabled?: boolean;
  none?: string;
}) {
  const dot = "grid size-11 place-items-center rounded-full ring-offset-2 ring-offset-bg transition-shadow duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {none && (
        <button type="button" role="radio" aria-checked={value === null} aria-label={none} title={none} tabIndex={disabled ? -1 : undefined} onClick={() => onChange(null)} className={cx(dot, "bg-fg/[0.06] text-muted", value === null ? "ring-2 ring-fg" : "ring-1 ring-line")}>
          <Ban className="size-4" aria-hidden />
        </button>
      )}
      {colors.map((c) => {
        const tone = VIDEO_TEXT_COLORS[c];
        return (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={value === c}
            aria-label={colorLabel(c)}
            title={colorLabel(c)}
            tabIndex={disabled ? -1 : undefined}
            onClick={() => onChange(c)}
            className={cx(dot, value === c ? "ring-2 ring-fg" : "ring-1 ring-line")}
            style={{ background: `linear-gradient(${tone.top}, ${tone.bottom})` }}
          />
        );
      })}
    </div>
  );
}

/** A word as compared for "every time it comes": its letters, any case. */
const bare = (w: string) => w.normalize("NFC").toLocaleLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");

const MARK_COLORS = VIDEO_TEXT_COLOR_KEYS.filter((c) => c !== "white");

/**
 * The song's lyrics by part: tap a part's name to make it stand out, tap a word to give it its own
 * colour (this once, or every time it comes). Parts outside the video are dimmed.
 */
function LyricMarks({ settings, set, song, window: win }: { settings: StudioSettings; set: (p: Partial<StudioSettings>) => void; song: Song; window: VideoRange | null }) {
  const w = useT("studioLyrics");
  const [picked, setPicked] = useState<{ lineId: string; k: number } | null>(null);
  const [everywhere, setEverywhere] = useState(false);
  const groups = useMemo(() => groupSections(song.lines.filter((l) => l.text.trim())), [song.lines]);
  const wordsOf = (l: LyricLine) => l.text.trim().split(/\s+/);
  const standOut = new Set(settings.standOut);
  const marks = settings.wordColors;
  const pickedLine = picked && song.lines.find((l) => l.id === picked.lineId);
  const pickedWord = pickedLine ? (wordsOf(pickedLine)[picked.k] ?? "") : "";
  // Every place the picked word comes, by its letters.
  const same = useMemo(() => {
    const b = bare(pickedWord);
    if (!b) return [];
    return song.lines.flatMap((l) => wordsOf(l).flatMap((w, k) => (bare(w) === b ? [wordKey(l.id, k)] : [])));
  }, [pickedWord, song.lines]);
  const colorWord = (c: VideoTextColor | null) => {
    if (!picked) return;
    const keys = everywhere && same.length > 1 ? same : [wordKey(picked.lineId, picked.k)];
    const next = { ...marks };
    for (const key of keys) {
      if (c) next[key] = c;
      else delete next[key];
    }
    set({ wordColors: next });
  };
  const toggleGroup = (ids: string[], on: boolean) => set({ standOut: on ? [...new Set([...settings.standOut, ...ids])] : settings.standOut.filter((id) => !ids.includes(id)) });
  const counts: Partial<Record<string, number>> = {};
  const marked = Object.keys(marks).length;

  return (
    <div className="mt-6 border-t border-line pt-5">
      <h3 className="text-sm font-semibold">{w("highlight")}</h3>
      <p className="mt-0.5 text-xs text-muted">{w("highlightHelp")}</p>

      {settings.standOut.length > 0 && (
        <>
          <Label>{w("standOutColour")}</Label>
          <ColorDots label={w("standOutColour")} value={settings.standOutColor} onChange={(c) => c && set({ standOutColor: c })} colors={VIDEO_TEXT_COLOR_KEYS} />
        </>
      )}

      <div className="mt-4 space-y-4">
        {groups.map((g) => {
          const ids = g.items.map((x) => x.line.id);
          const on = ids.every((id) => standOut.has(id));
          const n = (counts[g.section] = (counts[g.section] ?? 0) + 1);
          const name = g.section === "verse" ? w("verseN", { section: SECTION_LABEL.verse, n }) : SECTION_LABEL[g.section];
          const inVideo = !win || g.items.some(({ line }) => line.endMs > win.startMs && line.startMs < win.endMs);
          return (
            <section key={ids[0]} aria-label={name} className={cx("rounded-[14px] p-2.5 transition-colors duration-150", on ? "bg-accent/10 shadow-[inset_0_0_0_1.5px_var(--color-accent)]" : "bg-fg/[0.04]", !inVideo && !(picked && ids.includes(picked.lineId)) && "opacity-55")}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => toggleGroup(ids, !on)}
                className="flex min-h-9 w-full items-center gap-2 rounded-[10px] px-1 text-left text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Sparkles className={cx("size-4 shrink-0", on ? "text-accent" : "text-muted")} aria-hidden />
                <span className="flex-1">{name}</span>
                <span className={cx("text-xs font-normal", on ? "text-accent" : "text-muted")}>{on ? w("standsOut") : inVideo ? w("makeStandOut") : w("notInVideo")}</span>
              </button>
              <div className="mt-1 space-y-1">
                {g.items.map(({ line }) => (
                  <div key={line.id}>
                    <p className="text-[15px] leading-relaxed">
                      {wordsOf(line).map((word, k) => {
                        const key = wordKey(line.id, k);
                        const mark = marks[key];
                        const isPicked = picked?.lineId === line.id && picked.k === k;
                        return (
                          <span key={k}>
                            <button
                              type="button"
                              aria-pressed={isPicked}
                              aria-label={mark ? w("wordWithColour", { word, colour: colorLabel(mark) }) : word}
                              onClick={() => setPicked(isPicked ? null : { lineId: line.id, k })}
                              className={cx(
                                "rounded-md px-0.5 py-0.5 transition-colors duration-150 hover:bg-fg/[0.08] focus-visible:outline-2 focus-visible:outline-accent",
                                isPicked && "bg-fg/[0.12] ring-1 ring-fg",
                                mark && "font-semibold",
                              )}
                              style={mark ? { color: VIDEO_TEXT_COLORS[mark].bottom } : undefined}
                            >
                              {word}
                            </button>{" "}
                          </span>
                        );
                      })}
                    </p>
                    {picked?.lineId === line.id && (
                      <div className="my-2 rounded-[12px] bg-bg/70 p-2.5">
                        <p className="mb-2 text-xs text-muted">
                          {w.rich("colourFor", { word: <span className="font-semibold text-fg">“{pickedWord}”</span> })}
                        </p>
                        <ColorDots label={w("colourFor", { word: pickedWord })} value={marks[wordKey(picked.lineId, picked.k)] ?? null} onChange={colorWord} colors={MARK_COLORS} none={w("noOwnColour")} />
                        {same.length > 1 && (
                          <button
                            type="button"
                            aria-pressed={everywhere}
                            onClick={() => setEverywhere(!everywhere)}
                            className="mt-2 flex min-h-9 items-center gap-2 text-xs text-muted focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            <span className={cx("grid size-4 place-items-center rounded border", everywhere ? "border-accent bg-accent text-white" : "border-line-strong")}>{everywhere && <Check className="size-3" aria-hidden />}</span>
                            {w("everyTime", { count: same.length })}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>

      {(marked > 0 || settings.standOut.length > 0) && (
        <div className="mt-3 flex flex-wrap gap-1">
          {marked > 0 && (
            <Button variant="ghost" size="sm" className="-ml-3" onClick={() => set({ wordColors: {} })}>
              {w("clearColours", { count: marked })}
            </Button>
          )}
          {settings.standOut.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => set({ standOut: [] })}>
              {w("noStandOut")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** Lyrics: on or off, their face, how and in what colour words light up as they are sung, size, place, and parts and words picked out. */
export function LyricsPanel({
  settings,
  set,
  sung,
  sample,
  song,
  window: win,
}: {
  settings: StudioSettings;
  set: (p: Partial<StudioSettings>) => void;
  sung: boolean;
  sample: string;
  song: Song;
  /** The part of the song the video plays, in song time; null: not known yet. */
  window: VideoRange | null;
}) {
  const fontId = useId();
  const effectId = useId();
  const w = useT("studioLyrics");
  if (!sung) {
    return (
      <div>
        <PanelTitle>{w("lyrics")}</PanelTitle>
        <p className="text-sm text-muted">{w("noSungWords")}</p>
      </div>
    );
  }
  const off = !settings.lyrics;
  const sampleWords = sample.split(/\s+/).slice(0, 3);
  return (
    <div>
      <PanelTitle>{w("lyrics")}</PanelTitle>
      <Switch checked={settings.lyrics} onChange={(lyrics) => set({ lyrics })} label={w("onScreen")} help={w("onScreenHelp")} />
      <div className={cx("transition-opacity duration-150", off && "pointer-events-none opacity-40")} aria-disabled={off} inert={off}>
        <Label id={fontId}>{w("font")}</Label>
        <div role="radiogroup" aria-labelledby={fontId} className="grid grid-cols-2 gap-2">
          {(Object.keys(STUDIO_FONTS) as VideoFont[]).map((f) => {
            const on = settings.font === f;
            return (
              <button
                key={f}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => set({ font: f })}
                className={cx(
                  "min-h-[72px] rounded-[14px] px-3 py-2.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                  on ? "bg-accent/10 shadow-[inset_0_0_0_2px_var(--color-accent)]" : "bg-fg/[0.05] hover:bg-fg/[0.08]",
                )}
              >
                <span className="block truncate text-[17px] font-semibold" style={{ fontFamily: STUDIO_FONTS[f].family }}>
                  {sample}
                </span>
                <span className="mt-0.5 block text-xs text-muted">
                  {STUDIO_FONTS[f].label} · {STUDIO_FONTS[f].about}
                </span>
              </button>
            );
          })}
        </div>

        <Label id={effectId}>{w("lightUp")}</Label>
        <div role="radiogroup" aria-labelledby={effectId} className="grid grid-cols-2 gap-2">
          {EFFECTS.map((e) => {
            const on = settings.lyricEffect === e.value;
            return (
              <button
                key={e.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => set({ lyricEffect: e.value })}
                className={cx(
                  "rounded-[14px] p-2 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                  on ? "bg-accent/10 shadow-[inset_0_0_0_2px_var(--color-accent)]" : "bg-fg/[0.05] hover:bg-fg/[0.08]",
                )}
              >
                <EffectArt effect={e.value} words={sampleWords} color={settings.textColor} font={settings.font} />
                <span className="mt-1.5 block text-sm font-semibold">{w(e.label)}</span>
                <span className="block text-xs text-muted">{w(e.about)}</span>
              </button>
            );
          })}
        </div>

        <Label>{w("sungColour")}</Label>
        <ColorDots label={w("sungColour")} value={settings.textColor} onChange={(c) => c && set({ textColor: c })} colors={VIDEO_TEXT_COLOR_KEYS} />
        <p className="mt-2 text-xs text-muted">
          {w(settings.lyricEffect === "reveal" ? "colourReveal" : settings.lyricEffect === "line" ? "colourLine" : "colourRest", { colour: colorLabel(settings.textColor) })}
        </p>

        <Label>{w("size")}</Label>
        <Segmented<LyricSize>
          label={w("sizeLabel")}
          value={settings.lyricSize}
          onChange={(lyricSize) => set({ lyricSize })}
          options={[
            { value: "small", label: w("small") },
            { value: "medium", label: w("medium") },
            { value: "large", label: w("large") },
          ]}
        />

        <Label>{w("place")}</Label>
        <Segmented<LyricPlace>
          label={w("placeLabel")}
          value={settings.lyricPlace}
          onChange={(lyricPlace) => set({ lyricPlace })}
          options={[
            { value: "bottom", label: w("bottom") },
            { value: "middle", label: w("middle") },
            { value: "top", label: w("top") },
          ]}
        />

        <Label>{w("behind")}</Label>
        <Segmented<LyricBack>
          label={w("behind")}
          value={settings.lyricBack}
          onChange={(lyricBack) => set({ lyricBack })}
          options={[
            { value: "band", label: w("darkBand") },
            { value: "shadow", label: w("shadowOnly") },
          ]}
        />

        <LyricMarks settings={settings} set={set} song={song} window={win} />
      </div>
    </div>
  );
}

const INPUT = "w-full rounded-[14px] bg-fg/[0.06] px-4 py-3 text-[15px] text-fg placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent";

/** Dedicate: who it is for, who from, and a short message, at the top of the whole video. */
export function DedicatePanel({ settings, set }: { settings: StudioSettings; set: (p: Partial<StudioSettings>) => void }) {
  const d = settings.dedication;
  const patch = (p: Partial<StudioSettings["dedication"]>) => set({ dedication: { ...d, ...p } });
  const w = useT("studioLyrics");
  return (
    <div>
      <PanelTitle sub={w("dedicateSub")}>{w("dedicate")}</PanelTitle>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-semibold text-muted">{w("forLabel")}</span>
          <input className={INPUT} value={d.to} maxLength={DEDICATION_LIMITS.name} onChange={(e) => patch({ to: e.target.value })} placeholder={w("forPlaceholder")} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-semibold text-muted">{w("fromLabel")}</span>
          <input className={INPUT} value={d.from} maxLength={DEDICATION_LIMITS.name} onChange={(e) => patch({ from: e.target.value })} placeholder={w("yourName")} />
        </label>
      </div>
      <label className="mt-3 block">
        <span className="mb-1.5 flex justify-between text-[13px] font-semibold text-muted">
          {w("message")} <span className="font-normal tabular-nums">{d.message.length}/{DEDICATION_LIMITS.message}</span>
        </span>
        <textarea className={cx(INPUT, "resize-none")} rows={2} value={d.message} maxLength={DEDICATION_LIMITS.message} onChange={(e) => patch({ message: e.target.value })} placeholder={w("messagePlaceholder")} />
      </label>
    </div>
  );
}

/** Length: about 30 seconds from the chorus, the whole song, or a part the person picks. */
export function LengthPanel({
  settings,
  set,
  song,
  withMusic,
  plan,
}: {
  settings: StudioSettings;
  set: (p: Partial<StudioSettings>) => void;
  song: Song;
  withMusic: boolean;
  plan: PhotoVideoPlan | null;
}) {
  const id = useId();
  const w = useT("studioPanels");
  if (!withMusic) {
    return (
      <div>
        <PanelTitle>{w("length")}</PanelTitle>
        <p className="text-sm text-muted">{w("noMusicLength")}</p>
      </div>
    );
  }
  const range = settings.range;
  const options = [
    { value: "clip" as const, label: w("clip"), about: w("clipAbout") },
    { value: "full" as const, label: w("whole"), about: song.durationMs > 0 ? w("wholeAbout", { length: formatMs(song.durationMs) }) : w("wholeAboutPlain") },
    {
      value: "custom" as const,
      label: w("custom"),
      about: range ? w("customAbout", { from: formatMs(range.startMs), to: formatMs(range.endMs) }) : w("customAboutPlain"),
    },
  ];
  const pick = (value: StudioSettings["length"]) => {
    if (value !== "custom" || range) return set({ length: value });
    // Start from what is showing now: the clip's part, or the first 30 seconds.
    const from = plan?.withMusic ? plan.startMs : 0;
    const to = plan?.withMusic ? plan.startMs + plan.durationMs : 30_000;
    set({ length: "custom", range: fit({ startMs: from, endMs: to }, song.durationMs) });
  };
  return (
    <div>
      <PanelTitle>{w("length")}</PanelTitle>
      <div role="radiogroup" aria-labelledby={id} className="grid gap-2">
        <span id={id} className="sr-only">
          {w("length")}
        </span>
        {options.map((o) => {
          const on = settings.length === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => pick(o.value)}
              className={cx(
                "min-h-16 rounded-[14px] px-4 py-3 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                on ? "bg-accent/10 shadow-[inset_0_0_0_2px_var(--color-accent)]" : "bg-fg/[0.05] hover:bg-fg/[0.08]",
              )}
            >
              <span className="block text-[15px] font-semibold">{o.label}</span>
              <span className="block text-[13px] text-muted">{o.about}</span>
            </button>
          );
        })}
      </div>
      {settings.length === "custom" && range && song.durationMs > 0 && (
        <RangePicker song={song} range={range} onChange={(r) => set({ range: fit(r, song.durationMs) })} />
      )}
    </div>
  );
}

/** Keeps a part inside the song and at least VIDEO_RANGE_MIN_MS long (a shorter song: all of it). */
function fit(r: VideoRange, songMs: number): VideoRange {
  const least = Math.min(VIDEO_RANGE_MIN_MS, songMs);
  const startMs = Math.max(0, Math.min(r.startMs, songMs - least));
  return { startMs, endMs: Math.max(startMs + least, Math.min(r.endMs, songMs)) };
}

const STEP_MS = 500;
/** A part that starts on a sung part starts this much before its first line, so it doesn't start mid-breath. */
const LEAD_MS = 500;
const THUMB =
  "[&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:size-6 [&::-webkit-slider-thumb]:cursor-grab [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-[3px] [&::-webkit-slider-thumb]:border-accent [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-md " +
  "[&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:size-5 [&::-moz-range-thumb]:cursor-grab [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-[3px] [&::-moz-range-thumb]:border-accent [&::-moz-range-thumb]:bg-white";

/**
 * The custom part: the song as a bar with its sung parts, two handles for where the video starts and ends,
 * and the song's parts as quick starts (keeping the length picked).
 */
function RangePicker({ song, range, onChange }: { song: Song; range: VideoRange; onChange: (r: VideoRange) => void }) {
  const total = song.durationMs;
  const w = useT("studioPanels");
  const wl = useT("studioLyrics");
  const parts = useMemo(() => {
    const groups = groupSections(song.lines.filter((l) => l.text.trim()));
    let verse = 0;
    return groups.map((g) => {
      const first = g.items[0].line;
      const last = g.items.at(-1)!.line;
      const n = g.section === "verse" ? ++verse : 0;
      return { section: g.section, label: n ? wl("verseN", { section: SECTION_LABEL.verse, n }) : SECTION_LABEL[g.section], startMs: first.startMs, endMs: last.endMs };
    });
  }, [song.lines, wl]);
  const pct = (ms: number) => `${(ms / total) * 100}%`;
  const long = range.endMs - range.startMs;
  const startOn = (ms: number) => {
    const startMs = Math.max(0, ms - LEAD_MS);
    onChange({ startMs, endMs: startMs + long });
  };
  const slider = "pointer-events-none absolute inset-x-0 top-0 h-10 w-full appearance-none bg-transparent focus-visible:outline-none " + THUMB;

  return (
    <div className="mt-4 rounded-[14px] bg-fg/[0.05] p-4">
      <div className="flex items-baseline justify-between text-[13px]">
        <span className="font-semibold">
          {formatMs(range.startMs)} – {formatMs(range.endMs)}
        </span>
        <span className="text-muted tabular-nums">{w("longFor", { length: formatMs(long) })}</span>
      </div>
      <div className="relative mt-2 h-10">
        {/* The song, its sung parts, and the part picked. */}
        <div aria-hidden className="absolute inset-x-0 top-1/2 h-3 -translate-y-1/2 overflow-hidden rounded-full bg-fg/[0.08]">
          {parts.map((p, i) => (
            <span
              key={i}
              className={cx("absolute inset-y-0", p.section === "chorus" ? "bg-fg/25" : "bg-fg/[0.14]")}
              style={{ left: pct(p.startMs), width: pct(Math.max(0, p.endMs - p.startMs)) }}
            />
          ))}
          <span className="absolute inset-y-0 bg-accent/70" style={{ left: pct(range.startMs), width: pct(long) }} />
        </div>
        <input
          type="range"
          aria-label={w("startsAt")}
          aria-valuetext={formatMs(range.startMs)}
          min={0}
          max={total}
          step={STEP_MS}
          value={range.startMs}
          onChange={(e) => onChange({ startMs: Math.min(Number(e.target.value), range.endMs - VIDEO_RANGE_MIN_MS), endMs: range.endMs })}
          className={slider}
        />
        <input
          type="range"
          aria-label={w("endsAt")}
          aria-valuetext={formatMs(range.endMs)}
          min={0}
          max={total}
          step={STEP_MS}
          value={range.endMs}
          onChange={(e) => onChange({ startMs: range.startMs, endMs: Math.max(Number(e.target.value), range.startMs + VIDEO_RANGE_MIN_MS) })}
          className={slider}
        />
      </div>
      <div className="flex justify-between text-[12px] text-muted tabular-nums">
        <span>0:00</span>
        <span>{formatMs(total)}</span>
      </div>
      {parts.length > 1 && (
        <div className="mt-3">
          <p className="mb-1.5 text-[13px] font-semibold text-muted">{w("startAt")}</p>
          <div className="flex flex-wrap gap-1.5">
            {parts.map((p, i) => {
              const on = Math.abs(range.startMs - Math.max(0, p.startMs - LEAD_MS)) < STEP_MS;
              return (
                <button
                  key={i}
                  type="button"
                  aria-pressed={on}
                  onClick={() => startOn(p.startMs)}
                  className={cx(
                    "min-h-9 rounded-full px-3 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                    on ? "bg-accent text-white" : "bg-fg/[0.07] hover:bg-fg/[0.12]",
                  )}
                >
                  {p.label} <span className={cx("tabular-nums", on ? "text-white/80" : "text-muted")}>{formatMs(p.startMs)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
