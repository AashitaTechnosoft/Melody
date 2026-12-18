"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronLeft, Clock, Download, Heart, Image as ImageIcon, ImagePlus, Loader2, Sparkles, SquareStack, Type, Video } from "lucide-react";
import { formatMs, type PhotoGroup, type Song, type VideoTransition } from "@songmate/shared";
import { errorMessage } from "@/lib/api";
import { fileStem, saveFile } from "@/lib/download";
import { WithSong } from "@/components/WithSong";
import { Button, cx } from "@/components/ui";
import { DedicatePanel, EffectsPanel, LengthPanel, LyricsPanel, PhotosPanel } from "./StudioPanels";
import { StudioPreview, turnsOf } from "./StudioPreview";
import { StudioStrip } from "./StudioStrip";
import { gapKey, useStudio } from "./useStudio";
import { useT } from "@/lib/i18n";
import type { AppKey } from "@songmate/shared";

/** The groups in the video's order. */
const GROUP_RANK: PhotoGroup[] = ["opening", "story", "closing"];

function regroup(groups: Record<string, "opening" | "closing">, id: string, group: PhotoGroup) {
  if (group === "story") delete groups[id];
  else groups[id] = group;
}

export function VideoStudioScreen({ id }: { id: string }) {
  return <WithSong id={id}>{(song) => <Studio song={song} />}</WithSong>;
}

type Tool = "photos" | "effects" | "lyrics" | "dedicate" | "length";
const TOOLS: { id: Tool; label: AppKey<"studioParts">; icon: typeof Video }[] = [
  { id: "photos", label: "toolPhotos", icon: ImageIcon },
  { id: "effects", label: "toolEffects", icon: SquareStack },
  { id: "lyrics", label: "toolLyrics", icon: Type },
  { id: "dedicate", label: "toolDedicate", icon: Heart },
  { id: "length", label: "toolLength", icon: Clock },
];

/** The whole screen, over the app's own menus: the studio is a place of its own, left by its back link. */
function Shell({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = before;
    };
  }, []);
  return <div className="fixed inset-0 z-50 bg-bg text-fg">{children}</div>;
}

/** Where the preview is, in ms of the video, and playing it: with the song's music from where the video starts, or silently without. */
function usePlayback(song: Song, startMs: number, durationMs: number, withMusic: boolean, shape: string) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const frame = useRef(0);

  const stop = () => {
    cancelAnimationFrame(frame.current);
    audio.current?.pause();
    setPlaying(false);
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // Other photos or another length: a new video, from its start.
  const [lastShape, setLastShape] = useState(shape);
  if (shape !== lastShape) {
    setLastShape(shape);
    setT(0);
    setPlaying(false);
  }
  useEffect(() => {
    cancelAnimationFrame(frame.current);
    audio.current?.pause();
  }, [shape]);

  const play = () => {
    if (playing) return stop();
    if (!durationMs) return;
    const from = t >= durationMs - 250 ? 0 : t;
    const a = audio.current;
    setPlaying(true);
    if (withMusic && a) {
      a.currentTime = (startMs + from) / 1000;
      void a.play().catch(() => setPlaying(false));
      const tick = () => {
        const now = a.currentTime * 1000 - startMs;
        if (now >= durationMs || a.ended) {
          stop();
          setT(durationMs);
          return;
        }
        setT(Math.max(0, now));
        frame.current = requestAnimationFrame(tick);
      };
      frame.current = requestAnimationFrame(tick);
    } else {
      const began = performance.now() - from;
      const tick = () => {
        const now = performance.now() - began;
        if (now >= durationMs) {
          stop();
          setT(durationMs);
          return;
        }
        setT(now);
        frame.current = requestAnimationFrame(tick);
      };
      frame.current = requestAnimationFrame(tick);
    }
  };

  const seek = (ms: number) => {
    stop();
    setT(Math.max(0, Math.min(durationMs, ms)));
  };

  const el = song.audio?.full ? <audio ref={audio} src={song.audio.full} preload="auto" className="hidden" /> : null;
  return { t, playing, play, seek, stop, el };
}

