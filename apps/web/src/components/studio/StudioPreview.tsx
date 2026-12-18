"use client";

import { useMemo, type CSSProperties } from "react";
import { Pause, Play } from "lucide-react";
import {
  dedicationLine,
  formatMs,
  LYRIC_POP_SCALE,
  LYRIC_SIZE_SCALE,
  LYRIC_STAND_OUT,
  VIDEO_TEXT_COLORS,
  wordKey,
  wordTimings,
  type LyricBack,
  type LyricEffect,
  type LyricLine,
  type LyricPlace,
  type LyricSize,
  type PhotoVideoPlan,
  type Song,
  type VideoFont,
  type VideoMotion,
  type VideoTextColor,
  type VideoTransition,
} from "@songmate/shared";
import { mediaUrl } from "@/lib/api";
import { cx } from "@/components/ui";
import type { StudioTurn } from "./useStudio";
import { useT } from "@/lib/i18n";
import { tr } from "@/lib/words";

/** The faces as the browser shows them; the server draws the same two kinds (Noto Sans, Noto Serif). */
export const STUDIO_FONTS: Record<VideoFont, { label: string; about: string; family: string }> = {
  sans: {
    get label() {
      return tr("studioLyrics", "fontClean");
    },
    get about() {
      return tr("studioLyrics", "fontCleanAbout");
    },
    family: "inherit",
  },
  serif: {
    get label() {
      return tr("studioLyrics", "fontClassic");
    },
    get about() {
      return tr("studioLyrics", "fontClassicAbout");
    },
    family: "'Noto Serif', 'Noto Serif Devanagari', Georgia, ui-serif, serif",
  },
};

/** One turn in the preview: its photo and group (from the studio), and its times: the plan's, or a few seconds each without one. */
export interface Turn extends StudioTurn {
  startMs: number;
  endMs: number;
  label: string;
}

const PLAIN_MS = 4000;

/** Each turn's times: from the plan when it has as many turns (the newest plan, while the next is on its way), else back to back, PLAIN_MS each. */
export function turnsOf(seq: StudioTurn[], plan: PhotoVideoPlan | null): Turn[] {
  if (plan && plan.segments.length === seq.length) return seq.map((t, i) => ({ ...t, startMs: plan.segments[i].startMs, endMs: plan.segments[i].endMs, label: plan.segments[i].label }));
  return seq.map((t, i) => ({ ...t, startMs: i * PLAIN_MS, endMs: (i + 1) * PLAIN_MS, label: "" }));
}

/** The line sung at song time `at` (shown a little before and after, as the video does), else null. */
function lineAt(lines: LyricLine[], at: number): LyricLine | null {
  return lines.find((l) => l.text.trim() && at >= l.startMs - 250 && at < l.endMs + 700) ?? null;
}

/** The lyrics' look beyond face and colour, as set in the studio. */
export interface LyricLook {
  effect: LyricEffect;
  size: LyricSize;
  place: LyricPlace;
  back: LyricBack;
  standOut: string[];
  standOutColor: VideoTextColor;
  wordColors: Record<string, VideoTextColor>;
}

const glowOf = (hex: string) => `0 0 14px ${hex}d9, 0 0 4px ${hex}`;

/** A keyframes animation, in longhand so pausing it doesn't clash with the shorthand. */
const animation = (name: string, ms: number, run = true): CSSProperties => ({
  animationName: name,
  animationDuration: `${ms}ms`,
  animationTimingFunction: name === "studio-zoom" || name === "studio-pan" ? "linear" : "ease-out",
  animationFillMode: "both",
  animationPlayState: run ? "running" : "paused",
});

/**
 * The video as it will look, at video time `t`: the photo whose turn it is (coming in by its transition,
 * moving as set), the line being sung with its words turning colour, and who it is for. Stopped, it shows
 * the nearest line, partly sung, so the font and colour can be seen.
 */
