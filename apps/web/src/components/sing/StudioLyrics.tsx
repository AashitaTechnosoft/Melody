"use client";

import { useEffect, useMemo, useRef } from "react";
import { Repeat, Timer } from "lucide-react";
import { isUserLine, wordProgress, wordTimings, type LyricLine, type SingChoice, type Song } from "@songmate/shared";
import { isCatalog } from "@/lib/songs";
import { c, partColor, tint } from "@/lib/theme";
import { cx } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { isTimed } from "./key";
import { useFrame, type Clock } from "./clock";
import { TypedLine, type Heard } from "./TypedLine";

/** Keys of the part names in "commonUi". */
const PART_KEY = { male: "partMale", female: "partFemale", both: "partBoth" } as const;

/** A wait this long before a line gets the three lead-in dots. */
const LEAD_GAP_MS = 4000;
/** A wait longer than this is an instrumental break, with a bar counting down to the next line. */
const BREAK_GAP_MS = 8000;

/** One lead-in dot per beat, kept between about half a second and a second. */
function dotMs(bpm: number) {
  let ms = bpm > 0 ? 60000 / bpm : 750;
  while (ms < 450) ms *= 2;
  while (ms > 1200) ms /= 2;
  return ms;
}

/** Three dots that go one per beat; the last goes on the first word. */
function LeadDots({ clock, startMs, beatMs, color }: { clock: Clock; startMs: number; beatMs: number; color: string }) {
  const tr = useT("singStudio");
  const refs = useRef<(HTMLSpanElement | null)[]>([]);
  useFrame(clock, (t) => refs.current.forEach((el, i) => el?.toggleAttribute("data-gone", t >= startMs - (2 - i) * beatMs)));
  return (
    <span role="img" aria-label={tr("getReady")} className="flex items-center gap-1.5 py-1">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          className="size-2.5 rounded-full transition-[opacity,scale] duration-150 data-[gone]:scale-50 data-[gone]:opacity-0"
          style={{ background: color }}
        />
      ))}
    </span>
  );
}

/** "Instrumental" and a bar that runs down to the next line. */
function BreakBar({ clock, fromMs, toMs }: { clock: Clock; fromMs: number; toMs: number }) {
  const t = useT("singStudio");
  const bar = useRef<HTMLDivElement | null>(null);
  useFrame(clock, (t) => {
    if (bar.current) bar.current.style.transform = `scaleX(${Math.max(0, Math.min(1, (toMs - t) / Math.max(1, toMs - fromMs)))})`;
  });
  return (
    <div data-break className="px-3 py-3">
      <p className="text-sm font-medium text-muted">♪ {t("instrumental")}</p>
      <div className="mt-2 h-1 overflow-hidden rounded-full bg-fg/10">
        <div ref={bar} className="h-full origin-left rounded-full bg-accent" />
      </div>
    </div>
  );
}

/**
 * The lyrics, karaoke style: the line to sing is large and fills word by word in time, the previous
 * line fades above it, the next ones wait below. Tap a line to jump to it. With `onFix`, the line being sung
 * and the one before it have a small button to fix when they start (LineFixBar).
 */