function Studio({ song }: { song: Song }) {
  const w = useT("studioParts");
  const s = useStudio(song);
  const { settings, set, photos, seq, transitions } = s;
  const [tool, setTool] = useState<Tool>(() => (photos.length ? "effects" : "photos"));
  /** The photo picked on the strip, by id (all its turns show it). */
  const [selected, setSelected] = useState<string | null>(null);
  const [gap, setGap] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const plan = s.plan.plan;
  const turns = useMemo(() => turnsOf(seq, plan), [seq, plan]);
  /** The photos by their first turn, in the video's order (opening, story, closing): the order the strip and the Photos panel move them in. */
  const placed = seq.filter((t) => !t.again);
  const withMusic = plan ? plan.withMusic : !!song.audio?.full;
  const durationMs = turns.at(-1)?.endMs ?? 0;
  const startMs = plan?.withMusic ? plan.startMs : 0;
  // Photos added or left out, or another length or part of the song (not a new order): nothing picked, and the preview back to the start.
  const shape = `${photos.map((p) => p.id).sort().join(",")}|${settings.length}|${startMs}`;
  const pb = usePlayback(song, startMs, durationMs, withMusic, shape);
  const firstLine = song.lines.find((l) => l.text.trim())?.text.trim() ?? song.title;

  const [lastShape, setLastShape] = useState(shape);
  if (shape !== lastShape) {
    setLastShape(shape);
    setSelected(null);
    setGap(null);
  }

  const ready = song.status === "ready";
  const songHref = `/app/songs/${song.id}`;
  // A song without photos can be made into a video at once: the AI makes the pictures from its lyrics.
  const canDraw = ready && !photos.length && s.sung;

  // From the song page's "Make video from this song" (?auto=1): once, then the address is plain again.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoStarted.current) return;
    autoStarted.current = true;
    const url = new URL(window.location.href);
    if (url.searchParams.get("auto") !== "1") return;
    url.searchParams.delete("auto");
    window.history.replaceState(window.history.state, "", url);
    if (canDraw && !s.making) void s.fromSong();
    // Only on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickPhoto = (i: number) => {
    setSelected(turns[i]?.photo.id ?? null);
    setGap(null);
    setTool("photos");
    pb.seek((turns[i]?.startMs ?? 0) + 1);
  };
  const pickGap = (i: number) => {
    setGap(i);
    setSelected(null);
    setTool("effects");
    // Just before the change, to see it come.
    pb.seek(Math.max(0, (turns[i + 1]?.startMs ?? 0) - 1));
  };
  /**
   * Moves the photo at place `from` (among `placed`) to place `to`, or leaves it out (null). Moved among
   * the opening or closing photos it joins them; moved to the edge of a group it stays in its own when it can.
   */
  const move = (from: number, to: number | null) => {
    const list = placed.map((t) => ({ id: t.photo.id, group: t.group }));
    const [moved] = list.splice(from, 1);
    const groups = { ...settings.groups };
    if (to === null) {
      delete groups[moved.id];
      set({ chosen: list.map((x) => x.id), groups });
      setSelected(null);
      return;
    }
    list.splice(to, 0, moved);
    const lo = to > 0 ? GROUP_RANK.indexOf(list[to - 1].group) : 0;
    const hi = to < list.length - 1 ? GROUP_RANK.indexOf(list[to + 1].group) : GROUP_RANK.length - 1;
    regroup(groups, moved.id, GROUP_RANK[Math.max(lo, Math.min(hi, GROUP_RANK.indexOf(moved.group)))]);
    set({ chosen: list.map((x) => x.id), groups });
    setSelected(moved.id);
  };
  /** Puts a photo in a group: the opening ones first, the closing ones last, each group in its order. */
  const setGroup = (id: string, group: PhotoGroup) => {
    const groups = { ...settings.groups };
    regroup(groups, id, group);
    const ids = placed.map((t) => t.photo.id);
    const of = (x: string) => GROUP_RANK.indexOf(x === id ? group : (groups[x] ?? "story"));
    set({ chosen: [...ids].sort((a, b) => of(a) - of(b)), groups });
  };
  const setGapValue = (t: VideoTransition) => {
    if (gap === null || gap >= seq.length - 1) return;
    set({ gaps: { ...settings.gaps, [gapKey(seq[gap].photo, seq[gap + 1].photo)]: t } });
  };

  const summary = [
    !withMusic
      ? w("withoutMusic")
      : settings.length === "full"
        ? w("wholeSong")
        : settings.length === "custom" && settings.range
          ? w("fromTo", { from: formatMs(settings.range.startMs), to: formatMs(settings.range.endMs) })
          : w("clip"),
    photos.length === 1 ? w("onePhoto") : w("manyPhotos", { count: photos.length }),
    durationMs ? formatMs(durationMs) : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const download = () => {
    if (!s.current?.url) return;
    setSaving(true);
    void saveFile(s.current.url, `${fileStem(song.title)} - video.mp4`).finally(() => setSaving(false));
  };

  const action = s.current ? (
    <Button onClick={download} disabled={saving} className="max-sm:h-10 max-sm:px-4 max-sm:text-sm">
      {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />}
      <span>
        <span className="max-sm:hidden">{w("downloadMp4")}</span>
        <span className="sm:hidden">MP4</span>
      </span>
    </Button>
  ) : (
    <Button
      onClick={() => void (canDraw ? s.fromSong() : s.make())}
      disabled={!ready || (!photos.length && !canDraw) || s.drawing || s.starting || s.making}
      className="max-sm:h-10 max-sm:px-4 max-sm:text-sm"
    >
      {s.drawing || s.starting || s.making ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Video className="size-4" aria-hidden />}
      {s.making ? w("makingPercent", { percent: s.video?.progress ?? 0 }) : s.drawing ? w("makingPictures") : w("makeVideo")}
    </Button>
  );

  const panel =
    tool === "photos" ? (
      <PhotosPanel
        song={song}
        chosen={settings.chosen}
        onChoose={(chosen) => set({ chosen })}
        placed={placed}
        selected={selected}
        onMove={move}
        onGroup={setGroup}
        returns={settings.returns}
        onReturns={(returns) => set({ returns })}
        onRemoved={() => setSelected(null)}
      />
    ) : tool === "effects" ? (
      <EffectsPanel
        settings={settings}
        set={set}
        photos={seq.map((x) => x.photo)}
        gap={gap}
        gapValue={gap !== null ? (transitions[gap] ?? settings.transition) : settings.transition}
        onGap={setGapValue}
        onAll={() => {
          if (gap !== null) set({ transition: transitions[gap] ?? settings.transition, gaps: {} });
          setGap(null);
        }}
      />
    ) : tool === "lyrics" ? (
      <LyricsPanel settings={settings} set={set} sung={s.sung} sample={firstLine.split(/\s+/).slice(0, 4).join(" ")} song={song} window={plan?.withMusic ? { startMs: plan.startMs, endMs: plan.startMs + plan.durationMs } : null} />
    ) : tool === "dedicate" ? (
      <DedicatePanel settings={settings} set={set} />
    ) : (
      <LengthPanel settings={settings} set={set} song={song} withMusic={withMusic} plan={plan} />
    );

  return (
    <Shell>
      {pb.el}
      <div
        className={cx(
          "grid h-dvh",
          "grid-cols-1 grid-rows-[56px_auto_auto_minmax(0,1fr)_calc(64px+env(safe-area-inset-bottom))] [grid-template-areas:'head'_'stage'_'strip'_'panel'_'rail']",
          "sm:grid-cols-[92px_minmax(0,1fr)_340px] sm:grid-rows-[64px_minmax(0,1fr)_176px] sm:[grid-template-areas:'head_head_head'_'rail_stage_panel'_'strip_strip_strip']",
        )}
      >
        <header className="flex items-center gap-2 px-1 [grid-area:head] sm:gap-4 sm:border-b sm:border-line sm:px-5">
          <Link href={songHref} className="inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-full px-2.5 text-[15px] font-medium text-muted transition-colors duration-150 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent sm:max-w-[30%]" aria-label={w("backTo", { title: song.title })}>
            <ArrowLeft className="size-4 shrink-0 max-sm:hidden" aria-hidden />
            <ChevronLeft className="size-5 shrink-0 text-fg sm:hidden" aria-hidden />
            <span className="truncate max-sm:hidden">{song.title}</span>
          </Link>
          <h1 className="flex-1 text-[17px] font-bold sm:text-center">{w("title")}</h1>
          <span className="text-[13px] text-muted max-md:hidden">{s.making ? s.video?.step || w("makingVideo") : w("changesKept")}</span>
          <div className="pr-2 sm:pr-0">{action}</div>
        </header>

        <nav aria-label={w("tools")} className="grid grid-cols-5 border-t border-line pb-[env(safe-area-inset-bottom)] [grid-area:rail] sm:flex sm:flex-col sm:gap-1 sm:border-t-0 sm:border-r sm:px-2 sm:py-3">
          {TOOLS.map(({ id, label, icon: Icon }) => {
            const on = tool === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setTool(id);
                  if (id !== "effects") setGap(null);
                  if (id !== "photos") setSelected(null);
                }}
                className={cx(
                  "flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:min-h-16 sm:gap-1.5 sm:rounded-[14px] sm:text-xs",
                  on ? "text-accent sm:bg-accent/10" : "text-muted hover:text-fg",
                )}
              >
                <Icon className="size-5 sm:size-[22px]" aria-hidden />
                {w(label)}
              </button>
            );
          })}
        </nav>

        <main className="relative flex h-[min(46dvh,380px)] items-center justify-center bg-fg/[0.03] py-3 [grid-area:stage] sm:h-auto sm:py-6">
          {!ready ? (
            <div className="max-w-xs px-6 text-center">
              <p className="font-semibold">{w("notReady")}</p>
              <p className="mt-1 text-sm text-muted">{w("notReadyBody")}</p>
              <Link href={songHref} className="mt-4 inline-block font-semibold text-accent hover:underline">
                {w("backToSong")}
              </Link>
            </div>
          ) : s.current ? (
            <div className="flex h-full flex-col items-center gap-3">
              <video src={s.current.url} controls playsInline autoPlay={false} className="aspect-[9/16] h-full max-h-full min-h-0 rounded-[20px] bg-black object-contain" aria-label={w("yourVideo", { title: song.title })} />
              <p className="text-[13px] text-muted">{w("videoReady")}</p>
            </div>
          ) : photos.length ? (
            <StudioPreview
              song={song}
              turns={turns}
              transitions={transitions}
              t={pb.t}
              playing={pb.playing}
              startMs={startMs}
              durationMs={durationMs}
              motion={settings.motion}
              lyrics={s.sung && settings.lyrics}
              font={settings.font}
              color={settings.textColor}
              look={{
                effect: settings.lyricEffect,
                size: settings.lyricSize,
                place: settings.lyricPlace,
                back: settings.lyricBack,
                standOut: settings.standOut,
                standOutColor: settings.standOutColor,
                wordColors: settings.wordColors,
              }}
              dedication={settings.dedication}
              onPlay={pb.play}
              className="h-full"
            />
          ) : s.drawing ? (
            <div role="status" className="max-w-xs px-6 text-center">
              <Loader2 className="mx-auto size-8 animate-spin text-accent" aria-hidden />
              <p className="mt-3 font-semibold">{w("drawingTitle")}</p>
              <p className="mt-1 text-sm text-muted">{w("drawingBody")}</p>
            </div>
          ) : canDraw ? (
            <div className="max-w-sm px-6 text-center">
              <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-accent/10 text-accent">
                <Sparkles className="size-7" aria-hidden />
              </span>
              <p className="mt-3 text-lg font-bold">{w("fromSongTitle")}</p>
              <p className="mt-1 text-sm text-muted">{w("fromSongBody")}</p>
              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-center">
                <Button disabled={s.starting || s.making} onClick={() => void s.fromSong()}>
                  <Sparkles className="size-4" aria-hidden /> {w("fromSongButton")}
                </Button>
                <Button variant="secondary" onClick={() => setTool("photos")}>
                  <ImagePlus className="size-4" aria-hidden /> {w("useMyPhotos")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="max-w-xs px-6 text-center">
              <p className="font-semibold">{w("addToStart")}</p>
              <p className="mt-1 text-sm text-muted">{s.sung ? w("addToStartSung") : w("addToStartUnsung")}</p>
            </div>
          )}
          {s.making && (
            <div role="status" className="absolute inset-x-4 bottom-4 mx-auto max-w-sm rounded-2xl bg-card/95 p-3 shadow-card backdrop-blur">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="flex min-w-0 items-center gap-2 font-semibold">
                  <Loader2 className="size-4 shrink-0 animate-spin text-accent" aria-hidden />
                  <span className="truncate">{s.video?.step || w("makingVideo")}</span>
                </span>
                <span className="text-muted tabular-nums">{s.video?.progress ?? 0}%</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
                <div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${Math.max(3, s.video?.progress ?? 0)}%` }} />
              </div>
              <p className="mt-2 text-xs text-muted">{w("makingWait")}</p>
            </div>
          )}
          {(s.failed || s.error != null) && !s.making && (
            <p role="alert" className="absolute inset-x-4 bottom-4 mx-auto max-w-sm rounded-2xl bg-card/95 p-3 text-center text-[13px] text-warning shadow-card">
              {s.error != null ? errorMessage(s.error) : s.failed?.error ? w("failedWhy", { error: s.failed.error }) : w("failed")}
            </p>
          )}
        </main>

        <aside aria-label={w(TOOLS.find((x) => x.id === tool)?.label ?? "tools")} className="min-h-0 overflow-y-auto overscroll-contain border-t border-line px-4 pt-4 pb-6 [grid-area:panel] max-sm:[&>div>h3:first-of-type]:mt-0 sm:border-t-0 sm:border-l sm:p-5">
          {panel}
        </aside>

        <div className="min-h-0 px-4 pt-2.5 pb-2 [grid-area:strip] max-sm:h-[92px] max-sm:pr-0 sm:border-t sm:border-line sm:px-5 sm:pt-3 sm:pb-4">
          {photos.length > 0 ? (
            <StudioStrip
              turns={turns}
              transitions={transitions}
              t={pb.t}
              selectedId={selected}
              gap={gap}
              onPhoto={pickPhoto}
              onGap={pickGap}
              onMove={move}
              onAdd={() => {
                setTool("photos");
                setSelected(null);
              }}
              summary={summary}
            />
          ) : (
            <p className="text-[13px] text-muted">{w("stripEmpty")}</p>
          )}
        </div>
      </div>
    </Shell>
  );
}