export function StudioPreview({
  song,
  turns,
  transitions,
  t,
  playing,
  startMs,
  durationMs,
  motion,
  lyrics,
  font,
  color,
  look,
  dedication,
  onPlay,
  className,
}: {
  song: Song;
  turns: Turn[];
  transitions: VideoTransition[];
  t: number;
  playing: boolean;
  /** Where in the song the video starts. */
  startMs: number;
  durationMs: number;
  motion: VideoMotion;
  lyrics: boolean;
  font: VideoFont;
  color: VideoTextColor;
  look: LyricLook;
  dedication: { to: string; from: string; message: string };
  onPlay: () => void;
  className?: string;
}) {
  const w = useT("studioParts");
  const i = Math.max(0, turns.findIndex((x) => t >= x.startMs && t < x.endMs));
  const turn = turns[i];
  const into = i > 0 ? transitions[i - 1] : undefined;
  const at = startMs + t;
  const sungLines = useMemo(() => song.lines.filter((l) => l.text.trim() && l.endMs > l.startMs), [song.lines]);
  // Stopped between lines: the next one in this photo's turn, else the first.
  const line = lyrics ? (lineAt(sungLines, at) ?? (playing ? null : (sungLines.find((l) => l.startMs >= startMs + (turn?.startMs ?? 0)) ?? sungLines[0] ?? null))) : null;
  const words = line ? line.text.trim().split(/\s+/) : [];
  const times = line ? wordTimings(line) : [];
  const live = playing || !!lineAt(sungLines, at);
  const timed = times.length === words.length;
  const sung = !line ? 0 : live ? times.filter((w) => at >= w.startMs).length : Math.ceil(words.length * 0.4);
  // Without word times every word shows, as in the video.
  const effect = look.effect === "reveal" && !timed ? "colour" : look.effect;
  const popped = effect === "pop" && sung > 0 && (!live || (line && at < line.endMs)) ? sung - 1 : -1;
  const out = !!line && look.standOut.includes(line.id);
  const tone = VIDEO_TEXT_COLORS[out ? look.standOutColor : color];
  const scale = LYRIC_SIZE_SCALE[look.size] * (out ? LYRIC_STAND_OUT : 1);
  const place = look.place === "middle" ? "top-1/2 -translate-y-1/2" : look.place === "top" ? (dedication.to.trim() || dedication.from.trim() || dedication.message.trim() ? "top-[21%]" : "top-[9%]") : "bottom-[12%]";
  const shadowOnly = look.back === "shadow";
  const forWhom = dedicationLine(dedication);
  const message = dedication.message.trim();
  const turnMs = turn ? turn.endMs - turn.startMs : 0;

  return (
    <div className={cx("flex flex-col items-center gap-3", className)}>
      <div
        role="img"
        aria-label={turn?.label ? w("previewAt", { part: turn.label }) : w("preview")}
        className="relative aspect-[9/16] h-full max-h-full overflow-hidden rounded-[20px] bg-black text-white shadow-card"
      >
        {turn ? (
          <div key={`${i}:${turn.photo.id}`} className="absolute inset-0 overflow-hidden" style={into === "fade" ? animation("studio-fade", 700) : into === "slide" ? animation("studio-slide", 700) : undefined}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is */}
            <img
              src={mediaUrl(turn.photo.url)}
              alt=""
              className="size-full object-cover"
              style={motion === "still" ? undefined : animation(motion === "pan" ? "studio-pan" : "studio-zoom", turnMs || PLAIN_MS, playing)}
            />
            {into === "flash" && <div className="absolute inset-0 bg-[#FFE3A8]" style={animation("studio-flash", 450)} />}
          </div>
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#5b3a3a] via-[#3a2f3f] to-[#1f2230]" />
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/30 via-transparent to-black/45" />

        {turns.length > 1 && (
          <div aria-hidden className="absolute inset-x-3 top-3 flex gap-1">
            {turns.map((x, k) => (
              <span key={k} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/35">
                <span className="block h-full rounded-full bg-white" style={{ width: `${k < i ? 100 : k > i ? 0 : Math.min(100, ((t - x.startMs) / (x.endMs - x.startMs)) * 100)}%` }} />
              </span>
            ))}
          </div>
        )}

        {(forWhom || message) && (
          <div className="absolute inset-x-3 top-[8%] text-center [text-shadow:0_1px_8px_rgba(0,0,0,.7)]" style={{ fontFamily: STUDIO_FONTS[font].family }}>
            {forWhom && <p className="text-[11px] sm:text-[13px] font-semibold">{forWhom}</p>}
            {message && <p className="mt-0.5 line-clamp-2 text-[10px] sm:text-xs text-white/85">{message}</p>}
          </div>
        )}

        {line && (
          <div className={cx("absolute inset-x-3 text-center text-base sm:text-[21px]", place)} style={{ fontFamily: STUDIO_FONTS[font].family }}>
            <p
              className={cx(
                "inline rounded-xl px-2 py-1 leading-[1.5] font-bold [box-decoration-break:clone]",
                shadowOnly ? "[text-shadow:0_0_2px_rgba(10,8,16,.9),0_2px_10px_rgba(0,0,0,.8)]" : "bg-black/40 [text-shadow:0_1px_3px_rgba(0,0,0,.5)]",
              )}
              style={{ fontSize: `${scale}em` }}
            >
              {words.map((w, k) => {
                const isSung = effect === "line" || k < sung;
                const mark = look.wordColors[wordKey(line.id, k)];
                const c = mark ? VIDEO_TEXT_COLORS[mark] : isSung ? tone : null;
                const glow = isSung && (out || !!mark) && c ? glowOf(c.bottom) : undefined;
                return (
                  <span key={k}>
                    <span
                      className={cx("transition-[transform,opacity] duration-150", effect === "pop" && "inline-block")}
                      style={{
                        color: c ? c.top : (out ? look.standOutColor : color) === "white" ? "rgba(255,255,255,.55)" : undefined,
                        textShadow: glow,
                        opacity: effect === "reveal" && !isSung ? 0 : undefined,
                        transform: k === popped ? `scale(${LYRIC_POP_SCALE})` : undefined,
                        // Room to grow into on both sides, as in the video.
                        margin: effect === "pop" ? `0 ${((LYRIC_POP_SCALE - 1) / 2) * w.length * 0.5}em` : undefined,
                      }}
                    >
                      {w}
                    </span>
                    {k < words.length - 1 ? " " : ""}
                  </span>
                );
              })}
            </p>
          </div>
        )}

        {!playing && turn && (
          <button
            type="button"
            onClick={onPlay}
            aria-label={w("play")}
            className="absolute top-1/2 left-1/2 grid size-14 -translate-1/2 place-items-center rounded-full bg-black/55 text-white transition-colors duration-150 hover:bg-black/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:hidden"
          >
            <Play className="ml-0.5 size-6 fill-current" aria-hidden />
          </button>
        )}
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onPlay}
          disabled={!turn}
          aria-label={playing ? w("pause") : w("play")}
          className="grid size-11 place-items-center rounded-full bg-fg text-bg transition-transform duration-150 active:scale-95 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent max-sm:hidden"
        >
          {playing ? <Pause className="size-4 fill-current" aria-hidden /> : <Play className="ml-0.5 size-4 fill-current" aria-hidden />}
        </button>
        <span className="text-sm text-muted tabular-nums">
          {formatMs(t)} / {formatMs(durationMs)}
          {turn?.label && <span className="sm:hidden"> · {turn.label}</span>}
        </span>
      </div>
    </div>
  );
}