export function StudioLyrics({
  song,
  choice,
  pos,
  clock,
  activeIdx,
  countdown,
  from = 0,
  loopLineId,
  onSeek,
  fixLineId = null,
  onFix,
  heard,
  className,
}: {
  song: Song;
  choice: SingChoice;
  /** Lyric time, updated a few times a second: enough to pick the lines. */
  pos: number;
  /** Lyric time, exact at every frame: for the word fill, the dots and the break bar. */
  clock: Clock;
  /** The line being sung, or the one to get ready for. */
  activeIdx: number;
  /** Seconds until the active line starts, when it has not yet. */
  countdown: number | null;
  /** Where the song starts this time: the wait for the first line counts from here. */
  from?: number;
  loopLineId: string | null;
  onSeek: (line: LyricLine) => void;
  /** The line whose timing is being fixed. */
  fixLineId?: string | null;
  /** Missing when lines can't be fixed (no recording to time them against). */
  onFix?: (line: LyricLine) => void;
  /** What the mic heard, while it is on: the user's lines then light up the word being sung and mark the ones missed. */
  heard?: { current: Heard };
  className?: string;
}) {
  const t = useT("singStudio");
  const tc = useT("commonUi");
  const tl = useT("practiceLib");
  const boxRef = useRef<HTMLDivElement | null>(null);
  const words = useMemo(() => song.lines.map((l) => (isTimed(l) ? wordTimings(l) : [])), [song.lines]);
  const timed = song.lines.some(isTimed);
  const catalog = isCatalog(song);

  // The wait before the active line: from the end of the lines before it.
  const activeLine = timed && activeIdx >= 0 ? song.lines[activeIdx] : null;
  let gapFrom = from;
  for (const l of song.lines.slice(0, Math.max(0, activeIdx))) if (isTimed(l)) gapFrom = Math.max(gapFrom, l.endMs);
  const waiting = activeLine != null && isTimed(activeLine) && pos < activeLine.startMs;
  const gap = waiting ? activeLine.startMs - gapFrom : 0;
  const lead = gap >= LEAD_GAP_MS;
  const inBreak = gap > BREAK_GAP_MS;

  // The active line near the top, the previous one above it as far as there is room, and the next one in view.
  useEffect(() => {
    const box = boxRef.current;
    const el = box?.querySelector<HTMLElement>(`[data-line="${activeIdx}"]`);
    if (!box || !el) return;
    const pad = box.clientHeight < 200 ? 8 : 20;
    const top = box.querySelector<HTMLElement>("[data-break]") ?? el;
    const prev = box.querySelector<HTMLElement>(`[data-line="${activeIdx - 1}"]`);
    const next = box.querySelector<HTMLElement>(`[data-line="${activeIdx + 1}"]`);
    const last = next ?? el;
    const spare = box.clientHeight - (last.offsetTop + last.offsetHeight - top.offsetTop) - pad;
    const above = prev ? Math.max(pad, Math.min(spare, top.offsetTop - prev.offsetTop + 4)) : pad;
    box.scrollTo({ top: Math.max(0, top.offsetTop - above), behavior: "smooth" });
  }, [activeIdx, inBreak]);

  // A long line can be taller than the box on a short phone: follow the word being sung down it.
  const wordIdx = activeIdx >= 0 && words[activeIdx]?.length ? wordProgress(words[activeIdx], pos).index : -1;
  useEffect(() => {
    const box = boxRef.current;
    const word = wordIdx > 0 ? box?.querySelector<HTMLElement>('[aria-current] [data-word="now"]') : null;
    if (!box || !word) return;
    const below = word.getBoundingClientRect().bottom + 12 - box.getBoundingClientRect().bottom;
    if (below > 0) box.scrollBy({ top: below, behavior: "smooth" });
  }, [activeIdx, wordIdx]);

  if (!song.lines.length)
    return <div className={cx("grid place-items-center px-6 text-center text-muted", className)}>{t("noLyrics")}</div>;

  return (
    <div ref={boxRef} tabIndex={timed ? undefined : 0} className={cx("scrollbar-none relative overflow-y-auto px-3 py-6 sm:px-5", className)}>
      {!timed && <p className="px-3 pb-3 text-sm text-muted">{t("noTiming")}</p>}
      {song.lines.map((l, i) => {
        const section = i === 0 || song.lines[i - 1].section !== l.section ? tl(l.section) : null;
        const mine = isUserLine(l.part, choice);
        const active = timed && i === activeIdx;
        const next = timed && i === activeIdx + 1;
        const away = i - activeIdx;
        const singing = active && pos >= l.startMs;
        const dots = active && lead && waiting;
        const tag = dots ? null : active ? (singing ? t("now") : countdown != null ? t("inSeconds", { count: countdown }) : t("getReady")) : next ? t("next") : null;
        // Duets: each singer in their colour; the user's part bright, the partner's dimmed.
        const part = partColor[l.part];
        const fill = !song.isDuet ? c.accent : mine ? part : tint(part, 70);
        const looping = l.id === loopLineId;
        const fixing = l.id === fixLineId;
        const fixable = !!onFix && timed && isTimed(l) && (active || away === -1 || fixing);
        const who = !song.isDuet ? null : !mine ? t(catalog ? "whoOriginal" : "whoAi", { part: tc(PART_KEY[l.part]) }) : l.part === "both" ? t("together") : choice === "both" ? tc(PART_KEY[l.part]) : t("yourPart");
        const body = (
          <>
            {(who || tag || dots) && (
              <span className="mb-0.5 flex items-center gap-1.5 text-xs font-medium" style={{ color: mine && song.isDuet ? part : c.faint }}>
                {dots && <LeadDots clock={clock} startMs={words[i][0]?.startMs ?? l.startMs} beatMs={dotMs(song.bpm)} color={song.isDuet ? part : c.accent} />}
                {tag && <span className={cx("rounded-full px-2 py-0.5 font-semibold tabular-nums", active ? "bg-fg text-bg" : "bg-fg/10 text-fg")}>{tag}</span>}
                {who && mine && <span className="size-1.5 rounded-full" style={{ background: part }} />}
                {who}
              </span>
            )}
            <span
              className={cx("block leading-snug font-semibold tracking-tight", active ? "text-[1.75rem] sm:text-4xl max-lg:[@media(max-height:719px)]:text-[1.375rem]" : next ? "text-xl sm:text-2xl" : "text-lg sm:text-xl")}
              style={{ color: mine ? c.text : c.muted }}
            >
              {/* The line before keeps its marks in view while the next one is sung. */}
              {words[i].length && (active || (away === -1 && mine && heard)) ? (
                <TypedLine key={l.id} words={words[i]} clock={clock} color={fill} rest={mine ? c.text : c.muted} heard={mine ? heard : undefined} />
              ) : (
                l.text
              )}
            </span>
          </>
        );
        const cls = cx(
          "relative block min-h-11 w-full rounded-[14px] px-3 py-2 text-left transition-opacity duration-200",
          song.isDuet && "rounded-l-none border-l-[3px]",
          timed && !active && !fixing && (away === 1 ? "opacity-85" : away === 2 ? "opacity-60" : away === -1 ? "opacity-45" : away < 0 ? "opacity-25" : "opacity-40"),
          (looping || fixing) && "bg-fg/[0.07]",
          fixing && "ring-2 ring-accent/60 ring-inset",
        );
        const style = song.isDuet ? { borderColor: mine ? part : tint(part, 40) } : undefined;
        return (
          <div key={l.id}>
            {active && inBreak && <BreakBar clock={clock} fromMs={gapFrom} toMs={l.startMs} />}
            {section && <p className="px-3 pt-4 pb-1 text-xs text-faint">{section}</p>}
            {timed && isTimed(l) ? (
              // Side by side, not nested: the fix button can't sit inside the line's button. No positioned box
              // around the line either, so its offsetTop stays the scroll box's (the scrolling above uses it).
              <div className={cx(fixable && "flex items-start")}>
                <button type="button" data-line={i} aria-current={active || undefined} onClick={() => onSeek(l)} className={cx(cls, "hover:opacity-100 focus-visible:opacity-100")} style={style}>
                  {body}
                  {looping && <Repeat className="absolute top-3 right-3 size-4 text-accent" aria-label={t("looping")} />}
                </button>
                {fixable && (
                  <button
                    type="button"
                    onClick={() => onFix(l)}
                    aria-label={t("fixLineLabel", { line: l.text })}
                    aria-expanded={fixing}
                    aria-controls={fixing ? "line-fix" : undefined}
                    title={t("fixTiming")}
                    className={cx(
                      "-mr-2 grid size-11 shrink-0 place-items-center rounded-full transition-colors duration-150 hover:bg-fg/[0.06] hover:text-fg sm:-mr-3",
                      fixing ? "text-accent" : "text-faint",
                      !active && !fixing && "opacity-60",
                    )}
                  >
                    <Timer className="size-4" />
                  </button>
                )}
              </div>
            ) : (
              <p data-line={i} className={cls} style={style}>
                {body}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
